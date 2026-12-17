//! The `/ws` live market-data relay (ports SECTION 4 of proxy-server.mjs: the Dhan live feed
//! client, `SubscriptionRegistry`, `latestTicks`, `feedStatus`, `broadcast`, the browser message
//! protocol and the Zerodha index relay).
//!
//! Node runs all of this on one event loop; here every event (a browser message, an upstream
//! frame, a timer) takes the one `FeedState` lock and runs to completion, in arrival order, so the
//! state transitions and the order of the messages each browser sees are the same as Node's.
//! Nothing inside the lock awaits: sockets are fed through unbounded queues whose queued bytes
//! stand in for `ws.bufferedAmount` (the 4 MB per-client cut-off).
//!
//! - One upstream Dhan connection, owned by the most recent browser socket that configured keys
//!   (`feedCredsBySocket`); when it leaves, the next most recent, then the `.env` keys, then none.
//! - 805 (too many connections) backs off 2 minutes; 806–810 halt until different keys arrive.
//! - Merged Dhan ticks that carry a price are also published on an in-process broadcast channel
//!   (Node's `tickBus`) for the future risk-engine port. Zerodha ticks never are.

pub mod dhan_frame;
pub mod kite;
pub mod registry;
pub mod ws_client;

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use axum::extract::ws::{Message, WebSocket};
use futures_util::{SinkExt, StreamExt};
use indexmap::IndexMap;
use serde_json::{json, Map, Value};
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use tokio::sync::{broadcast, Notify};
use tokio::task::AbortHandle;

use crate::dhan::{resolve_dhan_creds, Creds, INDEX_SECURITY_IDS};
use crate::error::{ProxyError, Result};
use crate::js::{self, truthy};
use crate::state::AppState;
use crate::time::now_ms;
use dhan_frame::{disconnect_message, parse_dhan_frame, Packet};
use kite::{KiteCmd, KiteCreds, KiteFeedEvent, KiteRef, KiteRelay, RelayEffect};
use registry::{validate_subscribe, Instrument, SubscriptionRegistry};

/// A browser socket with more than this queued (a frozen tab, a sleeping laptop) gets no more ticks.
pub const MAX_CLIENT_BUFFER_BYTES: usize = 4 * 1024 * 1024;
/// Messages per socket per window beyond which the rest are ignored (floods).
const FLOOD_LIMIT: u32 = 30;
const FLOOD_WINDOW: Duration = Duration::from_secs(10);
/// Upstream instrument budget (Dhan allows 5000 per connection).
const SUBSCRIPTION_LIMIT: usize = 4000;
/// The Kite instrument dump is regenerated once a day.
const KITE_DUMP_TTL: Duration = Duration::from_secs(24 * 60 * 60);

pub type ClientId = u64;

/// The INDICES rows of one exchange's Kite dump and when they were fetched.
type KiteDump = (Instant, Arc<Vec<kite::IndexRow>>);

/// A merged Dhan tick, as browsers receive it.
pub type Tick = Arc<Map<String, Value>>;

/// One browser socket as the hub sees it.
pub struct Client {
    tx: UnboundedSender<Arc<str>>,
    /// Bytes queued and not yet written to the socket (`ws.bufferedAmount`).
    buffered: Arc<AtomicUsize>,
    /// `ws.terminate()`.
    kill: Arc<Notify>,
}

impl Client {
    fn send(&self, text: &Arc<str>) {
        self.buffered.fetch_add(text.len(), Ordering::SeqCst);
        let _ = self.tx.send(text.clone());
    }
}

#[derive(PartialEq)]
enum Ready {
    Connecting,
    Open,
    Closed,
}

/// The current upstream socket (`dhanWS`): events from older generations are ignored, like the
/// listeners `closeUpstream` removes.
struct Upstream {
    gen: u64,
    tx: UnboundedSender<String>,
    ready: Ready,
}

struct DhanFeed {
    conn: Option<Upstream>,
    /// `dhanWSTimer`: (generation, task).
    timer: Option<(u64, AbortHandle)>,
    delay_ms: u64,
    connected: bool,
    creds: Option<Creds>,
    halted: bool,
    last_code: Option<i64>,
}

enum DhanEvent {
    Open,
    Message(Vec<u8>),
    Error(String),
    Close(u16),
}

