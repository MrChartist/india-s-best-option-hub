//! Caching and flow control (ports `LRUCache`, `coalesce`, `RateQueue` and the last-good store
//! `setLastGood` / `getLastGood` with its atomic `.cache/*.json` files).

use std::collections::HashMap;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use futures_util::future::{BoxFuture, FutureExt, Shared};
use indexmap::IndexMap;
use serde_json::{json, Value};

use crate::error::{ProxyError, Result};
use crate::js;
use crate::time::now_ms;

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

// ── LRUCache ──────────────────────────────────────────────────────────────────────────────────

/// `LRUCache(max)`: TTL entries, least recently used evicted first.
pub struct LruCache {
    max: usize,
    map: Mutex<IndexMap<String, (Value, Instant)>>,
}

impl LruCache {
    pub fn new(max: usize) -> Self {
        Self {
            max,
            map: Mutex::new(IndexMap::new()),
        }
    }

    pub fn get(&self, key: &str) -> Option<Value> {
        let mut m = lock(&self.map);
        let (v, expiry) = m.shift_remove(key)?;
        if Instant::now() >= expiry {
            return None;
        }
        m.insert(key.to_string(), (v.clone(), expiry));
        Some(v)
    }

    pub fn set(&self, key: &str, value: Value, ttl_ms: u64) {
        let mut m = lock(&self.map);
        m.shift_remove(key);
        m.insert(
            key.to_string(),
            (value, Instant::now() + Duration::from_millis(ttl_ms)),
        );
        while m.len() > self.max {
            m.shift_remove_index(0);
        }
    }

    pub fn len(&self) -> usize {
        lock(&self.map).len()
    }
}

// ── coalesce ──────────────────────────────────────────────────────────────────────────────────

type SharedResult = Shared<BoxFuture<'static, Result<Value>>>;

/// `coalesce(key, fn)`: identical concurrent calls share one in-flight upstream request.
///
/// As with a JS promise, the work runs to completion on its own task even if every caller goes
/// away, so a cancelled browser request cannot leave a half-done fetch behind.
#[derive(Clone, Default)]
pub struct Coalescer {
    map: Arc<Mutex<HashMap<String, SharedResult>>>,
}

impl Coalescer {
    pub async fn run<F, Fut>(&self, key: &str, f: F) -> Result<Value>
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = Result<Value>> + Send + 'static,
    {
        let shared = {
            let mut map = lock(&self.map);
            if let Some(s) = map.get(key) {
                s.clone()
            } else {
                let fut = f();
                let owner = self.map.clone();
                let k = key.to_string();
                // The task removes its own entry; it cannot do so before the insert below because
                // the map lock is held until then.
                let handle = tokio::spawn(async move {
                    let r = fut.await;
                    lock(&owner).remove(&k);
                    r
                });
                let s = async move {
                    handle
                        .await
                        .unwrap_or_else(|e| Err(ProxyError::other(format!("task failed: {e}"))))
                }
                .boxed()
                .shared();
                map.insert(key.to_string(), s.clone());
                s
            }
        };
        shared.await
    }

    pub fn len(&self) -> usize {
        lock(&self.map).len()
    }
}

// ── RateQueue ─────────────────────────────────────────────────────────────────────────────────

/// `RateQueue(minIntervalMs, { maxDepth, maxWaitMs, source })`: jobs run one at a time, each
/// starting at least `min` after the previous one started. Bounded queues (the Dhan ones) reject a
/// call with a 429 when `max_depth` jobs are already waiting, and drop a job that waited longer
/// than `max_wait` for its turn (its caller has most likely timed out). The NSE and Yahoo queues
/// are unbounded.
pub struct RateQueue {
    min: Duration,
    max_depth: usize,
    max_wait: Option<Duration>,
    source: &'static str,
    pending: AtomicUsize,
    last: tokio::sync::Mutex<Option<tokio::time::Instant>>,
}

/// Decrements the waiting count once a job's turn has come (or its caller went away).
struct PendingGuard<'a>(Option<&'a AtomicUsize>);

impl PendingGuard<'_> {
    fn release(&mut self) {
        if let Some(p) = self.0.take() {
            p.fetch_sub(1, Ordering::SeqCst);
        }
    }
}

impl Drop for PendingGuard<'_> {
    fn drop(&mut self) {
        self.release();
    }
}

impl RateQueue {
    pub fn new(min_interval_ms: u64) -> Self {
        Self::bounded(min_interval_ms, usize::MAX, None, "queue")
    }

    pub fn bounded(
        min_interval_ms: u64,
        max_depth: usize,
        max_wait_ms: Option<u64>,
        source: &'static str,
    ) -> Self {
        Self {
            min: Duration::from_millis(min_interval_ms),
            max_depth,
            max_wait: max_wait_ms.map(Duration::from_millis),
            source,
            pending: AtomicUsize::new(0),
            last: tokio::sync::Mutex::new(None),
        }
    }

