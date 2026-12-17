//! `/api/x/chain-multi` (ports `legFromNse`, `legFromDhan`, `chainRowsFromNse`,
//! `chainRowsFromDhan` and `chainMulti`): several expiries of one chain in the client's
//! `OptionDataExt` row shape, from Dhan when the caller has keys (and the index has a Dhan chain),
//! else from NSE.

use std::collections::HashMap;
use std::sync::Arc;

use serde_json::{json, Map, Value};

use crate::cache::{Priority, LAST_GOOD_TTL_MS};
use crate::dhan::{chain_last_good_max_age, cred_tag, underlying, Creds};
use crate::error::{ProxyError, Result};
use crate::js::{self, get, nullish, or, to_num, truthy};
use crate::nse::BSE_ONLY;
use crate::state::AppState;
use crate::time::now_ms;
use crate::validate::{to_iso_value, v_expiry};

use super::Fetched;

/// `Math.round(x * 100) / 100` for a number (`n2` of a number: non-finite becomes 0).
fn n2f(x: f64) -> f64 {
    js::n2(Some(&js::num(x)))
}

fn zero_leg() -> Value {
    json!({ "ltp": 0, "oi": 0, "oiChange": 0, "volume": 0, "iv": 0, "delta": 0, "gamma": 0, "theta": 0, "vega": 0, "bidPrice": 0, "askPrice": 0 })
}

/// `legFromNse(l)`.
pub fn leg_from_nse(l: Option<&Value>) -> Value {
    if !truthy(l) {
        return zero_leg();
    }
    let n = |k: &str| to_num(get(l, k));
    let ltp = n("lastPrice");
    let change = get(l, "change").map(|v| js::n2(Some(v)));
    let mut leg = Map::new();
    for (k, v) in [
        ("ltp", ltp),
        ("oi", n("openInterest")),
        ("oiChange", n("changeinOpenInterest")),
        ("volume", n("totalTradedVolume")),
        ("iv", n("impliedVolatility")),
        ("delta", 0.0),
        ("gamma", 0.0),
        ("theta", 0.0),
        ("vega", 0.0),
        ("bidPrice", n("bidprice")),
        ("askPrice", n("askPrice")),
    ] {
        leg.insert(k.into(), js::num(v));
    }
    if let Some(change) = change {
        leg.insert("change".into(), js::num(change));
        if ltp > 0.0 {
            leg.insert("prevClose".into(), js::num(n2f(ltp - change)));
        }
    }
    if get(l, "pChange").is_some() || get(l, "pchange").is_some() {
        let v = nullish(get(l, "pChange"), get(l, "pchange"));
        leg.insert("pChange".into(), js::num(js::n2(v)));
    }
    if get(l, "bidQty").is_some() {
        leg.insert("bidQty".into(), js::num(n("bidQty")));
    }
    if get(l, "askQty").is_some() {
        leg.insert("askQty".into(), js::num(n("askQty")));
    }
    if truthy(get(l, "identifier")) {
        leg.insert(
            "securityId".into(),
            json!(js::to_string(get(l, "identifier"))),
        );
    }
    Value::Object(leg)
}