pub struct FeedState {
    clients: IndexMap<ClientId, Client>,
    /// `latestTicks`: "segment:id" → merged tick.
    latest: IndexMap<String, Map<String, Value>>,
    /// `kiteTicks`: re-keyed Zerodha index ticks (kept apart from `latest`).
    kite_ticks: IndexMap<String, Map<String, Value>>,
    subs: SubscriptionRegistry<ClientId>,
    /// `feedCredsBySocket`, most recent last.
    feed_creds: IndexMap<ClientId, Creds>,
    /// `kiteCredsBySocket`, most recent last.
    kite_creds: IndexMap<ClientId, KiteCreds>,
    relay: KiteRelay,
    /// The running Kite feed (dropping it closes the feed).
    kite_feed: Option<UnboundedSender<KiteCmd>>,
    dhan: DhanFeed,
    next_gen: u64,
}

pub struct Feed {
    state: Mutex<FeedState>,
    ticks: broadcast::Sender<Tick>,
    next_client: AtomicU64,
    dhan_feed_url: String,
    kite_ws_url: String,
    kite_api_base: String,
    kite_http: reqwest::Client,
    /// Proxy settings and TLS roots for the outbound feed sockets (read from the env at start).
    net: ws_client::Net,
    kite_dumps: tokio::sync::Mutex<HashMap<String, KiteDump>>,
}

/// Resolves once the server shuts down (the watch guard is dropped inside, so the future is `Send`).
pub(crate) async fn until_shutdown(rx: &mut tokio::sync::watch::Receiver<bool>) {
    let _ = rx.wait_for(|v| *v).await;
}

fn same_creds(a: Option<&Creds>, b: Option<&Creds>) -> bool {
    matches!((a, b), (Some(a), Some(b)) if a.client_id == b.client_id && a.access_token == b.access_token)
}

fn is_loopback_url(u: &str) -> bool {
    u.starts_with("http://127.0.0.1") || u.starts_with("http://localhost")
}

impl Feed {
    pub fn new(u: &crate::Upstreams) -> anyhow::Result<Self> {
        let pinned: Vec<Instrument> = INDEX_SECURITY_IDS
            .iter()
            .map(|(_, id)| Instrument::new("IDX_I", &id.to_string()))
            .collect();
        // brokerFetch: no redirects (`redirect: "error"`), 10 s for a read.
        let mut b = reqwest::Client::builder()
            .http1_only()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(10));
        if is_loopback_url(&u.kite_api_base) {
            b = b.no_proxy();
        }
        Ok(Self {
            state: Mutex::new(FeedState {
                clients: IndexMap::new(),
                latest: IndexMap::new(),
                kite_ticks: IndexMap::new(),
                subs: SubscriptionRegistry::new(SUBSCRIPTION_LIMIT, &pinned),
                feed_creds: IndexMap::new(),
                kite_creds: IndexMap::new(),
                relay: KiteRelay::default(),
                kite_feed: None,
                dhan: DhanFeed {
                    conn: None,
                    timer: None,
                    delay_ms: 1000,
                    connected: false,
                    creds: None,
                    halted: false,
                    last_code: None,
                },
                next_gen: 0,
            }),
            ticks: broadcast::channel(4096).0,
            next_client: AtomicU64::new(1),
            dhan_feed_url: u.dhan_feed_url.trim_end_matches('/').to_string(),
            kite_ws_url: u.kite_ws_url.trim_end_matches('/').to_string(),
            kite_api_base: u.kite_api_base.trim_end_matches('/').to_string(),
            kite_http: b.build()?,
            net: ws_client::Net::from_env(),
            kite_dumps: tokio::sync::Mutex::new(HashMap::new()),
        })
    }

    fn lock(&self) -> MutexGuard<'_, FeedState> {
        self.state.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// The in-process channel of merged Dhan ticks that carry a price (Node's `tickBus`).
    pub fn tick_sender(&self) -> broadcast::Sender<Tick> {
        self.ticks.clone()
    }

    /// Whether the upstream Dhan feed is connected (`dhanWSConnected`).
    pub fn dhan_connected(&self) -> bool {
        self.lock().dhan.connected
    }

    /// `guardPrices(key)`: the order guard's `(ltp, staleLtp)` from the latest merged tick.
    pub fn guard_prices(&self, key: &str, now: i64) -> (Option<f64>, Option<f64>) {
        let s = self.lock();
        let t = s.latest.get(key);
        crate::trading::guard::guard_prices(
            t.and_then(|m| m.get("ltp")),
            t.and_then(|m| m.get("timestamp")),
            s.dhan.connected,
            now,
        )
    }

    /// The `websocket` object of `/health`.
    pub fn health(&self) -> Value {
        let s = self.lock();
        json!({
            "dhanConnected": s.dhan.connected,
            "zerodhaIndexFeed": s.relay.status().to_json(),
            "browserClients": s.clients.len(),
            "instrumentsSubscribed": s.subs.len(),
            "cachedTicks": s.latest.len(),
            "lastDisconnectCode": s.dhan.last_code,
        })
    }
}

