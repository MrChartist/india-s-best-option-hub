//! Upstream feed subscriptions (ports `SubscriptionRegistry` and `validateSubscribe` of
//! proxy-server.mjs).
//!
//! Dhan caps one feed connection at 5000 instruments; the proxy keeps a 4000 budget. Pinned keys
//! (the index feeds) are never released. Other keys are released when no socket uses them any more
//! (explicit unsubscribe or socket close). When one long-lived socket keeps subscribing new
//! instruments, the least recently subscribed unpinned keys are evicted to make room.

use std::collections::{HashMap, HashSet};
use std::hash::Hash;

use indexmap::{IndexMap, IndexSet};
use serde_json::{json, Value};

use crate::error::{ProxyError, Result};
use crate::feed::dhan_frame::is_segment_name;
use crate::js;

/// `{ ExchangeSegment, SecurityId }` as the browser sends it and Dhan expects it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Instrument {
    pub segment: String,
    pub security_id: String,
}

impl Instrument {
    pub fn new(segment: &str, security_id: &str) -> Self {
        Self {
            segment: segment.into(),
            security_id: security_id.into(),
        }
    }

    /// `SubscriptionRegistry.keyOf(i)`.
    pub fn key(&self) -> String {
        format!("{}:{}", self.segment, self.security_id)
    }

    pub fn to_json(&self) -> Value {
        json!({ "ExchangeSegment": self.segment, "SecurityId": self.security_id })
    }
}

pub struct SubscriptionRegistry<O> {
    limit: usize,
    /// key → instrument, least recently subscribed first.
    entries: IndexMap<String, Instrument>,
    refs: HashMap<String, IndexSet<O>>,
    by_owner: HashMap<O, IndexSet<String>>,
    pinned: HashSet<String>,
}

/// What `subscribe` changed upstream.
#[derive(Debug, Default, PartialEq)]
pub struct Change {
    pub added: Vec<Instrument>,
    pub released: Vec<Instrument>,
}

