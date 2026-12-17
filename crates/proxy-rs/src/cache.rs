//! Caching and flow control (ports `LRUCache`, `coalesce`, `RateQueue` and the last-good store
//! `setLastGood` / `getLastGood` with its atomic `.cache/*.json` files).

use std::collections::HashMap;
use std::future::Future;
use std::path::{Path, PathBuf};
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

    /// `inflight.has(key)`.
    pub fn has(&self, key: &str) -> bool {
        lock(&self.map).contains_key(key)
    }
}

// ── RateQueue ─────────────────────────────────────────────────────────────────────────────────

/// A queue lane (`server/lib/rateQueue.mjs`): "focus" is the chain on screen, "background" is
/// everything else (multi-expiry fetches, dashboard tiles, the recorder).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Priority {
    Focus,
    Background,
}

impl Priority {
    /// `parsePriority(value, fallback)`: "focus" / "background" (trimmed, any case), else `fallback`.
    pub fn parse(v: Option<&str>, fallback: Priority) -> Priority {
        match v.map(|s| js::trim(s).to_lowercase()).as_deref() {
            Some("focus") => Priority::Focus,
            Some("background") => Priority::Background,
            _ => fallback,
        }
    }
}

struct Job {
    key: Option<String>,
    enqueued: tokio::time::Instant,
    tx: tokio::sync::oneshot::Sender<Result<RunGuard>>,
}

#[derive(Default)]
struct Lanes {
    focus: std::collections::VecDeque<Job>,
    background: std::collections::VecDeque<Job>,
    running: bool,
    timer: bool,
    last: Option<tokio::time::Instant>,
}

struct QueueInner {
    min: Duration,
    max_depth: usize,
    max_wait: Option<Duration>,
    source: &'static str,
    focus_reserve: usize,
    lanes: Mutex<Lanes>,
}

/// Held while a job runs; dropping it lets the next job start.
pub struct RunGuard(Option<Arc<QueueInner>>);

impl Drop for RunGuard {
    fn drop(&mut self) {
        if let Some(inner) = self.0.take() {
            lock(&inner.lanes).running = false;
            pump(&inner);
        }
    }
}

impl QueueInner {
    fn err(&self, message: String) -> ProxyError {
        ProxyError::Upstream {
            source: self.source,
            status: 429,
            message,
            retry_after_ms: self.min.as_millis() as i64,
        }
    }
}

/// `pump()`: start the next job (focus lane first) once the previous one finished and `min` has
/// passed since it started; drop jobs that waited past `max_wait`.
fn pump(inner: &Arc<QueueInner>) {
    loop {
        let mut expired = Vec::new();
        let mut guard = lock(&inner.lanes);
        let l = &mut *guard;
        if l.running || l.timer {
            return;
        }
        let now = tokio::time::Instant::now();
        if let Some(max) = inner.max_wait {
            for lane in [&mut l.focus, &mut l.background] {
                let (keep, gone): (Vec<Job>, Vec<Job>) = lane
                    .drain(..)
                    .partition(|j| now.duration_since(j.enqueued) <= max);
                lane.extend(keep);
                expired.extend(gone);
            }
        }
        let next = if l.focus.is_empty() && l.background.is_empty() {
            None
        } else {
            match l.last.map(|t| t + inner.min).filter(|at| *at > now) {
                Some(at) => {
                    l.timer = true;
                    let i = inner.clone();
                    tokio::spawn(async move {
                        tokio::time::sleep_until(at).await;
                        lock(&i.lanes).timer = false;
                        pump(&i);
                    });
                    None
                }
                None => {
                    let job = l.focus.pop_front().or_else(|| l.background.pop_front());
                    let prev = l.last;
                    l.last = Some(now);
                    l.running = true;
                    job.map(|j| (j, prev))
                }
            }
        };
        drop(guard);
        for j in expired {
            let secs = js::round(inner.max_wait.unwrap_or_default().as_millis() as f64 / 1000.0);
            let _ = j.tx.send(Err(inner.err(format!(
                "{} queue wait exceeded {secs}s; request dropped",
                inner.source
            ))));
        }
        let Some((job, prev)) = next else {
            return;
        };
        match job.tx.send(Ok(RunGuard(Some(inner.clone())))) {
            Ok(()) => return,
            Err(back) => {
                // The caller went away before its turn: nothing ran, so the slot is not spent.
                if let Ok(mut g) = back {
                    g.0 = None;
                }
                let mut l = lock(&inner.lanes);
                l.running = false;
                l.last = prev;
            }
        }
    }
}