impl FeedState {
    /// `feedStatus()`.
    fn feed_status(&self) -> Value {
        let kite = self.relay.status();
        let code = self.dhan.last_code;
        let message = code.filter(|c| *c != 0).map(|c| {
            disconnect_message(c)
                .map(str::to_string)
                .unwrap_or_else(|| format!("Dhan disconnect code {c}"))
        });
        json!({
            "type": "status",
            "connected": self.dhan.connected,
            "dhanConnected": self.dhan.connected,
            "zerodhaConnected": kite.connected,
            "zerodhaMessage": kite.reason,
            "disconnectCode": code,
            "message": message,
            "instrumentCount": self.subs.len(),
        })
    }

    /// `broadcast(data)`: a client with more than 4 MB queued is terminated instead.
    fn broadcast(&mut self, v: &Value) {
        let text: Arc<str> = js::to_json(v).into();
        let mut dead = Vec::new();
        for (id, c) in &self.clients {
            if c.buffered.load(Ordering::SeqCst) > MAX_CLIENT_BUFFER_BYTES {
                c.kill.notify_one();
                dead.push(*id);
                continue;
            }
            c.send(&text);
        }
        for id in dead {
            self.clients.shift_remove(&id);
        }
    }

    fn broadcast_status(&mut self) {
        let s = self.feed_status();
        self.broadcast(&s);
    }

    fn send_to(&self, id: ClientId, v: &Value) {
        if let Some(c) = self.clients.get(&id) {
            c.send(&js::to_json(v).into());
        }
    }

    fn upstream_open(&self) -> Option<&Upstream> {
        self.dhan.conn.as_ref().filter(|c| c.ready == Ready::Open)
    }

    fn send_request(&self, code: u8, list: &[Instrument]) {
        let Some(conn) = self.upstream_open() else {
            return;
        };
        for chunk in list.chunks(100) {
            let msg = json!({
                "RequestCode": code,
                "InstrumentCount": chunk.len(),
                "InstrumentList": chunk.iter().map(Instrument::to_json).collect::<Vec<_>>(),
            });
            let _ = conn.tx.send(js::to_json(&msg));
        }
    }

    /// `sendSubscriptions(list)`: RequestCode 21 in chunks of 100.
    fn send_subscriptions(&self, list: &[Instrument]) {
        self.send_request(21, list);
    }

    /// `releaseInstruments(list)`: forget their last ticks; RequestCode 22 in chunks of 100.
    fn release_instruments(&mut self, list: &[Instrument]) {
        if list.is_empty() {
            return;
        }
        for i in list {
            self.latest.shift_remove(&i.key());
        }
        self.send_request(22, list);
    }

    fn cancel_timer(&mut self) {
        if let Some((_, t)) = self.dhan.timer.take() {
            t.abort();
        }
    }

    /// `closeUpstream(dhanWS); dhanWS = null`.
    fn drop_upstream(&mut self) {
        self.dhan.conn = None;
    }