    /// Jobs waiting for their turn (`queue.depth`).
    #[cfg(test)]
    pub fn depth(&self) -> usize {
        self.pending.load(Ordering::SeqCst)
    }

    fn min_ms(&self) -> i64 {
        self.min.as_millis() as i64
    }

    /// Unbounded scheduling (NSE, Yahoo).
    pub async fn schedule<T>(&self, job: impl Future<Output = T>) -> T {
        let mut last = self.last.lock().await; // FIFO, held until the job finishes (as the JS chain is)
        if let Some(prev) = *last {
            tokio::time::sleep_until(prev + self.min).await;
        }
        *last = Some(tokio::time::Instant::now());
        job.await
    }

    /// `schedule(fn)` with the depth and wait limits.
    pub async fn schedule_bounded<T>(&self, job: impl Future<Output = Result<T>>) -> Result<T> {
        let waiting = self.pending.load(Ordering::SeqCst);
        if waiting >= self.max_depth {
            return Err(ProxyError::Upstream {
                source: self.source,
                status: 429,
                message: format!(
                    "{} queue full ({waiting} waiting); retry shortly",
                    self.source
                ),
                retry_after_ms: self.min_ms(),
            });
        }
        self.pending.fetch_add(1, Ordering::SeqCst);
        let mut guard = PendingGuard(Some(&self.pending));
        let enqueued = Instant::now();
        let mut last = self.last.lock().await;
        if let Some(max) = self.max_wait {
            if enqueued.elapsed() > max {
                guard.release();
                return Err(ProxyError::Upstream {
                    source: self.source,
                    status: 429,
                    message: format!(
                        "{} queue wait exceeded {}s; request dropped",
                        self.source,
                        js::round(max.as_millis() as f64 / 1000.0)
                    ),
                    retry_after_ms: self.min_ms(),
                });
            }
        }
        if let Some(prev) = *last {
            tokio::time::sleep_until(prev + self.min).await;
        }
        *last = Some(tokio::time::Instant::now());
        guard.release();
        job.await
    }
}

// ── Last-good store ───────────────────────────────────────────────────────────────────────────

pub const LAST_GOOD_TTL_MS: i64 = 18 * 60 * 60 * 1000;
pub const LONG_LAST_GOOD_TTL_MS: i64 = 14 * 24 * 60 * 60 * 1000;
const LAST_GOOD_MAX: usize = 600;
const LAST_GOOD_PERSIST_MS: i64 = 60 * 1000;

/// `{ key, data, source, timestamp }`, the same JSON the Node proxy writes to `.cache/`.
#[derive(Clone, Debug)]
pub struct LastGoodEntry {
    pub key: String,
    pub data: Value,
    pub source: String,
    pub timestamp: i64,
}

impl LastGoodEntry {
    fn to_json(&self) -> String {
        js::to_json(
            &json!({ "key": self.key, "data": self.data, "source": self.source, "timestamp": self.timestamp }),
        )
    }

    fn from_json(v: &Value) -> Option<Self> {
        let key = v.get("key")?.as_str()?.to_string();
        let data = v.get("data")?.clone();
        let source = v
            .get("source")
            .and_then(Value::as_str)
            .unwrap_or("cache")
            .to_string();
        let timestamp = v.get("timestamp")?.as_f64()? as i64;
        Some(Self {
            key,
            data,
            source,
            timestamp,
        })
    }
}

/// `lgTtl(key)`: immutable archive files are kept 14 days, everything else 18 hours.
pub fn lg_ttl(key: &str) -> i64 {
    if key.starts_with("archive:") {
        LONG_LAST_GOOD_TTL_MS
    } else {
        LAST_GOOD_TTL_MS
    }
}

/// `lgFile(key)`: the sanitised file name (the real key is stored inside the file).
pub fn lg_file_name(key: &str) -> String {
    // The JS regex has no `u` flag, so a non-BMP character is two code units and becomes "__".
    let mut clean = String::with_capacity(key.len());
    for c in key.chars() {
        if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
            clean.push(c);
        } else {
            clean.push_str(&"_".repeat(c.len_utf16()));
        }
    }
    clean.truncate(180);
    format!("{clean}.json")
}

#[derive(Default)]
struct LgInner {
    mem: IndexMap<String, LastGoodEntry>,
    persisted_at: HashMap<String, i64>,
    dirty: IndexMap<String, LastGoodEntry>,
}