/// `legFromDhan(l)`.
pub fn leg_from_dhan(l: Option<&Value>) -> Value {
    if !truthy(l) {
        return zero_leg();
    }
    let g = or(get(l, "greeks"), None);
    let n = |k: &str| to_num(get(l, k));
    let ltp = to_num(nullish(get(l, "last_price"), get(l, "ltp")));
    let oi = n("oi");
    // No previous_oi means the change is unknown, not zero: null on the wire.
    let oi_change = match get(l, "previous_oi") {
        None | Some(Value::Null) => None,
        Some(p) => Some(oi - to_num(Some(p))),
    };
    let mut leg = Map::new();
    for (k, v) in [
        ("ltp", ltp),
        ("oi", oi),
        ("oiChange", oi_change.unwrap_or(f64::NAN)),
        ("volume", n("volume")),
        ("iv", n("implied_volatility")),
        ("delta", to_num(get(g, "delta"))),
        ("gamma", to_num(get(g, "gamma"))),
        ("theta", to_num(get(g, "theta"))),
        ("vega", to_num(get(g, "vega"))),
        ("bidPrice", n("top_bid_price")),
        ("askPrice", n("top_ask_price")),
    ] {
        leg.insert(k.into(), js::num(v));
    }
    let pc = n("previous_close_price");
    if pc > 0.0 {
        leg.insert("prevClose".into(), js::num(pc));
        if ltp > 0.0 {
            leg.insert("change".into(), js::num(n2f(ltp - pc)));
            leg.insert("pChange".into(), js::num(n2f(((ltp - pc) / pc) * 100.0)));
        }
    }
    if get(l, "top_bid_quantity").is_some() {
        leg.insert("bidQty".into(), js::num(n("top_bid_quantity")));
    }
    if get(l, "top_ask_quantity").is_some() {
        leg.insert("askQty".into(), js::num(n("top_ask_quantity")));
    }
    if let Some(id) = get(l, "security_id") {
        leg.insert("securityId".into(), json!(js::to_string(Some(id))));
    }
    Value::Object(leg)
}

fn row(strike: f64, ce: Value, pe: Value) -> Value {
    json!({ "strikePrice": js::num(strike), "ce": ce, "pe": pe })
}

fn strike_of(r: &Value) -> f64 {
    r["strikePrice"].as_f64().unwrap_or(0.0)
}