impl<O: Copy + Eq + Hash> SubscriptionRegistry<O> {
    pub fn new(limit: usize, pinned: &[Instrument]) -> Self {
        let mut r = Self {
            limit,
            entries: IndexMap::new(),
            refs: HashMap::new(),
            by_owner: HashMap::new(),
            pinned: HashSet::new(),
        };
        for i in pinned {
            let key = i.key();
            r.pinned.insert(key.clone());
            r.entries.insert(key, i.clone());
        }
        r
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    #[cfg(test)]
    pub fn has(&self, key: &str) -> bool {
        self.entries.contains_key(key)
    }

    pub fn values(&self) -> Vec<Instrument> {
        self.entries.values().cloned().collect()
    }

    /// `isPinned(key)`: an index feed every page shows; its ticks go to every socket.
    pub fn is_pinned(&self, key: &str) -> bool {
        self.pinned.contains(key)
    }

    /// `ownersOf(key)`: the owners that subscribed `key`, in the order they did.
    pub fn owners(&self, key: &str) -> Vec<O> {
        self.refs
            .get(key)
            .map(|s| s.iter().copied().collect())
            .unwrap_or_default()
    }

    /// `ownedBy(owner)`: the keys `owner` holds.
    pub fn owned_by(&self, owner: O) -> Option<&IndexSet<String>> {
        self.by_owner.get(&owner)
    }

    /// Add `owner`'s interest in `list`.
    pub fn subscribe(&mut self, owner: O, list: &[Instrument]) -> Result<Change> {
        // `new Map(list.map(i => [key, i]))`: first position, last value.
        let mut keys: IndexMap<String, Instrument> = IndexMap::new();
        for i in list {
            keys.insert(i.key(), i.clone());
        }
        let fresh = keys
            .keys()
            .filter(|k| !self.entries.contains_key(*k))
            .count();
        if self.entries.len() + fresh > self.limit {
            let need = self.entries.len() + fresh - self.limit;
            let evictable = self
                .entries
                .keys()
                .filter(|k| !self.pinned.contains(*k) && !keys.contains_key(*k))
                .count();
            if evictable < need {
                return Err(ProxyError::Input("Subscription limit reached".into()));
            }
        }
        let mut change = Change::default();
        // Touch the keys already present first, so they are not chosen for eviction.
        for key in keys.keys() {
            if let Some(cur) = self.entries.shift_remove(key) {
                self.entries.insert(key.clone(), cur);
            }
        }
        let mut overflow = (self.entries.len() + fresh).saturating_sub(self.limit);
        if overflow > 0 {
            let candidates: Vec<String> = self.entries.keys().cloned().collect();
            for key in candidates {
                if overflow == 0 {
                    break;
                }
                if self.pinned.contains(&key) || keys.contains_key(&key) {
                    continue;
                }
                if let Some(i) = self.drop_key(&key) {
                    change.released.push(i);
                }
                overflow -= 1;
            }
        }
        // The owner's set is taken only now: an eviction above may have dropped this owner's last
        // key and its set with it, and the keys below must land in the stored set.
        for (key, inst) in keys {
            if !self.entries.contains_key(&key) {
                self.entries.insert(key.clone(), inst.clone());
                change.added.push(inst);
            }
            self.refs.entry(key.clone()).or_default().insert(owner);
            self.by_owner.entry(owner).or_default().insert(key);
        }
        Ok(change)
    }

    /// Remove `owner`'s interest in `list`. Returns instruments no longer used by anyone.
    pub fn unsubscribe(&mut self, owner: O, list: &[Instrument]) -> Vec<Instrument> {
        let Some(mut owned) = self.by_owner.remove(&owner) else {
            return Vec::new();
        };
        let mut released = Vec::new();
        for i in list {
            let key = i.key();
            if !owned.shift_remove(&key) {
                continue;
            }
            if let Some(r) = self.unref(owner, &key) {
                released.push(r);
            }
        }
        if !owned.is_empty() {
            self.by_owner.insert(owner, owned);
        }
        released
    }

    /// Drop every subscription held by `owner` (socket closed). Returns released instruments.
    pub fn release(&mut self, owner: O) -> Vec<Instrument> {
        let Some(owned) = self.by_owner.remove(&owner) else {
            return Vec::new();
        };
        owned
            .iter()
            .filter_map(|key| self.unref(owner, key))
            .collect()
    }

    fn unref(&mut self, owner: O, key: &str) -> Option<Instrument> {
        if let Some(set) = self.refs.get_mut(key) {
            set.shift_remove(&owner);
            if !set.is_empty() {
                return None;
            }
            self.refs.remove(key);
        }
        if self.pinned.contains(key) {
            return None;
        }
        self.entries.shift_remove(key)
    }

    fn drop_key(&mut self, key: &str) -> Option<Instrument> {
        let inst = self.entries.shift_remove(key);
        for owner in self.refs.remove(key).unwrap_or_default() {
            if let Some(owned) = self.by_owner.get_mut(&owner) {
                owned.shift_remove(key);
                if owned.is_empty() {
                    self.by_owner.remove(&owner);
                }
            }
        }
        inst
    }
}

/// `validateSubscribe(instruments)`: a clean list of 1–100 known-segment instruments.
pub fn validate_subscribe(instruments: Option<&Value>) -> Result<Vec<Instrument>> {
    let list = match instruments {
        Some(Value::Array(a)) if !a.is_empty() && a.len() <= 100 => a,
        _ => {
            return Err(ProxyError::Input(
                "instruments must be an array of 1-100 items".into(),
            ))
        }
    };
    list.iter()
        .map(|i| {
            let seg = js::str_nullish(js::get(Some(i), "ExchangeSegment"));
            let id = js::str_nullish(js::get(Some(i), "SecurityId"));
            let id_ok = (1..=10).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_digit());
            if !is_segment_name(&seg) || !id_ok {
                return Err(ProxyError::Input(
                    "Invalid instrument in subscribe payload".into(),
                ));
            }
            Ok(Instrument {
                segment: seg,
                security_id: id,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn inst(id: u32) -> Instrument {
        Instrument::new("NSE_FNO", &id.to_string())
    }
    fn idx(id: u32) -> Instrument {
        Instrument::new("IDX_I", &id.to_string())
    }

    // Ports of src/test/proxySubscriptions.test.ts.

    #[test]
    fn reference_counts_per_socket_and_releases_on_close() {
        let mut r = SubscriptionRegistry::new(10, &[idx(13)]);
        let (a, b) = (1u64, 2u64);
        assert_eq!(r.subscribe(a, &[inst(1), inst(2)]).unwrap().added.len(), 2);
        assert_eq!(
            r.subscribe(b, &[inst(2), inst(3)]).unwrap().added,
            vec![inst(3)]
        );
        assert_eq!(r.len(), 4);
        assert_eq!(r.release(a), vec![inst(1)]);
        assert!(r.has("NSE_FNO:2"));
        let mut ids: Vec<String> = r.release(b).into_iter().map(|i| i.security_id).collect();
        ids.sort();
        assert_eq!(ids, ["2", "3"]);
        assert_eq!(r.len(), 1); // pinned index stays
        assert_eq!(r.release(b), vec![]); // idempotent
    }

    #[test]
    fn owners_and_pinned_keys_route_ticks() {
        let mut r = SubscriptionRegistry::new(10, &[idx(13)]);
        r.subscribe(2u64, &[inst(1)]).unwrap();
        r.subscribe(1, &[inst(1), inst(2)]).unwrap();
        assert_eq!(r.owners("NSE_FNO:1"), vec![2, 1]); // subscription order
        assert_eq!(r.owners("NSE_FNO:2"), vec![1]);
        assert!(r.owners("NSE_FNO:3").is_empty());
        assert!(r.is_pinned("IDX_I:13") && !r.is_pinned("NSE_FNO:1"));
        assert_eq!(r.owned_by(1).map(|s| s.len()), Some(2));
        r.release(1);
        assert_eq!(r.owners("NSE_FNO:1"), vec![2]);
        assert!(r.owned_by(1).is_none());
    }

    #[test]
    fn explicit_unsubscribe_leaves_other_sockets_alone() {
        let mut r = SubscriptionRegistry::new(10, &[]);
        r.subscribe(1u64, &[inst(1), inst(2)]).unwrap();
        r.subscribe(2, &[inst(2)]).unwrap();
        assert_eq!(r.unsubscribe(1, &[inst(1), inst(2)]), vec![inst(1)]);
        assert!(r.has("NSE_FNO:2"));
        assert_eq!(r.unsubscribe(1, &[inst(2)]), vec![]);
    }

    #[test]
    fn evicts_least_recently_subscribed_at_the_limit() {
        let mut r = SubscriptionRegistry::new(4, &[idx(13)]);
        r.subscribe(1u64, &[inst(1), inst(2), inst(3)]).unwrap();
        r.subscribe(1, &[inst(1)]).unwrap(); // touch 1 so 2 is now the oldest
        let c = r.subscribe(1, &[inst(4)]).unwrap();
        assert_eq!(c.added, vec![inst(4)]);
        assert_eq!(c.released, vec![inst(2)]);
        assert_eq!(r.len(), 4);
        assert!(r.has("IDX_I:13"));
        for i in 5..50 {
            r.subscribe(1, &[inst(i)]).unwrap();
        }
        assert_eq!(r.len(), 4);
    }

    #[test]
    fn refuses_a_request_larger_than_the_unpinned_budget() {
        let mut r = SubscriptionRegistry::new(3, &[idx(13)]);
        let e = r.subscribe(9u64, &[inst(1), inst(2), inst(3)]).unwrap_err();
        assert_eq!(e.message(), "Subscription limit reached");
        assert_eq!(r.len(), 1);
    }

    #[test]
    fn eviction_drops_every_owner_of_the_evicted_key() {
        let mut r = SubscriptionRegistry::new(2, &[]);
        r.subscribe(1u64, &[inst(1)]).unwrap();
        r.subscribe(2, &[inst(1), inst(2)]).unwrap();
        let c = r.subscribe(2, &[inst(3)]).unwrap();
        assert_eq!(c.released, vec![inst(1)]);
        // Socket 1 no longer owns anything: its close releases nothing.
        assert_eq!(r.release(1), vec![]);
        assert_eq!(r.values(), vec![inst(2), inst(3)]);
    }

    #[test]
    fn releases_a_sockets_keys_on_close_even_after_an_eviction_emptied_its_set() {
        // The socket's own subscribe evicts its only key: the new key is still tracked.
        let mut r = SubscriptionRegistry::new(1, &[]);
        r.subscribe(1u64, &[inst(1)]).unwrap();
        let c = r.subscribe(1, &[inst(2)]).unwrap();
        assert_eq!((c.added, c.released), (vec![inst(2)], vec![inst(1)]));
        assert_eq!(r.release(1), vec![inst(2)]);
        assert_eq!(r.len(), 0);
        // Another socket evicts all of 1's keys; 1 subscribes again, then closes.
        let mut r = SubscriptionRegistry::new(2, &[idx(13)]);
        r.subscribe(1u64, &[inst(1)]).unwrap();
        assert_eq!(r.subscribe(2, &[inst(2)]).unwrap().released, vec![inst(1)]);
        assert_eq!(r.subscribe(1, &[inst(3)]).unwrap().released, vec![inst(2)]);
        assert_eq!(r.release(2), vec![]);
        assert_eq!(r.release(1), vec![inst(3)]);
        assert_eq!(r.len(), 1);
    }

    #[test]
    fn duplicates_in_one_request_count_once() {
        let mut r = SubscriptionRegistry::new(10, &[idx(13)]);
        let c = r.subscribe(1u64, &[inst(1), inst(1), idx(13)]).unwrap();
        assert_eq!(c.added, vec![inst(1)]);
        assert_eq!(r.len(), 2);
        // A pinned key is never released, even by its last owner.
        assert_eq!(r.release(1), vec![inst(1)]);
        assert!(r.has("IDX_I:13"));
    }

    #[test]
    fn validates_subscribe_payloads() {
        let ok = validate_subscribe(Some(&json!([
            { "ExchangeSegment": "NSE_FNO", "SecurityId": 35001 },
            { "ExchangeSegment": "IDX_I", "SecurityId": "13", "extra": true },
        ])))
        .unwrap();
        assert_eq!(ok, vec![inst(35001), idx(13)]);
        let bad_list = "instruments must be an array of 1-100 items";
        let bad_item = "Invalid instrument in subscribe payload";
        for (v, msg) in [
            (None, bad_list),
            (Some(json!([])), bad_list),
            (Some(json!("x")), bad_list),
            (
                Some(json!(vec![
                    json!({ "ExchangeSegment": "IDX_I", "SecurityId": "1" });
                    101
                ])),
                bad_list,
            ),
            (Some(json!([null])), bad_item),
            (
                Some(json!([{ "ExchangeSegment": "NSE", "SecurityId": "1" }])),
                bad_item,
            ),
            (
                Some(json!([{ "ExchangeSegment": "IDX_I", "SecurityId": "12345678901" }])),
                bad_item,
            ),
            (
                Some(json!([{ "ExchangeSegment": "IDX_I", "SecurityId": 1.5 }])),
                bad_item,
            ),
            (
                Some(json!([{ "ExchangeSegment": "IDX_I", "SecurityId": "-1" }])),
                bad_item,
            ),
            (Some(json!([{ "ExchangeSegment": "IDX_I" }])), bad_item),
        ] {
            assert_eq!(
                validate_subscribe(v.as_ref()).unwrap_err().message(),
                msg,
                "{v:?}"
            );
        }
        // 13.0 is the number 13 in JS: String(13) = "13".
        assert_eq!(
            validate_subscribe(Some(
                &json!([{ "ExchangeSegment": "IDX_I", "SecurityId": 13.0 }])
            ))
            .unwrap(),
            vec![idx(13)]
        );
    }
}