/// `RateQueue(minIntervalMs, { maxDepth, maxWaitMs, source, focusReserve })`
/// (`server/lib/rateQueue.mjs`): jobs run one at a time, each starting at least `min` after the
/// previous one started. Two lanes: when a slot opens a waiting focus job always goes first.
/// Bounded queues (the Dhan ones) refuse a call with a 429 when `max_depth` jobs already wait;
/// background jobs may not take the last `focus_reserve` slots. A job that waited longer than
/// `max_wait` is dropped instead of spending upstream quota. NSE and Yahoo queues are unbounded.
pub struct RateQueue {
    inner: Arc<QueueInner>,
}

impl RateQueue {
    pub fn new(min_interval_ms: u64) -> Self {
        Self::bounded(min_interval_ms, usize::MAX, None, "queue")
    }

    /// A bounded queue with Node's default `focusReserve` of 2.
    pub fn bounded(
        min_interval_ms: u64,
        max_depth: usize,
        max_wait_ms: Option<u64>,
        source: &'static str,
    ) -> Self {
        Self::with_reserve(min_interval_ms, max_depth, max_wait_ms, source, 2)
    }

    pub fn with_reserve(
        min_interval_ms: u64,
        max_depth: usize,
        max_wait_ms: Option<u64>,
        source: &'static str,
        focus_reserve: usize,
    ) -> Self {
        // Never reserve every slot: with a tiny max_depth background work still gets one.
        let focus_reserve = if max_depth == usize::MAX {
            0
        } else {
            focus_reserve.min(max_depth.saturating_sub(1))
        };
        Self {
            inner: Arc::new(QueueInner {
                min: Duration::from_millis(min_interval_ms),
                max_depth,
                max_wait: max_wait_ms.map(Duration::from_millis),
                source,
                focus_reserve,
                lanes: Mutex::new(Lanes::default()),
            }),
        }
    }

    /// Jobs waiting (not yet started), both lanes (`queue.depth`).
    #[cfg(test)]
    pub fn depth(&self) -> usize {
        let l = lock(&self.inner.lanes);
        l.focus.len() + l.background.len()
    }

    /// Jobs waiting in one lane (`depthOf`).
    #[cfg(test)]
    pub fn depth_of(&self, p: Priority) -> usize {
        let l = lock(&self.inner.lanes);
        match p {
            Priority::Focus => l.focus.len(),
            Priority::Background => l.background.len(),
        }
    }

    /// `promote(key)`: move a waiting background job with this key to the back of the focus lane.
    pub fn promote(&self, key: &str) -> bool {
        let mut l = lock(&self.inner.lanes);
        let Some(i) = l
            .background
            .iter()
            .position(|j| j.key.as_deref() == Some(key))
        else {
            return false;
        };
        if let Some(job) = l.background.remove(i) {
            l.focus.push_back(job);
        }
        true
    }

    /// Wait for this job's turn. The refusal (queue full / busy) is immediate.
    async fn acquire(&self, priority: Priority, key: Option<String>) -> Result<RunGuard> {
        let inner = &self.inner;
        let rx = {
            let mut l = lock(&inner.lanes);
            let depth = l.focus.len() + l.background.len();
            let limit = if priority == Priority::Background {
                inner.max_depth - inner.focus_reserve
            } else {
                inner.max_depth
            };
            if depth >= limit {
                let why = if priority == Priority::Background && depth < inner.max_depth {
                    format!(
                        "{} queue busy ({depth} waiting; last {} slots kept for on-screen requests); retry shortly",
                        inner.source, inner.focus_reserve
                    )
                } else {
                    format!(
                        "{} queue full ({depth} waiting); retry shortly",
                        inner.source
                    )
                };
                return Err(inner.err(why));
            }
            let (tx, rx) = tokio::sync::oneshot::channel();
            let job = Job {
                key,
                enqueued: tokio::time::Instant::now(),
                tx,
            };
            match priority {
                Priority::Focus => l.focus.push_back(job),
                Priority::Background => l.background.push_back(job),
            }
            rx
        };
        pump(inner);
        rx.await
            .unwrap_or_else(|_| Err(ProxyError::other("queue closed")))
    }

    /// Unbounded scheduling (NSE, Yahoo): FIFO, never refused or dropped.
    pub async fn schedule<T>(&self, job: impl Future<Output = T>) -> T {
        let guard = self.acquire(Priority::Focus, None).await;
        let out = job.await;
        drop(guard);
        out
    }