/// Bounded last-good store: memory LRU (600 keys) plus, when a cache directory is configured,
/// throttled atomic writes so a restart (or the Node proxy sharing the directory) can rehydrate.
pub struct LastGood {
    dir: Option<PathBuf>,
    inner: Mutex<LgInner>,
}

impl LastGood {
    /// Create the store and rehydrate from `dir` (expired, corrupt and temp files are deleted).
    pub fn new(dir: Option<PathBuf>) -> Self {
        let store = Self {
            dir,
            inner: Mutex::new(LgInner::default()),
        };
        if let Some(dir) = &store.dir {
            let _ = std::fs::create_dir_all(dir);
            let mut found = Vec::new();
            if let Ok(rd) = std::fs::read_dir(dir) {
                for e in rd.flatten() {
                    let path = e.path();
                    let name = e.file_name().to_string_lossy().into_owned();
                    if name.ends_with(".tmp") {
                        let _ = std::fs::remove_file(&path);
                        continue;
                    }
                    if !name.ends_with(".json") {
                        continue;
                    }
                    match read_entry(&path) {
                        Some(entry) if now_ms() - entry.timestamp < lg_ttl(&entry.key) => {
                            found.push(entry)
                        }
                        _ => {
                            let _ = std::fs::remove_file(&path);
                        }
                    }
                }
            }
            found.sort_by_key(|e| e.timestamp);
            let mut inner = lock(&store.inner);
            for e in found {
                inner.persisted_at.insert(e.key.clone(), e.timestamp);
                store.remember(&mut inner, e);
            }
        }
        store
    }

    fn remember(&self, inner: &mut LgInner, entry: LastGoodEntry) {
        let key = entry.key.clone();
        inner.mem.shift_remove(&key);
        inner.mem.insert(key, entry);
        while inner.mem.len() > LAST_GOOD_MAX {
            if let Some((oldest, _)) = inner.mem.shift_remove_index(0) {
                inner.persisted_at.remove(&oldest);
                inner.dirty.shift_remove(&oldest);
                self.remove_file(&oldest);
            }
        }
    }

    fn remove_file(&self, key: &str) {
        if let Some(dir) = &self.dir {
            let _ = std::fs::remove_file(dir.join(lg_file_name(key)));
        }
    }

    /// `setLastGood(key, data, source)`.
    pub fn set(&self, key: &str, data: Value, source: &str) {
        let entry = LastGoodEntry {
            key: key.to_string(),
            data,
            source: source.to_string(),
            timestamp: now_ms(),
        };
        let mut inner = lock(&self.inner);
        self.remember(&mut inner, entry.clone());
        if self.dir.is_none() {
            return;
        }
        let last = inner.persisted_at.get(key).copied().unwrap_or(0);
        if now_ms() - last >= LAST_GOOD_PERSIST_MS {
            inner.dirty.shift_remove(key);
            inner.persisted_at.insert(key.to_string(), now_ms());
            drop(inner);
            self.write(entry);
        } else {
            inner.dirty.insert(key.to_string(), entry);
        }
    }

    /// Write entries whose throttle window has passed (called every 15 s).
    pub fn flush_dirty(&self, force: bool) {
        let ready: Vec<LastGoodEntry> = {
            let mut inner = lock(&self.inner);
            let now = now_ms();
            let keys: Vec<String> = inner
                .dirty
                .keys()
                .filter(|k| {
                    force
                        || now - inner.persisted_at.get(*k).copied().unwrap_or(0)
                            >= LAST_GOOD_PERSIST_MS
                })
                .cloned()
                .collect();
            keys.into_iter()
                .filter_map(|k| {
                    inner.persisted_at.insert(k.clone(), now);
                    inner.dirty.shift_remove(&k)
                })
                .collect()
        };
        for e in ready {
            self.write(e);
        }
    }

    fn write(&self, entry: LastGoodEntry) {
        let Some(dir) = &self.dir else { return };
        let file = dir.join(lg_file_name(&entry.key));
        let tmp = dir.join(format!(
            "{}.{}.tmp",
            lg_file_name(&entry.key),
            std::process::id()
        ));
        let res = std::fs::write(&tmp, entry.to_json()).and_then(|_| std::fs::rename(&tmp, &file));
        if let Err(e) = res {
            let _ = std::fs::remove_file(&tmp);
            eprintln!(
                "  proxy-rs: could not persist last-good {}: {}",
                js::truncate(&entry.key, 60),
                js::truncate(&e.to_string(), 80)
            );
        } else if !lock(&self.inner).mem.contains_key(&entry.key) {
            let _ = std::fs::remove_file(&file); // evicted while writing
        }
    }