    /// `connectDhanWebSocket(creds)`.
    fn connect_dhan(&mut self, st: &Arc<AppState>, creds: Creds) {
        let same = same_creds(self.dhan.creds.as_ref(), Some(&creds));
        if same
            && self
                .dhan
                .conn
                .as_ref()
                .is_some_and(|c| c.ready != Ready::Closed)
        {
            return;
        }
        if same && self.dhan.halted {
            return; // wait for different credentials
        }
        if !same {
            self.dhan.halted = false;
            self.dhan.last_code = None;
            self.dhan.delay_ms = 1000;
        }
        self.dhan.creds = Some(creds.clone());
        self.reselect_kite(st); // Dhan takes over the index feed
        self.drop_upstream();
        self.cancel_timer();

        eprintln!("[proxy-rs] Connecting to the Dhan live feed…");
        self.next_gen += 1;
        let gen = self.next_gen;
        let url = format!(
            "{}?version=2&token={}&clientId={}&authType=2",
            st.feed.dhan_feed_url,
            js::encode_uri_component(&creds.access_token),
            js::encode_uri_component(&creds.client_id)
        );
        let (tx, rx) = unbounded_channel();
        self.dhan.conn = Some(Upstream {
            gen,
            tx,
            ready: Ready::Connecting,
        });
        tokio::spawn(run_dhan_upstream(st.clone(), gen, url, rx));
    }

    /// `disconnectDhanWebSocket()`: close the upstream and forget its credentials.
    fn disconnect_dhan(&mut self, st: &Arc<AppState>) {
        self.cancel_timer();
        self.drop_upstream();
        let was_active = self.dhan.creds.is_some();
        self.dhan.creds = None;
        self.dhan.connected = false;
        self.dhan.halted = false;
        self.dhan.last_code = None;
        self.dhan.delay_ms = 1000;
        if was_active {
            eprintln!("[proxy-rs] Dhan live feed stopped (no credentials)");
            self.broadcast_status();
        }
        self.reselect_kite(st); // Zerodha keys, if any, take over the index feed
    }

    /// `handleDisconnectCode(code)`.
    fn handle_disconnect_code(&mut self, st: &Arc<AppState>, code: i64) {
        self.dhan.last_code = Some(code);
        eprintln!(
            "[proxy-rs] Dhan feed disconnect code {code}: {}",
            disconnect_message(code).unwrap_or("unknown")
        );
        st.health.mark_failure(
            "dhan",
            &ProxyError::other(format!("Feed disconnect {code}")),
            "dhan",
        );
        if code == 805 {
            self.dhan.delay_ms = 120_000; // too many connections: back off hard
        } else if (806..=810).contains(&code) {
            self.dhan.halted = true; // needs new credentials or an account change
        }
        self.broadcast_status();
    }