    /// `schedule(fn)` in the focus lane, with the depth and wait limits.
    #[cfg(test)]
    pub async fn schedule_bounded<T>(&self, job: impl Future<Output = Result<T>>) -> Result<T> {
        self.schedule_with(job, Priority::Focus, None).await
    }

    /// `schedule(fn, { priority, key })`.
    pub async fn schedule_with<T>(
        &self,
        job: impl Future<Output = Result<T>>,
        priority: Priority,
        key: Option<String>,
    ) -> Result<T> {
        let guard = self.acquire(priority, key).await?;
        let out = job.await;
        drop(guard);
        out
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
        // The first job starts at once; the next two wait (depth 2), the fourth is refused.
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
        // Jobs 2 and 3 would start ~100 ms later (> 50 ms of waiting): dropped, as in Node.
        let e = b.unwrap_err();
        assert_eq!(e.message(), "dhan queue wait exceeded 0s; request dropped");
        assert_eq!(e.status(), Some(429));
        assert!(c.is_err());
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

    // ── Ported from server/lib/rateQueue.test.mjs (virtual time) ──

    type Starts = Arc<Mutex<Vec<(String, u128)>>>;

    fn dhan_oc() -> Arc<RateQueue> {
        Arc::new(RateQueue::with_reserve(3000, 8, Some(20_000), "dhan", 2))
    }

    /// Queue a job that records its name and start time (ms since `t0`).
    fn spawn_job(
        q: &Arc<RateQueue>,
        starts: &Starts,
        t0: tokio::time::Instant,
        name: &str,
        p: Priority,
        key: Option<&str>,
    ) -> tokio::task::JoinHandle<Result<String>> {
        let (q, starts, name, key) = (
            q.clone(),
            starts.clone(),
            name.to_string(),
            key.map(String::from),
        );
        tokio::spawn(async move {
            let n = name.clone();
            q.schedule_with(
                async move {
                    lock(&starts).push((n.clone(), t0.elapsed().as_millis()));
                    Ok(n)
                },
                p,
                key,
            )
            .await
        })
    }

    async fn settle() {
        for _ in 0..20 {
            tokio::task::yield_now().await;
        }
    }

    #[tokio::test(start_paused = true)]
    async fn focus_job_runs_within_3s_behind_8_background_jobs() {
        let q = dhan_oc();
        let starts: Starts = Arc::default();
        let t0 = tokio::time::Instant::now();
        let mut bg = Vec::new();
        for i in 0..8 {
            bg.push(spawn_job(
                &q,
                &starts,
                t0,
                &format!("bg{i}"),
                Priority::Background,
                None,
            ));
            settle().await;
        }
        assert_eq!(
            lock(&starts)
                .iter()
                .map(|s| s.0.clone())
                .collect::<Vec<_>>(),
            ["bg0"]
        );
        let focus = spawn_job(&q, &starts, t0, "focus", Priority::Focus, None);
        assert_eq!(focus.await.unwrap().unwrap(), "focus");
        let order: Vec<(String, u128)> = lock(&starts).clone();
        assert_eq!(order[1].0, "focus");
        assert!(order[1].1 <= 3000, "{order:?}");
        let mut refused = 0;
        let mut dropped = 0;
        let mut ok = 0;
        for h in bg {
            match h.await.unwrap() {
                Ok(_) => ok += 1,
                Err(e) if e.message().contains("kept for on-screen requests") => {
                    assert_eq!(e.status(), Some(429));
                    refused += 1;
                }
                Err(e) if e.message().contains("wait exceeded") => dropped += 1,
                Err(e) => panic!("{e}"),
            }
        }
        assert_eq!((refused, dropped, ok), (1, 1, 6));
    }

    #[tokio::test(start_paused = true)]
    async fn last_two_slots_stay_free_for_focus_jobs() {
        let q = dhan_oc();
        let starts: Starts = Arc::default();
        let t0 = tokio::time::Instant::now();
        let mut bg = Vec::new();
        for i in 0..10 {
            bg.push(spawn_job(
                &q,
                &starts,
                t0,
                &format!("bg{i}"),
                Priority::Background,
                None,
            ));
        }
        settle().await;
        // 1 running + 6 waiting; the rest were refused.
        assert_eq!(q.depth_of(Priority::Background), 6);
        let f1 = spawn_job(&q, &starts, t0, "f1", Priority::Focus, None);
        let f2 = spawn_job(&q, &starts, t0, "f2", Priority::Focus, None);
        settle().await;
        assert_eq!(q.depth(), 8);
        let e = q
            .schedule_with(async { Ok(0) }, Priority::Focus, None)
            .await
            .unwrap_err();
        assert_eq!(e.message(), "dhan queue full (8 waiting); retry shortly");
        assert_eq!(f1.await.unwrap().unwrap(), "f1");
        assert_eq!(f2.await.unwrap().unwrap(), "f2");
        let s = lock(&starts).clone();
        assert_eq!((s[1].0.as_str(), s[1].1), ("f1", 3000));
        assert_eq!((s[2].0.as_str(), s[2].1), ("f2", 6000));
        for h in bg {
            let _ = h.await;
        }
    }

    #[tokio::test(start_paused = true)]
    async fn jobs_run_one_at_a_time_at_least_min_apart() {
        let q = Arc::new(RateQueue::new(1000));
        let t0 = tokio::time::Instant::now();
        let starts: Arc<Mutex<Vec<u128>>> = Arc::default();
        let hs: Vec<_> = (1..=3)
            .map(|n| {
                let (q, s) = (q.clone(), starts.clone());
                tokio::spawn(async move {
                    q.schedule(async move {
                        lock(&s).push(t0.elapsed().as_millis());
                        tokio::time::sleep(Duration::from_millis(1500)).await;
                        n
                    })
                    .await
                })
            })
            .collect();
        let mut out = Vec::new();
        for h in hs {
            out.push(h.await.unwrap());
        }
        assert_eq!(out, [1, 2, 3]);
        assert_eq!(*lock(&starts), [0, 1500, 3000]);
    }

    #[tokio::test(start_paused = true)]
    async fn jobs_past_max_wait_are_dropped_without_spending_a_slot() {
        let q = Arc::new(RateQueue::bounded(3000, 8, Some(5000), "queue"));
        let starts: Starts = Arc::default();
        let t0 = tokio::time::Instant::now();
        let hs: Vec<_> = (0..4)
            .map(|i| spawn_job(&q, &starts, t0, &i.to_string(), Priority::Background, None))
            .collect();
        let mut out = Vec::new();
        for h in hs {
            out.push(h.await.unwrap());
        }
        let ran: Vec<String> = lock(&starts).iter().map(|s| s.0.clone()).collect();
        assert_eq!(ran, ["0", "1"]);
        assert!(out[2].is_err());
        assert_eq!(
            out[3].as_ref().unwrap_err().message(),
            "queue queue wait exceeded 5s; request dropped"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn promote_moves_a_background_job_to_the_focus_lane() {
        let q = dhan_oc();
        let starts: Starts = Arc::default();
        let t0 = tokio::time::Instant::now();
        let mut hs = Vec::new();
        for (name, key) in [
            ("bg0", None),
            ("bg1", None),
            ("chain", Some("dhan:oc:NIFTY:2026-12-23")),
            ("bg3", None),
        ] {
            hs.push(spawn_job(&q, &starts, t0, name, Priority::Background, key));
            settle().await;
        }
        assert!(q.promote("dhan:oc:NIFTY:2026-12-23"));
        assert!(!q.promote("missing"));
        for h in hs {
            h.await.unwrap().unwrap();
        }
        let order: Vec<String> = lock(&starts).iter().map(|s| s.0.clone()).collect();
        assert_eq!(order, ["bg0", "chain", "bg1", "bg3"]);
    }

    #[tokio::test]
    async fn a_caller_that_leaves_does_not_spend_its_slot() {
        let q = Arc::new(RateQueue::bounded(50, 8, None, "dhan"));
        let t0 = tokio::time::Instant::now();
        let first = q.schedule_bounded(async { Ok(1) }).await.unwrap();
        let abandoned = tokio::time::timeout(
            Duration::from_millis(5),
            q.schedule_bounded(async { Ok(2) }),
        )
        .await;
        assert!(abandoned.is_err());
        assert_eq!(
            q.schedule_bounded(async { Ok(3) }).await.unwrap() + first,
            4
        );
        assert!(t0.elapsed() < Duration::from_millis(200));
    }

    #[test]
    fn priorities_parse() {
        assert_eq!(
            Priority::parse(Some("Background"), Priority::Focus),
            Priority::Background
        );
        assert_eq!(
            Priority::parse(Some(" focus "), Priority::Background),
            Priority::Focus
        );
        assert_eq!(
            Priority::parse(Some("urgent"), Priority::Focus),
            Priority::Focus
        );
        assert_eq!(
            Priority::parse(None, Priority::Background),
            Priority::Background
        );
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