/// Keep strikes > 0, ascending (a stable sort, like `Array.prototype.sort`).
fn finish(mut rows: Vec<Value>) -> Vec<Value> {
    rows.retain(|r| strike_of(r) > 0.0);
    rows.sort_by(|a, b| {
        strike_of(a)
            .partial_cmp(&strike_of(b))
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    rows
}

/// `chainRowsFromNse(json, expiryIso)`.
pub fn chain_rows_from_nse(json: &Value, expiry_iso: &str) -> Result<Vec<Value>> {
    let data = or(get(get(Some(json), "records"), "data"), None);
    let list: &[Value] = match data {
        None => &[],
        Some(Value::Array(a)) => a,
        Some(_) => {
            return Err(ProxyError::other(
                "(json?.records?.data || []).filter is not a function",
            ))
        }
    };
    let mut rows = Vec::new();
    for r in list {
        if r.is_null() {
            let prop = if expiry_iso.is_empty() {
                "strikePrice"
            } else {
                "expiryDate"
            };
            return Err(ProxyError::other(format!(
                "Cannot read properties of null (reading '{prop}')"
            )));
        }
        let r = Some(r);
        if !expiry_iso.is_empty() {
            let e = or(or(get(r, "expiryDate"), get(r, "expiryDates")), None);
            let e = to_iso_value(Some(e.unwrap_or(&json!(""))));
            if e != expiry_iso {
                continue;
            }
        }
        rows.push(row(
            to_num(get(r, "strikePrice")),
            leg_from_nse(get(r, "CE")),
            leg_from_nse(get(r, "PE")),
        ));
    }
    Ok(finish(rows))
}

/// `chainRowsFromDhan(data)`: `Object.entries(data?.oc || {})`.
pub fn chain_rows_from_dhan(data: Option<&Value>) -> Vec<Value> {
    let oc = or(get(data, "oc"), None);
    let entries: Vec<(String, Option<&Value>)> = match oc {
        Some(Value::Object(m)) => js::entries(m)
            .into_iter()
            .map(|(k, v)| (k.clone(), Some(v)))
            .collect(),
        Some(Value::Array(a)) => a
            .iter()
            .enumerate()
            .map(|(i, v)| (i.to_string(), Some(v)))
            .collect(),
        Some(Value::String(s)) => s
            .chars()
            .enumerate()
            .map(|(i, _)| (i.to_string(), None))
            .collect(),
        _ => Vec::new(),
    };
    let rows = entries
        .into_iter()
        .map(|(k, v)| {
            row(
                to_num(Some(&Value::String(k))),
                leg_from_dhan(get(v, "ce")),
                leg_from_dhan(get(v, "pe")),
            )
        })
        .collect();
    finish(rows)
}

/// `pick(list)` of `chainMulti`.
fn pick(expiries_param: &str, list: &[String]) -> Result<Vec<String>> {
    Ok(match expiries_param {
        "all" => list.iter().take(8).cloned().collect(),
        "next3" => list.iter().take(3).cloned().collect(),
        _ => {
            let mut wanted = Vec::new();
            for s in expiries_param.split(',') {
                let e = v_expiry(Some(js::trim(s)))?;
                if !e.is_empty() {
                    wanted.push(e);
                }
            }
            wanted.truncate(8);
            wanted.retain(|w| list.contains(w));
            wanted
        }
    })
}

fn strings(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array)
        .map(|a| a.iter().map(|x| js::to_string(Some(x))).collect())
        .unwrap_or_default()
}

/// One expiry's chain in `chainMulti` (`got`): rows, where it came from, and whether it is a saved copy.
struct Got {
    chain: Vec<Value>,
    source: &'static str,
    stale: bool,
}

/// `chainsInSession(now)`: pre-open to the close on trading days.
fn chains_in_session(now: i64) -> bool {
    !matches!(
        crate::trading::guard::market_session(now),
        crate::trading::guard::Session::Closed(_)
    )
}

impl AppState {
    /// `recentDhanChain(symbol, exp, creds)`: the last-good Dhan chain when recent enough to stand
    /// in for a failed fetch (10 minutes in session, the store TTL after hours).
    fn recent_dhan_chain(&self, symbol: &str, exp: &str, creds: &Creds) -> Option<Value> {
        let lg = self.last_good.get(&format!(
            "lastgood:dhan:oc:{}:{symbol}:{exp}",
            cred_tag(Some(creds))
        ))?;
        let now = now_ms();
        (now - lg.timestamp <= chain_last_good_max_age(chains_in_session(now), LAST_GOOD_TTL_MS))
            .then_some(lg.data)
    }

    /// `chainMulti(symbol, expiriesParam, creds)`: several expiries as
    /// `{ data: { symbol, spot, expiries, missing }, source, meta, reason }`.
    ///
    /// Dhan first: cached expiries as they are, the rest one at a time through the background lane
    /// of the option-chain queue, each with its own error handling; a failed expiry falls back to a
    /// recent last-good Dhan copy, then NSE fills just the missing ones (never for BSE-only
    /// indices). What still has no chain is listed in `missing` instead of failing the answer.
    pub async fn chain_multi(
        self: &Arc<Self>,
        symbol: &str,
        expiries_param: &str,
        creds: Option<&Creds>,
    ) -> Result<Fetched> {
        let mut got: HashMap<String, Got> = HashMap::new();
        let mut spot = 0.0;
        let mut exps: Option<Vec<String>> = None;
        let mut first_error: Option<ProxyError> = None;
        let note = |e: ProxyError, first: &mut Option<ProxyError>| {
            if first.is_none() {
                *first = Some(e);
            }
        };
        let bse_only = BSE_ONLY.contains(&symbol);

        if let Some(c) = creds.filter(|_| underlying(symbol).is_some()) {
            let list = match self.dhan_expiry_list(symbol, c).await {
                Ok(v) => Some(strings(get(Some(&v), "data"))),
                Err(e) if e.is_input() || bse_only => return Err(e),
                Err(e) => {
                    note(e, &mut first_error);
                    None
                }
            };
            if let Some(list) = list.filter(|l| !l.is_empty()) {
                let picked = pick(expiries_param, &list)?;
                let take = |got: &mut HashMap<String, Got>,
                            e: &str,
                            oc: &Value,
                            stale: bool,
                            spot: &mut f64| {
                    let data = get(Some(oc), "data");
                    let chain = chain_rows_from_dhan(data);
                    if chain.is_empty() {
                        return;
                    }
                    if *spot == 0.0 {
                        *spot = to_num(get(data, "last_price"));
                    }
                    got.insert(
                        e.to_string(),
                        Got {
                            chain,
                            source: "dhan",
                            stale,
                        },
                    );
                };
                // Cached expiries first, so a busy queue cannot cost data already held.
                for e in &picked {
                    if let Some(hit) = self.peek_dhan_chain(symbol, e, c) {
                        take(&mut got, e, &hit, false, &mut spot);
                    }
                }
                for e in &picked {
                    if got.contains_key(e) {
                        continue;
                    }
                    match self
                        .dhan_option_chain_with(symbol, e, c, Priority::Background)
                        .await
                    {
                        Ok(oc) => take(&mut got, e, &oc, false, &mut spot),
                        Err(err) if err.is_input() => return Err(err),
                        Err(err) => {
                            note(err, &mut first_error);
                            if let Some(lg) = self.recent_dhan_chain(symbol, e, c) {
                                take(&mut got, e, &lg, true, &mut spot);
                            }
                        }
                    }
                }
                exps = Some(picked);
            }
        }

        let need_nse: Option<Vec<String>> = exps.as_ref().map(|x| {
            x.iter()
                .filter(|e| !got.contains_key(*e))
                .cloned()
                .collect()
        });
        if !bse_only && need_nse.as_ref().is_none_or(|n| !n.is_empty()) {
            let nse: Result<()> = async {
                let list = self.nse_expiries(symbol).await?;
                let want = match &need_nse {
                    None => pick(expiries_param, &list)?,
                    Some(n) => n.iter().filter(|e| list.contains(e)).cloned().collect(),
                };
                if exps.is_none() {
                    exps = Some(want.clone());
                }
                for e in &want {
                    let one: Result<()> = async {
                        let json = self.nse_option_chain(symbol, e).await?;
                        let chain = chain_rows_from_nse(&json, e)?;
                        if chain.is_empty() {
                            return Ok(());
                        }
                        if spot == 0.0 {
                            let j = Some(&json);
                            spot = to_num(get(get(j, "records"), "underlyingValue"));
                            if spot == 0.0 {
                                let first = js::idx(get(get(j, "records"), "data"), 0);
                                spot = to_num(get(get(first, "CE"), "underlyingValue"));
                            }
                        }
                        got.insert(
                            e.clone(),
                            Got {
                                chain,
                                source: "nse",
                                stale: false,
                            },
                        );
                        Ok(())
                    }
                    .await;
                    if let Err(err) = one {
                        note(err, &mut first_error);
                    }
                }
                Ok(())
            }
            .await;
            if let Err(err) = nse {
                note(err, &mut first_error);
            }
        }

        let order = exps.unwrap_or_default();
        let expiries: Vec<Value> = order
            .iter()
            .filter_map(|e| {
                got.get(e)
                    .map(|g| json!({ "expiry": e, "chain": g.chain.clone() }))
            })
            .collect();
        if expiries.is_empty() {
            return Err(match first_error {
                Some(e @ ProxyError::Upstream { .. }) => e,
                other => ProxyError::upstream(
                    if creds.is_some() { "dhan" } else { "nse" },
                    204,
                    match other {
                        Some(e) => js::truncate(e.message(), 160),
                        None => "No chain data for the requested expiries".into(),
                    },
                ),
            });
        }
        let missing: Vec<String> = order
            .iter()
            .filter(|e| !got.contains_key(*e))
            .cloned()
            .collect();
        let stale: Vec<String> = order
            .iter()
            .filter(|e| got.get(*e).is_some_and(|g| g.stale))
            .cloned()
            .collect();
        let mut sources: Vec<&str> = order
            .iter()
            .filter_map(|e| got.get(e).map(|g| g.source))
            .collect();
        sources.dedup();
        sources.sort_unstable();
        sources.dedup();
        let mixed = sources.len() > 1;
        let source = if mixed { "dhan" } else { sources[0] };
        let mut meta = Map::new();
        if !missing.is_empty() {
            meta.insert("missing".into(), json!(missing));
        }
        if !stale.is_empty() {
            meta.insert("staleExpiries".into(), json!(stale));
        }
        if mixed {
            meta.insert("mixed".into(), json!(true));
        }
        let mut reasons = Vec::new();
        if !missing.is_empty() {
            reasons.push(format!(
                "{} of {} expiries unavailable{}",
                missing.len(),
                order.len(),
                first_error
                    .as_ref()
                    .map(|e| format!(" ({})", js::truncate(e.message(), 100)))
                    .unwrap_or_default()
            ));
        }
        if !stale.is_empty() {
            reasons.push(format!(
                "{} from a saved copy under 10 min old",
                stale.len()
            ));
        }
        Ok(Fetched {
            source: Some(source),
            reason: (!reasons.is_empty()).then(|| reasons.join("; ")),
            meta: (!meta.is_empty()).then_some(meta),
            ..Fetched::data(json!({
                "symbol": symbol, "spot": js::num(spot), "expiries": expiries, "missing": missing,
            }))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dhan_legs_and_rows() {
        let data = json!({ "last_price": 25100.5, "oc": {
            "25100.000000": { "ce": { "last_price": 120.5, "oi": 1000, "previous_oi": 800, "volume": 50, "implied_volatility": 11.25, "greeks": { "delta": 0.52, "gamma": 0.001, "theta": -12.3, "vega": 9.1 }, "top_bid_price": 120.4, "top_ask_price": 120.6, "top_bid_quantity": 75, "top_ask_quantity": 150, "previous_close_price": 110, "security_id": 42528 }, "pe": null },
            "25,000.000000": { "ce": { "ltp": 10 } },
            "abc": { "ce": { "ltp": 1 } }
        }});
        let rows = chain_rows_from_dhan(Some(&data));
        assert_eq!(
            js::to_json(&Value::Array(rows)),
            r#"[{"strikePrice":25000,"ce":{"ltp":10,"oi":0,"oiChange":null,"volume":0,"iv":0,"delta":0,"gamma":0,"theta":0,"vega":0,"bidPrice":0,"askPrice":0},"pe":{"ltp":0,"oi":0,"oiChange":0,"volume":0,"iv":0,"delta":0,"gamma":0,"theta":0,"vega":0,"bidPrice":0,"askPrice":0}},{"strikePrice":25100,"ce":{"ltp":120.5,"oi":1000,"oiChange":200,"volume":50,"iv":11.25,"delta":0.52,"gamma":0.001,"theta":-12.3,"vega":9.1,"bidPrice":120.4,"askPrice":120.6,"prevClose":110,"change":10.5,"pChange":9.55,"bidQty":75,"askQty":150,"securityId":"42528"},"pe":{"ltp":0,"oi":0,"oiChange":0,"volume":0,"iv":0,"delta":0,"gamma":0,"theta":0,"vega":0,"bidPrice":0,"askPrice":0}}]"#
        );
    }

    #[test]
    fn picks() {
        let list: Vec<String> = ["2025-10-28", "2025-11-04", "2025-11-11", "2025-11-18"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(pick("next3", &list).unwrap().len(), 3);
        assert_eq!(pick("all", &list).unwrap().len(), 4);
        assert_eq!(
            pick("04-Nov-2025,2030-01-01, 2025-10-28", &list).unwrap(),
            vec!["2025-11-04", "2025-10-28"]
        );
        assert!(pick("2025-10-2x,2025-10-28", &list).is_err());
    }
}