    /// `scheduleDhanReconnect()`.
    fn schedule_reconnect(&mut self, st: &Arc<AppState>) {
        self.cancel_timer();
        if self.dhan.halted || self.dhan.creds.is_none() {
            return;
        }
        let d = self.dhan.delay_ms;
        self.dhan.delay_ms = d.max((d * 2).min(30_000));
        let delay = self.dhan.delay_ms;
        self.next_gen += 1;
        let gen = self.next_gen;
        let st2 = st.clone();
        let task = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(delay)).await;
            st2.dhan_timer(gen);
        });
        self.dhan.timer = Some((gen, task.abort_handle()));
    }

    /// `envDhanCreds()`.
    fn env_creds(st: &AppState) -> Option<Creds> {
        resolve_dhan_creds("", "", &st.dhan_env).ok().flatten()
    }

    /// `reselectFeedCreds()`: the most recent configuring socket, else `.env`, else stop.
    fn reselect_feed_creds(&mut self, st: &Arc<AppState>) {
        let next = self
            .feed_creds
            .values()
            .last()
            .cloned()
            .or_else(|| Self::env_creds(st));
        let Some(next) = next else {
            return self.disconnect_dhan(st);
        };
        if same_creds(Some(&next), self.dhan.creds.as_ref()) {
            return;
        }
        self.connect_dhan(st, next);
    }

    /// `releaseFeedCreds(ws)`.
    fn release_feed_creds(&mut self, st: &Arc<AppState>, id: ClientId) {
        let Some(c) = self.feed_creds.shift_remove(&id) else {
            return;
        };
        if same_creds(Some(&c), self.dhan.creds.as_ref()) {
            self.reselect_feed_creds(st);
        }
    }

    /// `releaseKiteCreds(ws)`.
    fn release_kite_creds(&mut self, st: &Arc<AppState>, id: ClientId) {
        if self.kite_creds.shift_remove(&id).is_some() {
            self.reselect_kite(st);
        }
    }

    /// `reselectKiteRelay()`: the Zerodha index feed runs only while Dhan is not feeding.
    fn reselect_kite(&mut self, st: &Arc<AppState>) {
        let next = if self.dhan.creds.is_some() {
            None
        } else {
            self.kite_creds.values().last().cloned()
        };
        if let Some(next) = next {
            let fx = self.relay.start(&next);
            self.run_relay(st, fx);
        } else if self.relay.status().active {
            let fx = self.relay.stop();
            self.run_relay(st, fx);
            self.kite_ticks.clear();
        }
    }

    fn run_relay(&mut self, st: &Arc<AppState>, fx: Vec<RelayEffect>) {
        for e in fx {
            match e {
                RelayEffect::Status => self.broadcast_status(),
                RelayEffect::CloseFeed => self.kite_feed = None,
                RelayEffect::Lookup { gen, creds } => {
                    let st2 = st.clone();
                    tokio::spawn(async move {
                        let refs = st2.kite_index_refs(&creds).await;
                        st2.kite_lookup_done(gen, refs);
                    });
                }
                RelayEffect::OpenFeed { gen, creds, refs } => {
                    let (tx, rx) = unbounded_channel();
                    let _ = tx.send(KiteCmd::Subscribe(
                        refs.iter()
                            .map(|r| (r.token.clone(), r.exchange.clone()))
                            .collect(),
                    ));
                    let url = kite::kite_ws_url(&st.feed.kite_ws_url, &creds);
                    let st2 = st.clone();
                    let shutdown = st.shutdown.clone();
                    let net = st.feed.net.clone();
                    tokio::spawn(kite::run_kite_feed(url, net, rx, shutdown, move |ev| {
                        st2.kite_feed_event(gen, ev)
                    }));
                    self.kite_feed = Some(tx);
                    let names: Vec<&str> = refs.iter().map(|r| r.symbol.as_str()).collect();
                    eprintln!("[proxy-rs] Zerodha index feed: {}", names.join(", "));
                }
            }
        }
    }

    /// One browser message (the `localWSS` `message` handler after the flood and JSON checks).
    fn browser_message(&mut self, st: &Arc<AppState>, id: ClientId, msg: &Value) -> Result<()> {
        let ty = msg.get("type").and_then(Value::as_str);
        let zerodha = msg.get("broker").and_then(Value::as_str) == Some("zerodha");
        match ty {
            Some("configure") if zerodha => {
                let api_key = js::str_nullish(msg.get("apiKey"));
                let access_token = js::str_nullish(msg.get("accessToken"));
                if !kite::alnum(&api_key, 64) || !kite::alnum(&access_token, 128) {
                    return Err(ProxyError::Input(
                        "configure zerodha needs apiKey and accessToken".into(),
                    ));
                }
                // Re-insert so this socket becomes the most recent owner.
                self.kite_creds.shift_remove(&id);
                self.kite_creds.insert(
                    id,
                    KiteCreds {
                        api_key,
                        access_token,
                    },
                );
                self.reselect_kite(st);
            }
            Some("unconfigure") if zerodha => self.release_kite_creds(st, id),
            Some("configure") => {
                if !truthy(msg.get("clientId")) || !truthy(msg.get("accessToken")) {
                    return Err(ProxyError::Input(
                        "configure needs clientId and accessToken".into(),
                    ));
                }
                let creds = resolve_dhan_creds(
                    &js::to_string(msg.get("clientId")),
                    &js::to_string(msg.get("accessToken")),
                    &st.dhan_env,
                )?;
                if let Some(creds) = creds {
                    self.feed_creds.shift_remove(&id);
                    self.feed_creds.insert(id, creds.clone());
                    self.connect_dhan(st, creds);
                }
            }
            // Sent by the browser when the user removes their keys.
            Some("unconfigure") => self.release_feed_creds(st, id),
            Some("subscribe") => {
                let list = validate_subscribe(msg.get("instruments"))?;
                let change = self.subs.subscribe(id, &list)?;
                self.release_instruments(&change.released);
                self.send_subscriptions(&change.added);
            }
            Some("unsubscribe") => {
                let list = validate_subscribe(msg.get("instruments"))?;
                let released = self.subs.unsubscribe(id, &list);
                self.release_instruments(&released);
            }
            _ => {}
        }
        Ok(())
    }

    /// A frame from the Dhan feed: disconnect codes, else merge each packet into `latestTicks`,
    /// publish priced ticks in-process, and fan out to browsers.
    fn dhan_frame(&mut self, st: &Arc<AppState>, bytes: &[u8]) {
        for p in parse_dhan_frame(bytes) {
            let p = match p {
                Packet::Disconnect { code } => {
                    self.handle_disconnect_code(st, code);
                    continue;
                }
                Packet::Tick(p) => p,
            };
            let key = p
                .get("key")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let has_price = p.contains_key("ltp");
            let mut merged = self.latest.get(&key).cloned().unwrap_or_default();
            for (k, v) in p {
                merged.insert(k, v);
            }
            merged.insert("timestamp".into(), now_ms().into());
            if truthy(merged.get("prevClose")) && truthy(merged.get("ltp")) {
                let ltp = js::number_of(merged.get("ltp"));
                let pc = js::number_of(merged.get("prevClose"));
                merged.insert(
                    "change".into(),
                    js::num(js::round((ltp - pc) * 100.0) / 100.0),
                );
                merged.insert(
                    "changePercent".into(),
                    js::num(js::round((ltp - pc) / pc * 10_000.0) / 100.0),
                );
            }
            self.latest.insert(key, merged.clone());
            // In-process consumers first (Node: tickBus before the browser fan-out). Only packets
            // that carry a price are ticks: an OI or prevClose packet is not a new price.
            let out = Value::Object(merged);
            if has_price {
                if let Value::Object(m) = &out {
                    let _ = st.feed.ticks.send(Arc::new(m.clone()));
                }
            }
            self.broadcast(&out);
        }
    }
}