    /// `getLastGood(key)`: memory first, then the file on disk; expired entries are ignored.
    pub fn get(&self, key: &str) -> Option<LastGoodEntry> {
        let mut inner = lock(&self.inner);
        if let Some(e) = inner.mem.get(key) {
            if now_ms() - e.timestamp < lg_ttl(key) {
                return Some(e.clone());
            }
            inner.mem.shift_remove(key);
        }
        let dir = self.dir.as_ref()?;
        let entry = read_entry(&dir.join(lg_file_name(key)))?;
        if entry.key == key && now_ms() - entry.timestamp < lg_ttl(key) {
            self.remember(&mut inner, entry.clone());
            return Some(entry);
        }
        None
    }

    pub fn len(&self) -> usize {
        lock(&self.inner).mem.len()
    }
}

fn read_entry(path: &Path) -> Option<LastGoodEntry> {
    let text = std::fs::read_to_string(path).ok()?;
    LastGoodEntry::from_json(&serde_json::from_str(&text).ok()?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lru_evicts_oldest_and_expires() {
        let c = LruCache::new(2);
        c.set("a", json!(1), 60_000);
        c.set("b", json!(2), 60_000);
        assert_eq!(c.get("a"), Some(json!(1))); // a is now most recent
        c.set("c", json!(3), 60_000);
        assert_eq!(c.get("b"), None);
        assert_eq!(c.len(), 2);
        c.set("d", json!(4), 0);
        assert_eq!(c.get("d"), None);
    }

    #[tokio::test]
    async fn coalesce_shares_one_call() {
        let co = Coalescer::default();
        let calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let mk = |calls: Arc<std::sync::atomic::AtomicUsize>| async move {
            calls.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            tokio::time::sleep(Duration::from_millis(50)).await;
            Ok(json!("x"))
        };
        let (a, b) = tokio::join!(
            co.run("k", || mk(calls.clone())),
            co.run("k", || mk(calls.clone()))
        );
        assert_eq!((a.unwrap(), b.unwrap()), (json!("x"), json!("x")));
        assert_eq!(calls.load(std::sync::atomic::Ordering::SeqCst), 1);
        assert_eq!(co.len(), 0);
    }

    #[tokio::test]
    async fn bounded_queue_rejects_when_full_and_drops_stale_jobs() {
        let q = Arc::new(RateQueue::bounded(100, 2, Some(50), "dhan"));
        let job = |v: i32| async move { Ok::<_, ProxyError>(v) };
        // The first job starts at once; the next two wait (depth 2), the fourth is rejected.
        let (a, b, c, d) = tokio::join!(
            q.schedule_bounded(job(1)),
            q.schedule_bounded(job(2)),
            q.schedule_bounded(job(3)),
            async {
                tokio::task::yield_now().await;
                q.schedule_bounded(job(4)).await
            }
        );
        assert_eq!(a.unwrap(), 1);
        assert_eq!(b.unwrap(), 2);
        // Job 3 waited ~100 ms (> 50) for its turn: dropped.
        let e = c.unwrap_err();
        assert_eq!(e.message(), "dhan queue wait exceeded 0s; request dropped");
        assert_eq!(e.status(), Some(429));
        let e = d.unwrap_err();
        assert_eq!(e.message(), "dhan queue full (2 waiting); retry shortly");
        assert_eq!(q.depth(), 0);
    }

    #[tokio::test]
    async fn queue_spaces_jobs() {
        let q = RateQueue::bounded(120, 10, None, "dhan");
        let t0 = tokio::time::Instant::now();
        let ok = |v: i32| async move { Ok::<_, ProxyError>(v) };
        let (a, b, c) = tokio::join!(
            q.schedule_bounded(ok(1)),
            q.schedule_bounded(ok(2)),
            q.schedule_bounded(ok(3))
        );
        assert_eq!((a.unwrap(), b.unwrap(), c.unwrap()), (1, 2, 3));
        assert!(t0.elapsed() >= Duration::from_millis(240));
    }

    #[test]
    fn last_good_persists_and_rehydrates() {
        let dir =
            std::env::temp_dir().join(format!("proxy-rs-lg-{}-{}", std::process::id(), now_ms()));
        {
            let lg = LastGood::new(Some(dir.clone()));
            lg.set("lastgood:nse:indices", json!({"a": 1}), "nse");
        }
        let file = dir.join("lastgood_nse_indices.json");
        let text = std::fs::read_to_string(&file).unwrap();
        assert!(text.starts_with(
            r#"{"key":"lastgood:nse:indices","data":{"a":1},"source":"nse","timestamp":"#
        ));
        let lg = LastGood::new(Some(dir.clone()));
        assert_eq!(lg.len(), 1);
        assert_eq!(
            lg.get("lastgood:nse:indices").unwrap().data,
            json!({"a": 1})
        );
        let _ = std::fs::remove_dir_all(dir);
    }
}