impl AppState {
    /// Start-up: connect the live feed with the `.env` keys, if any (Node's `startServer`).
    pub fn start_feed(self: &Arc<Self>) {
        match resolve_dhan_creds("", "", &self.dhan_env) {
            Ok(Some(c)) => self.feed.lock().connect_dhan(self, c),
            Ok(None) => {}
            Err(e) => eprintln!("[proxy-rs] {}", e.message()),
        }
    }

    fn dhan_event(self: &Arc<Self>, gen: u64, ev: DhanEvent) {
        let mut s = self.feed.lock();
        if s.dhan.conn.as_ref().map(|c| c.gen) != Some(gen) {
            return; // a replaced socket: its listeners are gone
        }
        match ev {
            DhanEvent::Open => {
                if let Some(c) = s.dhan.conn.as_mut() {
                    c.ready = Ready::Open;
                }
                s.dhan.connected = true;
                s.dhan.delay_ms = 1000;
                self.health.mark_success("dhan");
                eprintln!("[proxy-rs] Dhan live feed connected");
                let all = s.subs.values();
                s.send_subscriptions(&all);
                s.broadcast_status();
            }
            DhanEvent::Message(b) => s.dhan_frame(self, &b),
            DhanEvent::Error(msg) => {
                s.dhan.connected = false;
                self.health
                    .mark_failure("dhan", &ProxyError::other(msg.clone()), "dhan");
                if msg.contains("429") {
                    s.dhan.delay_ms = 120_000;
                }
            }
            DhanEvent::Close(code) => {
                if let Some(c) = s.dhan.conn.as_mut() {
                    c.ready = Ready::Closed;
                }
                s.dhan.connected = false;
                eprintln!("[proxy-rs] Dhan live feed closed ({code})");
                s.broadcast_status();
                s.schedule_reconnect(self);
            }
        }
    }

    fn dhan_timer(self: &Arc<Self>, gen: u64) {
        if *self.shutdown.borrow() {
            return;
        }
        let mut s = self.feed.lock();
        if s.dhan.timer.as_ref().map(|t| t.0) != Some(gen) {
            return;
        }
        s.dhan.timer = None;
        if let Some(c) = s.dhan.creds.clone() {
            s.connect_dhan(self, c);
        }
    }

    fn kite_lookup_done(
        self: &Arc<Self>,
        gen: u64,
        refs: std::result::Result<Vec<KiteRef>, String>,
    ) {
        let mut s = self.feed.lock();
        let fx = s.relay.lookup_done(gen, refs);
        s.run_relay(self, fx);
    }

    fn kite_feed_event(self: &Arc<Self>, gen: u64, ev: KiteFeedEvent) {
        let mut s = self.feed.lock();
        match ev {
            KiteFeedEvent::Status { connected, reason } => {
                let fx = s.relay.feed_status(gen, connected, reason);
                s.run_relay(self, fx);
            }
            KiteFeedEvent::Tick(q) => {
                if let Some(t) = s.relay.feed_tick(gen, &q, now_ms()) {
                    let key = t
                        .get("key")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                    s.kite_ticks.insert(key, t.clone());
                    s.broadcast(&Value::Object(t));
                }
            }
        }
    }

    /// `resolveKiteIndexRefs(creds, INDEX_SECURITY_IDS)`: one exchange failing (e.g. no BSE access)
    /// does not drop the others.
    async fn kite_index_refs(
        &self,
        creds: &KiteCreds,
    ) -> std::result::Result<Vec<KiteRef>, String> {
        let mut dumps = HashMap::new();
        for ex in kite::wanted_exchanges(&INDEX_SECURITY_IDS) {
            let rows = self.kite_index_rows(creds, ex).await.unwrap_or_default();
            dumps.insert(ex.to_string(), rows);
        }
        Ok(kite::refs_from_dumps(&INDEX_SECURITY_IDS, &dumps))
    }

    /// `getInstrumentMaster(creds, exchange)` (INDICES rows only), cached for a day and shared
    /// across users like Node's; concurrent lookups wait for one download.
    async fn kite_index_rows(
        &self,
        creds: &KiteCreds,
        exchange: &str,
    ) -> Option<Vec<kite::IndexRow>> {
        let f = &self.feed;
        let mut cache = f.kite_dumps.lock().await;
        if let Some((at, rows)) = cache.get(exchange) {
            if at.elapsed() < KITE_DUMP_TTL {
                return Some(rows.as_ref().clone());
            }
        }
        let res = f
            .kite_http
            .get(format!("{}/instruments/{exchange}", f.kite_api_base))
            .header(
                "Authorization",
                format!("token {}:{}", creds.api_key, creds.access_token),
            )
            .header("X-Kite-Version", "3")
            .send()
            .await
            .ok()?;
        if !res.status().is_success() {
            return None;
        }
        let text = res.text().await.ok()?;
        let rows = kite::index_rows(&kite::parse_kite_csv(&text));
        cache.insert(
            exchange.to_string(),
            (Instant::now(), Arc::new(rows.clone())),
        );
        Some(rows)
    }
}

/// One upstream Dhan feed socket. Events go to the hub tagged with `gen`; dropping the hub's
/// sender (`closeUpstream`) ends the task and closes the socket.
async fn run_dhan_upstream(
    st: Arc<AppState>,
    gen: u64,
    url: String,
    mut out: UnboundedReceiver<String>,
) {
    use tokio_tungstenite::tungstenite::Message as Wm;
    let mut shutdown = st.shutdown.clone();
    let conn = ws_client::connect(&url, &st.feed.net);
    tokio::pin!(conn);
    let res = loop {
        tokio::select! {
            r = &mut conn => break r,
            m = out.recv() => if m.is_none() { return },
            _ = until_shutdown(&mut shutdown) => return,
        }
    };
    let mut ws = match res {
        Ok(ws) => ws,
        Err(e) => {
            // ws emits 'error' then 'close' (1006) for a failed handshake.
            st.dhan_event(gen, DhanEvent::Error(e.message()));
            st.dhan_event(gen, DhanEvent::Close(1006));
            return;
        }
    };
    st.dhan_event(gen, DhanEvent::Open);
    loop {
        tokio::select! {
            m = out.recv() => match m {
                Some(text) => {
                    if ws.send(Wm::Text(text.into())).await.is_err() {
                        st.dhan_event(gen, DhanEvent::Close(1006));
                        return;
                    }
                }
                None => return, // terminate(): replaced or stopped
            },
            _ = until_shutdown(&mut shutdown) => {
                let _ = ws.close(None).await;
                return;
            }
            m = ws.next() => match m {
                Some(Ok(Wm::Binary(b))) => st.dhan_event(gen, DhanEvent::Message(b.to_vec())),
                // ws hands text frames to the same handler as bytes.
                Some(Ok(Wm::Text(t))) => st.dhan_event(gen, DhanEvent::Message(t.as_bytes().to_vec())),
                Some(Ok(Wm::Close(frame))) => {
                    let code = frame.map_or(1005, |f| u16::from(f.code));
                    st.dhan_event(gen, DhanEvent::Close(code));
                    return;
                }
                Some(Ok(_)) => {}
                Some(Err(_)) | None => {
                    st.dhan_event(gen, DhanEvent::Close(1006));
                    return;
                }
            },
        }
    }
}

/// A browser socket on `/ws` (the `localWSS` `connection` handler): status, replay of the latest
/// ticks, then the message protocol until it closes, is terminated (backpressure) or the server
/// shuts down.
pub async fn browser_socket(st: Arc<AppState>, socket: WebSocket) {
    let (mut sink, mut stream) = socket.split();
    let (tx, mut rx) = unbounded_channel::<Arc<str>>();
    let buffered = Arc::new(AtomicUsize::new(0));
    let kill = Arc::new(Notify::new());
    let queued = buffered.clone();
    let writer = tokio::spawn(async move {
        while let Some(m) = rx.recv().await {
            let n = m.len();
            let r = sink.send(Message::Text(m.as_ref().into())).await;
            queued.fetch_sub(n, Ordering::SeqCst);
            if r.is_err() {
                return;
            }
        }
        let _ = sink.send(Message::Close(None)).await;
    });

    let id = st.feed.next_client.fetch_add(1, Ordering::Relaxed);
    {
        let mut s = st.feed.lock();
        let client = Client {
            tx,
            buffered,
            kill: kill.clone(),
        };
        client.send(&js::to_json(&s.feed_status()).into());
        for t in s.latest.values().chain(s.kite_ticks.values()) {
            client.send(&js::to_json(&Value::Object(t.clone())).into());
        }
        s.clients.insert(id, client);
    }

    let mut count = 0u32;
    let mut window =
        tokio::time::interval_at(tokio::time::Instant::now() + FLOOD_WINDOW, FLOOD_WINDOW);
    let mut shutdown = st.shutdown.clone();
    let killed = loop {
        let raw = tokio::select! {
            _ = until_shutdown(&mut shutdown) => break false,
            _ = kill.notified() => break true,
            _ = window.tick() => { count = 0; continue; }
            m = stream.next() => match m {
                Some(Ok(Message::Text(t))) => t.as_str().to_string(),
                Some(Ok(Message::Binary(b))) => String::from_utf8_lossy(&b).into_owned(),
                Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break false,
                Some(Ok(_)) => continue,
            },
        };
        count += 1;
        if count > FLOOD_LIMIT {
            continue; // ignore floods
        }
        let Ok(msg) = serde_json::from_str::<Value>(&raw) else {
            continue;
        };
        if !matches!(msg, Value::Object(_) | Value::Array(_)) {
            continue;
        }
        let mut s = st.feed.lock();
        if !s.clients.contains_key(&id) {
            break true; // terminated by a broadcast while this message was read
        }
        if let Err(e) = s.browser_message(&st, id, &msg) {
            s.send_to(
                id,
                &json!({ "type": "error", "message": js::truncate(e.message(), 120) }),
            );
        }
    };

    // cleanup(): the closing socket has already left `clients` when its keys and instruments go.
    {
        let mut s = st.feed.lock();
        s.clients.shift_remove(&id);
        // Forget this socket's Zerodha keys before the Dhan feed changes hands, so the relay is
        // reselected once against the final state (no start-then-stop of a lookup).
        let had_kite = s.kite_creds.shift_remove(&id).is_some();
        s.release_feed_creds(&st, id);
        if had_kite {
            s.reselect_kite(&st);
        }
        let released = s.subs.release(id);
        s.release_instruments(&released);
    }
    if killed {
        writer.abort(); // terminate(): no close handshake
    } else {
        let _ = tokio::time::timeout(Duration::from_secs(2), writer).await;
    }
}
