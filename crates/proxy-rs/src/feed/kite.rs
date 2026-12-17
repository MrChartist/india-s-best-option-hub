//! The Zerodha (Kite) index relay for `/ws` (ports `server/lib/kiteIndexRelay.mjs`,
//! `parseKiteFrame` / `createFeed` of `server/brokers/zerodhaFeed.mjs`, and `parseKiteCsv` plus the
//! INDICES lookup of `server/brokers/zerodhaInstruments.mjs`).
//!
//! When a browser has saved Zerodha keys and no Dhan feed credentials are active, the index spots
//! stream from the Kite WebSocket and every tick is re-keyed to the Dhan index key ("IDX_I:13"), so
//! the frontend works unchanged. These ticks go to browsers only: they are kept in their own map
//! and never reach the Dhan tick channel (the future risk engine acts on Dhan data alone).

use std::collections::HashMap;
use std::time::Duration;

use indexmap::IndexMap;
use serde_json::{json, Map, Value};
use tokio::sync::mpsc::UnboundedReceiver;

use crate::feed::ws_client::{self, ConnectError};
use crate::js::{self, num};

/// `KITE_INDEX_TICKERS`: app index symbol → "EXCHANGE:tradingsymbol" in the Kite dumps
/// (`SPOT_TICKER` plus INDIA VIX), in Node's order.
pub const KITE_INDEX_TICKERS: [(&str, &str); 7] = [
    ("NIFTY", "NSE:NIFTY 50"),
    ("BANKNIFTY", "NSE:NIFTY BANK"),
    ("FINNIFTY", "NSE:NIFTY FIN SERVICE"),
    ("MIDCPNIFTY", "NSE:NIFTY MID SELECT"),
    ("SENSEX", "BSE:SENSEX"),
    ("BANKEX", "BSE:BANKEX"),
    ("INDIAVIX", "NSE:INDIA VIX"),
];

/// A Zerodha API key / access token pair. `Debug` never prints them.
#[derive(Clone, PartialEq, Eq)]
pub struct KiteCreds {
    pub api_key: String,
    pub access_token: String,
}

impl std::fmt::Debug for KiteCreds {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("KiteCreds(<redacted>)")
    }
}

/// `/^[A-Za-z0-9]{1,n}$/`.
pub fn alnum(s: &str, max: usize) -> bool {
    (1..=max).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric())
}

// ── Kite binary frames ────────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq)]
pub struct Depth {
    pub qty: i64,
    pub price: f64,
    pub orders: i64,
}

/// One decoded Kite packet (`{ token, kind, ltp, ... }`).
#[derive(Debug, Clone, PartialEq, Default)]
pub struct KitePacket {
    pub token: String,
    /// "ltp" | "quote" | "full" | "index"
    pub kind: &'static str,
    pub ltp: f64,
    pub open: Option<f64>,
    pub high: Option<f64>,
    pub low: Option<f64>,
    pub close: Option<f64>,
    pub volume: Option<i64>,
    pub oi: Option<i64>,
    pub bids: Option<Vec<Depth>>,
    pub asks: Option<Vec<Depth>>,
}

impl KitePacket {
    /// The object Node's `parseKiteFrame` returns (for fixture comparison).
    #[cfg(test)]
    pub fn to_json(&self) -> Value {
        let mut m = Map::new();
        m.insert("token".into(), self.token.clone().into());
        m.insert("kind".into(), self.kind.into());
        m.insert("ltp".into(), num(self.ltp));
        let mut put = |k: &str, v: Option<Value>| {
            if let Some(v) = v {
                m.insert(k.into(), v);
            }
        };
        let depth = |d: &Option<Vec<Depth>>| {
            d.as_ref().map(|d| {
                Value::Array(
                    d.iter()
                        .map(|x| json!({ "qty": x.qty, "price": num(x.price), "orders": x.orders }))
                        .collect(),
                )
            })
        };
        if self.kind == "index" {
            put("high", self.high.map(num));
            put("low", self.low.map(num));
            put("open", self.open.map(num));
            put("close", self.close.map(num));
        } else {
            put("volume", self.volume.map(Value::from));
            put("open", self.open.map(num));
            put("high", self.high.map(num));
            put("low", self.low.map(num));
            put("close", self.close.map(num));
            put("oi", self.oi.map(Value::from));
            put("bids", depth(&self.bids));
            put("asks", depth(&self.asks));
        }
        Value::Object(m)
    }
}

/// `parseKiteFrame(input, divisorOf)`: big-endian; int16 packet count, then int16 length + bytes
/// per packet. Prices are int32 paise (`divisor_of(token)` is 100, or 1e7 for currency).
/// Frames shorter than 4 bytes are heartbeats. A packet too short to hold its token ends the frame
/// (Node would throw a RangeError there).
pub fn parse_kite_frame(buf: &[u8], divisor_of: impl Fn(&str) -> f64) -> Vec<KitePacket> {
    let mut out = Vec::new();
    if buf.len() < 4 {
        return out;
    }
    let i16_at = |o: usize| i64::from(i16::from_be_bytes([buf[o], buf[o + 1]]));
    let i32_at = |o: usize| {
        i64::from(i32::from_be_bytes(
            buf[o..o + 4].try_into().unwrap_or([0; 4]),
        ))
    };
    let count = i16_at(0);
    let mut off = 2usize;
    let mut p = 0i64;
    while p < count && off + 2 <= buf.len() {
        let len = i16_at(off);
        off += 2;
        if len <= 0 || off + len as usize > buf.len() {
            break;
        }
        let len = len as usize;
        if off + 4 > buf.len() {
            break;
        }
        let token_num = u32::from_be_bytes(buf[off..off + 4].try_into().unwrap_or([0; 4]));
        let token = token_num.to_string();
        let d = divisor_of(&token);
        let px = |o: usize| i32_at(off + o) as f64 / d;
        let i32o = |o: usize| i32_at(off + o);
        match len {
            8 => out.push(KitePacket {
                token,
                kind: "ltp",
                ltp: px(4),
                ..Default::default()
            }),
            28 | 32 => out.push(KitePacket {
                token,
                kind: "index",
                ltp: px(4),
                high: Some(px(8)),
                low: Some(px(12)),
                open: Some(px(16)),
                close: Some(px(20)),
                ..Default::default()
            }),
            44 | 184 => {
                let mut q = KitePacket {
                    token,
                    kind: if len == 44 { "quote" } else { "full" },
                    ltp: px(4),
                    volume: Some(i32o(16)),
                    open: Some(px(28)),
                    high: Some(px(32)),
                    low: Some(px(36)),
                    close: Some(px(40)),
                    ..Default::default()
                };
                if len == 184 {
                    q.oi = Some(i32o(48));
                    let depth = |start: usize| {
                        (0..5)
                            .map(|i| {
                                let b = start + i * 12;
                                Depth {
                                    qty: i32o(b),
                                    price: px(b + 4),
                                    orders: i16_at(off + b + 8),
                                }
                            })
                            .collect::<Vec<_>>()
                    };
                    q.bids = Some(depth(64));
                    q.asks = Some(depth(124));
                }
                out.push(q);
            }
            _ => {}
        }
        off += len;
        p += 1;
    }
    out
}

// ── Kite instrument dump ──────────────────────────────────────────────────────────────────────

/// `splitLine(line)` of zerodhaInstruments.mjs (double-quoted fields with "" escapes).
fn split_line(line: &str) -> Vec<String> {
    if !line.contains('"') {
        return line.split(',').map(str::to_string).collect();
    }
    let chars: Vec<char> = line.chars().collect();
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut quoted = false;
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        if quoted {
            if ch == '"' && chars.get(i + 1) == Some(&'"') {
                cur.push('"');
                i += 1;
            } else if ch == '"' {
                quoted = false;
            } else {
                cur.push(ch);
            }
        } else if ch == '"' {
            quoted = true;
        } else if ch == ',' {
            out.push(std::mem::take(&mut cur));
        } else {
            cur.push(ch);
        }
        i += 1;
    }
    out.push(cur);
    out
}

/// `parseKiteCsv(text)`: rows keyed by header name; short rows are skipped.
pub fn parse_kite_csv(text: &str) -> Vec<HashMap<String, String>> {
    let lines: Vec<&str> = text
        .split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l))
        .filter(|l| !js::trim(l).is_empty())
        .collect();
    let Some(first) = lines.first() else {
        return Vec::new();
    };
    let headers: Vec<String> = split_line(first)
        .iter()
        .map(|h| js::trim(h).to_string())
        .collect();
    let mut rows = Vec::new();
    for line in &lines[1..] {
        let cols = split_line(line);
        if cols.len() < headers.len() {
            continue;
        }
        let mut row = HashMap::new();
        for (c, h) in headers.iter().enumerate() {
            row.insert(h.clone(), js::trim(&cols[c]).to_string());
        }
        rows.push(row);
    }
    rows
}

/// An index row of a dump: (instrument_token, tradingsymbol), INDICES segment only.
pub type IndexRow = (String, String);

/// The INDICES rows of a parsed dump (all the relay looks at).
pub fn index_rows(rows: &[HashMap<String, String>]) -> Vec<IndexRow> {
    rows.iter()
        .filter(|r| r.get("segment").map(String::as_str) == Some("INDICES"))
        .map(|r| {
            (
                r.get("instrument_token").cloned().unwrap_or_default(),
                r.get("tradingsymbol").cloned().unwrap_or_default(),
            )
        })
        .collect()
}

/// One index the relay streams.
#[derive(Debug, Clone, PartialEq)]
pub struct KiteRef {
    pub token: String,
    pub exchange: String,
    pub symbol: String,
    pub security_id: i64,
}

/// The exchanges whose dumps `resolveKiteIndexRefs` loads, in order.
pub fn wanted_exchanges(dhan_ids: &[(&str, i64)]) -> Vec<&'static str> {
    let mut out: Vec<&'static str> = Vec::new();
    for (symbol, ticker) in KITE_INDEX_TICKERS {
        if dhan_ids.iter().any(|(s, _)| *s == symbol) {
            let ex = ticker.split_once(':').map_or(ticker, |(e, _)| e);
            if !out.contains(&ex) {
                out.push(ex);
            }
        }
    }
    out
}

/// `resolveKiteIndexRefs` after the dumps are loaded (`dumps`: exchange → INDICES rows; a failed
/// exchange is an empty list, so it does not drop the others).
pub fn refs_from_dumps(
    dhan_ids: &[(&str, i64)],
    dumps: &HashMap<String, Vec<IndexRow>>,
) -> Vec<KiteRef> {
    let mut refs = Vec::new();
    for (symbol, ticker) in KITE_INDEX_TICKERS {
        let Some((_, id)) = dhan_ids.iter().find(|(s, _)| *s == symbol) else {
            continue;
        };
        let (exchange, tradingsymbol) = ticker.split_once(':').unwrap_or((ticker, ""));
        let row = dumps
            .get(exchange)
            .and_then(|rows| rows.iter().find(|(_, ts)| ts == tradingsymbol));
        if let Some((token, _)) = row.filter(|(t, _)| !t.is_empty()) {
            refs.push(KiteRef {
                token: token.clone(),
                exchange: exchange.to_string(),
                symbol: symbol.to_string(),
                security_id: *id,
            });
        }
    }
    refs
}

// ── Relay ─────────────────────────────────────────────────────────────────────────────────────

/// The merged per-instrument state `createFeed` emits (`onTick(next)`).
#[derive(Debug, Clone, PartialEq, Default)]
pub struct KiteQuote {
    pub token: String,
    pub exchange: String,
    pub ltp: f64,
    pub open: Option<f64>,
    pub high: Option<f64>,
    pub low: Option<f64>,
    pub close: Option<f64>,
    pub volume: Option<i64>,
    pub oi: Option<i64>,
    pub bid: Option<f64>,
    pub ask: Option<f64>,
}

fn round2(n: f64) -> f64 {
    js::round(n * 100.0) / 100.0
}

/// `toRelayTick(tick, ref, now)`: a Kite tick re-keyed as a Dhan-shaped index quote.
pub fn to_relay_tick(tick: &KiteQuote, r: &KiteRef, now: i64) -> Map<String, Value> {
    let mut out = Map::new();
    out.insert("type".into(), "quote".into());
    out.insert("source".into(), "zerodha".into());
    out.insert("exchangeSegment".into(), "IDX_I".into());
    out.insert("securityId".into(), r.security_id.into());
    out.insert("key".into(), format!("IDX_I:{}", r.security_id).into());
    out.insert("symbol".into(), r.symbol.clone().into());
    out.insert("ltp".into(), num(tick.ltp));
    out.insert("timestamp".into(), now.into());
    let pos = |v: Option<f64>| v.filter(|x| x.is_finite() && *x > 0.0);
    for (k, v) in [("open", tick.open), ("high", tick.high), ("low", tick.low)] {
        if let Some(v) = pos(v) {
            out.insert(k.into(), num(v));
        }
    }
    // Kite's `close` on a tick is the previous session's close.
    if let Some(c) = pos(tick.close) {
        out.insert("close".into(), num(c));
        out.insert("prevClose".into(), num(c));
        out.insert("change".into(), num(round2(tick.ltp - c)));
        out.insert(
            "changePercent".into(),
            num(round2((tick.ltp - c) / c * 100.0)),
        );
    }
    out
}

/// `kiteRelay.status()`.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct RelayStatus {
    pub active: bool,
    pub connected: bool,
    pub reason: Option<String>,
}

impl RelayStatus {
    pub fn to_json(&self) -> Value {
        json!({ "active": self.active, "connected": self.connected, "reason": self.reason })
    }
}

/// What the hub must do after a relay transition.
#[derive(Debug, PartialEq)]
pub enum RelayEffect {
    /// `onStatus(state)`: the proxy broadcasts `feedStatus()`.
    Status,
    /// Look up the index tokens (`resolveRefs(creds, dhanIds)`), then call `lookup_done(gen, …)`.
    Lookup { gen: u64, creds: KiteCreds },
    /// `closeFeed()`.
    CloseFeed,
    /// `createFeed(creds, …)` + `feed.subscribe(refs)`; its events carry `gen`.
    OpenFeed {
        gen: u64,
        creds: KiteCreds,
        refs: Vec<KiteRef>,
    },
}

/// `createKiteIndexRelay` as a state machine: the effects (lookups, feeds, status broadcasts) are
/// returned to the caller instead of being run inline, so the logic is unit-testable.
#[derive(Default)]
pub struct KiteRelay {
    creds: Option<KiteCreds>,
    generation: u64,
    resolving: bool,
    has_feed: bool,
    by_token: HashMap<String, KiteRef>,
    state: RelayStatus,
}

/// `String(x).slice(0, n)` (UTF-16 units).
fn slice_utf16(s: &str, n: usize) -> String {
    let mut used = 0;
    s.chars()
        .take_while(|c| {
            used += c.len_utf16();
            used <= n
        })
        .collect()
}

impl KiteRelay {
    pub fn status(&self) -> RelayStatus {
        self.state.clone()
    }

    fn set_state(&mut self, connected: bool, reason: Option<String>, active: Option<bool>) {
        if let Some(a) = active {
            self.state.active = a;
        }
        self.state.connected = connected;
        self.state.reason = reason;
    }

    fn close_feed(&mut self, fx: &mut Vec<RelayEffect>) {
        if self.has_feed {
            fx.push(RelayEffect::CloseFeed);
        }
        self.has_feed = false;
    }

    /// `start(next)`: same keys are a no-op while a feed runs or a lookup is in flight; new keys
    /// replace the running feed.
    pub fn start(&mut self, next: &KiteCreds) -> Vec<RelayEffect> {
        if next.api_key.is_empty() || next.access_token.is_empty() {
            return self.stop();
        }
        let same = self.creds.as_ref() == Some(next);
        if same && (self.has_feed || self.resolving) {
            return Vec::new();
        }
        let mut fx = Vec::new();
        self.close_feed(&mut fx);
        self.creds = Some(next.clone());
        self.generation += 1;
        self.set_state(
            false,
            Some("Looking up Zerodha index tokens…".into()),
            Some(true),
        );
        fx.push(RelayEffect::Status);
        self.resolving = true;
        fx.push(RelayEffect::Lookup {
            gen: self.generation,
            creds: next.clone(),
        });
        fx
    }

    /// The end of `await resolveRefs(creds, dhanIds)`.
    pub fn lookup_done(&mut self, gen: u64, res: Result<Vec<KiteRef>, String>) -> Vec<RelayEffect> {
        if gen == self.generation {
            self.resolving = false; // a newer start owns the flag otherwise
        }
        if gen != self.generation {
            return Vec::new(); // replaced or stopped while resolving
        }
        let refs = match res {
            Err(e) => {
                self.set_state(
                    false,
                    Some(format!(
                        "Zerodha instrument lookup failed: {}",
                        slice_utf16(&e, 100)
                    )),
                    None,
                );
                return vec![RelayEffect::Status];
            }
            Ok(r) => r,
        };
        if refs.is_empty() {
            self.set_state(
                false,
                Some(
                    "Zerodha returned no index instruments. Check the API key and access token."
                        .into(),
                ),
                None,
            );
            return vec![RelayEffect::Status];
        }
        let Some(creds) = self.creds.clone() else {
            return Vec::new();
        };
        self.by_token = refs.iter().map(|r| (r.token.clone(), r.clone())).collect();
        self.has_feed = true;
        vec![RelayEffect::OpenFeed { gen, creds, refs }]
    }

    /// The feed's `onStatus(s)`.
    pub fn feed_status(
        &mut self,
        gen: u64,
        connected: bool,
        reason: Option<String>,
    ) -> Vec<RelayEffect> {
        if gen != self.generation {
            return Vec::new();
        }
        self.set_state(connected, if connected { None } else { reason }, None);
        vec![RelayEffect::Status]
    }

    /// The feed's `onTick(t)`: the re-keyed tick, or `None` for a replaced feed or an unknown token.
    pub fn feed_tick(&self, gen: u64, t: &KiteQuote, now: i64) -> Option<Map<String, Value>> {
        if gen != self.generation {
            return None;
        }
        self.by_token
            .get(&t.token)
            .map(|r| to_relay_tick(t, r, now))
    }

    /// `stop()`.
    pub fn stop(&mut self) -> Vec<RelayEffect> {
        self.generation += 1;
        self.resolving = false;
        let mut fx = Vec::new();
        self.close_feed(&mut fx);
        let was_active = self.state.active;
        self.creds = None;
        self.state = RelayStatus::default();
        if was_active {
            fx.push(RelayEffect::Status);
        }
        fx
    }
}

// ── Kite WebSocket feed (createFeed) ──────────────────────────────────────────────────────────

/// Requests to a running feed (`feed.subscribe`; the relay never unsubscribes, so `unsubscribe`
/// is not ported). Dropping the sender is `feed.close()`.
pub enum KiteCmd {
    Subscribe(Vec<(String, String)>),
}

/// What a feed reports (`onStatus` / `onTick`).
#[derive(Debug, Clone, PartialEq)]
pub enum KiteFeedEvent {
    Status {
        connected: bool,
        reason: Option<String>,
    },
    Tick(KiteQuote),
}

/// The feed URL: `${KITE_WS_URL}?api_key=…&access_token=…`.
pub fn kite_ws_url(base: &str, creds: &KiteCreds) -> String {
    format!(
        "{base}?api_key={}&access_token={}",
        js::encode_uri_component(&creds.api_key),
        js::encode_uri_component(&creds.access_token)
    )
}

fn token_json(tokens: &[String]) -> Value {
    Value::Array(
        tokens
            .iter()
            .map(|t| num(t.parse::<f64>().unwrap_or(f64::NAN)))
            .collect(),
    )
}

/// The `{ a: "subscribe" }` + `{ a: "mode", v: ["full", …] }` pair (`subscribeTokens`).
fn subscribe_messages(tokens: &[String]) -> Vec<String> {
    if tokens.is_empty() {
        return Vec::new();
    }
    vec![
        js::to_json(&json!({ "a": "subscribe", "v": token_json(tokens) })),
        js::to_json(&json!({ "a": "mode", "v": ["full", token_json(tokens)] })),
    ]
}

struct FeedState {
    /// token → exchange, in subscription order.
    wanted: IndexMap<String, String>,
    state: HashMap<String, KiteQuote>,
}

impl FeedState {
    /// `subscribe(refs)`: the newly wanted tokens.
    fn subscribe(&mut self, refs: Vec<(String, String)>) -> Vec<String> {
        let mut added = Vec::new();
        for (token, exchange) in refs {
            if token.is_empty() || !token.bytes().all(|b| b.is_ascii_digit()) {
                continue;
            }
            if self.wanted.contains_key(&token) {
                continue;
            }
            self.wanted.insert(token.clone(), exchange);
            added.push(token);
        }
        added
    }

    /// `emit(p)`: merge a packet into the instrument's state; `Some` when it has a price.
    fn emit(&mut self, p: KitePacket) -> Option<KiteQuote> {
        let exchange = self.wanted.get(&p.token)?.clone();
        let prev = self.state.get(&p.token).cloned().unwrap_or(KiteQuote {
            token: p.token.clone(),
            exchange,
            ..Default::default()
        });
        let mut next = prev.clone();
        next.ltp = if p.ltp > 0.0 { p.ltp } else { prev.ltp };
        next.open = p.open.or(next.open);
        next.high = p.high.or(next.high);
        next.low = p.low.or(next.low);
        next.close = p.close.or(next.close);
        next.volume = p.volume.or(next.volume);
        next.oi = p.oi.or(next.oi);
        if let Some(b) = &p.bids {
            next.bid = b.first().map(|d| d.price).filter(|x| *x > 0.0);
        }
        if let Some(a) = &p.asks {
            next.ask = a.first().map(|d| d.price).filter(|x| *x > 0.0);
        }
        self.state.insert(p.token.clone(), next.clone());
        (next.ltp > 0.0).then_some(next)
    }

    fn divisor(&self, token: &str) -> f64 {
        if self.wanted.get(token).map(String::as_str) == Some("CDS") {
            10_000_000.0
        } else {
            100.0
        }
    }
}

/// `createFeed(creds, { onTick, onStatus })`: connects, subscribes in full mode, reconnects with
/// back-off (1 s doubling to 30 s) and re-subscribes; stops when `cmds` closes (`close()`), on
/// shutdown, or when the handshake is refused (an expired token needs a fresh one).
pub async fn run_kite_feed(
    url: String,
    net: ws_client::Net,
    mut cmds: UnboundedReceiver<KiteCmd>,
    mut shutdown: tokio::sync::watch::Receiver<bool>,
    emit: impl Fn(KiteFeedEvent),
) {
    let mut st = FeedState {
        wanted: IndexMap::new(),
        state: HashMap::new(),
    };
    let mut delay = 1000u64;
    loop {
        let conn = ws_client::connect(&url, &net);
        tokio::pin!(conn);
        let res = loop {
            tokio::select! {
                r = &mut conn => break r,
                c = cmds.recv() => match c {
                    None => return,
                    Some(KiteCmd::Subscribe(refs)) => { st.subscribe(refs); }
                },
                _ = crate::feed::until_shutdown(&mut shutdown) => return,
            }
        };
        match res {
            Err(ConnectError::Http(status)) => {
                emit(KiteFeedEvent::Status {
                    connected: false,
                    reason: Some(format!(
                        "Zerodha refused the feed (HTTP {status}). Generate a fresh access token."
                    )),
                });
                return;
            }
            Err(ConnectError::Other(_)) => {}
            Ok(mut ws) => {
                use futures_util::{SinkExt, StreamExt};
                use tokio_tungstenite::tungstenite::Message;
                delay = 1000;
                emit(KiteFeedEvent::Status {
                    connected: true,
                    reason: None,
                });
                let all: Vec<String> = st.wanted.keys().cloned().collect();
                for m in subscribe_messages(&all) {
                    let _ = ws.send(Message::Text(m.into())).await;
                }
                loop {
                    tokio::select! {
                        c = cmds.recv() => {
                            let msgs = match c {
                                None => { let _ = ws.close(None).await; return; }
                                Some(KiteCmd::Subscribe(refs)) => { let added = st.subscribe(refs); subscribe_messages(&added) }
                            };
                            for m in msgs {
                                let _ = ws.send(Message::Text(m.into())).await;
                            }
                        }
                        _ = crate::feed::until_shutdown(&mut shutdown) => { let _ = ws.close(None).await; return; }
                        m = ws.next() => match m {
                            Some(Ok(Message::Binary(b))) => {
                                for p in parse_kite_frame(&b, |t| st.divisor(t)) {
                                    if let Some(q) = st.emit(p) {
                                        emit(KiteFeedEvent::Tick(q));
                                    }
                                }
                            }
                            Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                            Some(Ok(_)) => {} // text (postbacks, errors), ping, pong
                        }
                    }
                }
            }
        }
        // 'close' (not closed by us): report and reconnect after `delay`.
        emit(KiteFeedEvent::Status {
            connected: false,
            reason: Some("Zerodha feed disconnected; reconnecting.".into()),
        });
        let wait = delay;
        delay = (delay * 2).min(30_000);
        let sleep = tokio::time::sleep(Duration::from_millis(wait));
        tokio::pin!(sleep);
        loop {
            tokio::select! {
                _ = &mut sleep => break,
                c = cmds.recv() => match c {
                    None => return,
                    Some(KiteCmd::Subscribe(refs)) => { st.subscribe(refs); }
                },
                _ = crate::feed::until_shutdown(&mut shutdown) => return,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // ── parseKiteFrame (server/brokers/zerodha.test.mjs) ──

    fn frame(packets: &[Vec<u8>]) -> Vec<u8> {
        let mut out = (packets.len() as i16).to_be_bytes().to_vec();
        for p in packets {
            out.extend_from_slice(&(p.len() as i16).to_be_bytes());
            out.extend_from_slice(p);
        }
        out
    }
    fn w32(b: &mut [u8], v: i32, o: usize) {
        b[o..o + 4].copy_from_slice(&v.to_be_bytes());
    }
    fn w16(b: &mut [u8], v: i16, o: usize) {
        b[o..o + 2].copy_from_slice(&v.to_be_bytes());
    }

    pub(crate) fn sample_frame() -> Vec<u8> {
        let mut ltp = vec![0u8; 8];
        ltp[0..4].copy_from_slice(&408_065u32.to_be_bytes());
        w32(&mut ltp, 141_295, 4);
        let mut idx = vec![0u8; 28];
        idx[0..4].copy_from_slice(&256_265u32.to_be_bytes());
        for (v, o) in [
            (2_504_135, 4),
            (2_508_040, 8),
            (2_492_130, 12),
            (2_495_010, 16),
            (2_493_615, 20),
        ] {
            w32(&mut idx, v, o);
        }
        let mut full = vec![0u8; 184];
        full[0..4].copy_from_slice(&12_010_242u32.to_be_bytes());
        for (v, o) in [
            (18_240, 4),
            (2_500_000, 16),
            (17_000, 28),
            (19_000, 32),
            (16_050, 36),
            (20_060, 40),
            (5_123_400, 48),
            (150, 64),
            (18_190, 68),
            (75, 124),
            (18_290, 128),
        ] {
            w32(&mut full, v, o);
        }
        w16(&mut full, 3, 72);
        w16(&mut full, 2, 132);
        frame(&[ltp, idx, full])
    }

    #[test]
    fn decodes_ltp_index_and_full_packets() {
        let out = parse_kite_frame(&sample_frame(), |_| 100.0);
        assert_eq!(
            js::to_json(&out[0].to_json()),
            r#"{"token":"408065","kind":"ltp","ltp":1412.95}"#
        );
        assert_eq!(out[1].kind, "index");
        assert_eq!(out[1].ltp, 25041.35);
        assert_eq!(out[1].close, Some(24936.15));
        let f = &out[2];
        assert_eq!(f.kind, "full");
        assert_eq!(f.ltp, 182.4);
        assert_eq!(f.volume, Some(2_500_000));
        assert_eq!(
            (f.open, f.close, f.oi),
            (Some(170.0), Some(200.6), Some(5_123_400))
        );
        assert_eq!(
            f.bids.as_ref().unwrap()[0],
            Depth {
                qty: 150,
                price: 181.9,
                orders: 3
            }
        );
        assert_eq!(
            f.asks.as_ref().unwrap()[0],
            Depth {
                qty: 75,
                price: 182.9,
                orders: 2
            }
        );
    }

    #[test]
    fn heartbeats_truncation_and_odd_lengths() {
        assert!(parse_kite_frame(&[0], |_| 100.0).is_empty());
        assert!(parse_kite_frame(&[0, 1, 0], |_| 100.0).is_empty());
        // Count larger than the packets present: stops at the end.
        let mut f = sample_frame();
        f[1] = 9;
        assert_eq!(parse_kite_frame(&f, |_| 100.0).len(), 3);
        // A packet whose length runs past the frame ends it.
        let mut t = sample_frame();
        t.truncate(t.len() - 1);
        assert_eq!(parse_kite_frame(&t, |_| 100.0).len(), 2);
        // Unknown lengths are skipped; zero length stops.
        let odd = frame(&[vec![0, 0, 0, 1, 0, 0, 0, 0, 0, 0], {
            let mut l = vec![0u8; 8];
            l[3] = 7;
            w32(&mut l, 100, 4);
            l
        }]);
        let out = parse_kite_frame(&odd, |_| 100.0);
        assert_eq!(out.len(), 1);
        assert_eq!((out[0].token.as_str(), out[0].ltp), ("7", 1.0));
        // Currency divisor.
        let out = parse_kite_frame(&odd, |_| 10_000_000.0);
        assert_eq!(out[0].ltp, 0.00001);
        // A 2-byte packet cannot hold a token: Node throws, the port stops.
        assert!(parse_kite_frame(&frame(&[vec![1, 2]]), |_| 100.0).is_empty());
    }

    #[test]
    fn feed_merges_quotes_like_create_feed() {
        let mut st = FeedState {
            wanted: IndexMap::new(),
            state: HashMap::new(),
        };
        assert_eq!(
            st.subscribe(vec![
                ("408065".into(), "NSE".into()),
                ("x1".into(), "NSE".into()),
                ("408065".into(), "NSE".into())
            ]),
            vec!["408065".to_string()]
        );
        assert_eq!(
            subscribe_messages(&["408065".into()]),
            vec![
                r#"{"a":"subscribe","v":[408065]}"#.to_string(),
                r#"{"a":"mode","v":["full",[408065]]}"#.to_string()
            ]
        );
        let ltp = KitePacket {
            token: "408065".into(),
            kind: "ltp",
            ltp: 1412.95,
            ..Default::default()
        };
        let q = st.emit(ltp).unwrap();
        assert_eq!((q.ltp, q.exchange.as_str(), q.bid), (1412.95, "NSE", None));
        // A zero price keeps the last one; fields present overwrite.
        let q = st
            .emit(KitePacket {
                token: "408065".into(),
                kind: "index",
                ltp: 0.0,
                close: Some(1400.0),
                ..Default::default()
            })
            .unwrap();
        assert_eq!((q.ltp, q.close), (1412.95, Some(1400.0)));
        // Unknown token: nothing.
        assert!(st
            .emit(KitePacket {
                token: "1".into(),
                ltp: 5.0,
                ..Default::default()
            })
            .is_none());
        // No price yet: nothing emitted.
        st.subscribe(vec![("9".into(), "CDS".into())]);
        assert_eq!(st.divisor("9"), 10_000_000.0);
        assert!(st
            .emit(KitePacket {
                token: "9".into(),
                ltp: 0.0,
                ..Default::default()
            })
            .is_none());
    }

    #[test]
    fn csv_dump() {
        let rows = parse_kite_csv("instrument_token,exchange_token,tradingsymbol,name,segment\r\n256265,1001,NIFTY 50,\"NIFTY, 50\",INDICES\n\n738561,2885,RELIANCE,\"RELIANCE \"\"IND\"\"\",NSE\nshort,row\n");
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["name"], "NIFTY, 50");
        assert_eq!(rows[1]["name"], "RELIANCE \"IND\"");
        assert_eq!(
            index_rows(&rows),
            vec![("256265".to_string(), "NIFTY 50".to_string())]
        );
        assert!(parse_kite_csv("  \n").is_empty());
    }

    // ── kiteIndexRelay.test.mjs ──

    const DHAN_IDS: [(&str, i64); 4] = [
        ("NIFTY", 13),
        ("BANKNIFTY", 25),
        ("SENSEX", 51),
        ("INDIAVIX", 21),
    ];

    fn dumps() -> HashMap<String, Vec<IndexRow>> {
        let r = |t: &str, s: &str| (t.to_string(), s.to_string());
        HashMap::from([
            (
                "NSE".to_string(),
                vec![
                    r("256265", "NIFTY 50"),
                    r("260105", "NIFTY BANK"),
                    r("264969", "INDIA VIX"),
                ],
            ),
            ("BSE".to_string(), vec![r("265", "SENSEX")]),
        ])
    }

    fn creds() -> KiteCreds {
        KiteCreds {
            api_key: "key".into(),
            access_token: "token".into(),
        }
    }

    fn kref(token: &str, exchange: &str, symbol: &str, id: i64) -> KiteRef {
        KiteRef {
            token: token.into(),
            exchange: exchange.into(),
            symbol: symbol.into(),
            security_id: id,
        }
    }

    #[test]
    fn resolves_each_index_from_the_indices_rows() {
        assert_eq!(wanted_exchanges(&DHAN_IDS), vec!["NSE", "BSE"]);
        let refs = refs_from_dumps(&DHAN_IDS, &dumps());
        assert_eq!(
            refs,
            vec![
                kref("256265", "NSE", "NIFTY", 13),
                kref("260105", "NSE", "BANKNIFTY", 25),
                kref("265", "BSE", "SENSEX", 51),
                kref("264969", "NSE", "INDIAVIX", 21),
            ]
        );
        // The BSE dump failing keeps the NSE indices.
        let mut d = dumps();
        d.insert("BSE".into(), Vec::new());
        let mut syms: Vec<String> = refs_from_dumps(&DHAN_IDS, &d)
            .into_iter()
            .map(|r| r.symbol)
            .collect();
        syms.sort();
        assert_eq!(syms, ["BANKNIFTY", "INDIAVIX", "NIFTY"]);
        // Non-index rows with the same tradingsymbol are ignored (index_rows keeps INDICES only).
        let rows = parse_kite_csv("instrument_token,tradingsymbol,segment\n1,NIFTY 50,NSE\n");
        let d = HashMap::from([("NSE".to_string(), index_rows(&rows))]);
        assert!(refs_from_dumps(&[("NIFTY", 13)], &d).is_empty());
    }

    #[test]
    fn re_keys_a_tick_with_change_from_the_previous_close() {
        let t = KiteQuote {
            token: "256265".into(),
            ltp: 25100.0,
            open: Some(25000.0),
            high: Some(25150.0),
            low: Some(24950.0),
            close: Some(25000.0),
            ..Default::default()
        };
        assert_eq!(
            js::to_json(&Value::Object(to_relay_tick(
                &t,
                &kref("256265", "NSE", "NIFTY", 13),
                1
            ))),
            r#"{"type":"quote","source":"zerodha","exchangeSegment":"IDX_I","securityId":13,"key":"IDX_I:13","symbol":"NIFTY","ltp":25100,"timestamp":1,"open":25000,"high":25150,"low":24950,"close":25000,"prevClose":25000,"change":100,"changePercent":0.4}"#
        );
        let t = KiteQuote {
            token: "1".into(),
            ltp: 10.0,
            ..Default::default()
        };
        let out = to_relay_tick(&t, &kref("1", "NSE", "NIFTY", 13), 1);
        assert!(!out.contains_key("change") && !out.contains_key("prevClose"));
    }

    fn lookup(fx: &[RelayEffect]) -> u64 {
        fx.iter()
            .find_map(|e| match e {
                RelayEffect::Lookup { gen, .. } => Some(*gen),
                _ => None,
            })
            .expect("lookup")
    }

    fn refs() -> Vec<KiteRef> {
        refs_from_dumps(&DHAN_IDS, &dumps())
    }

    #[test]
    fn subscribes_resolved_tokens_and_forwards_ticks_and_status() {
        let mut r = KiteRelay::default();
        let fx = r.start(&creds());
        assert_eq!(fx[0], RelayEffect::Status);
        assert_eq!(
            r.status().reason.as_deref(),
            Some("Looking up Zerodha index tokens…")
        );
        let gen = lookup(&fx);
        let fx = r.lookup_done(gen, Ok(refs()));
        let RelayEffect::OpenFeed { refs: opened, .. } = &fx[0] else {
            panic!("{fx:?}")
        };
        let mut tokens: Vec<&str> = opened.iter().map(|r| r.token.as_str()).collect();
        tokens.sort();
        assert_eq!(tokens, ["256265", "260105", "264969", "265"]);
        assert_eq!(r.feed_status(gen, true, None), vec![RelayEffect::Status]);
        let t = r
            .feed_tick(
                gen,
                &KiteQuote {
                    token: "260105".into(),
                    ltp: 56000.0,
                    close: Some(55000.0),
                    ..Default::default()
                },
                5,
            )
            .unwrap();
        assert_eq!(
            (
                t["key"].as_str(),
                t["symbol"].as_str(),
                t["source"].as_str()
            ),
            (Some("IDX_I:25"), Some("BANKNIFTY"), Some("zerodha"))
        );
        assert!(r
            .feed_tick(
                gen,
                &KiteQuote {
                    token: "999".into(),
                    ltp: 1.0,
                    ..Default::default()
                },
                5
            )
            .is_none());
        assert_eq!(
            r.status(),
            RelayStatus {
                active: true,
                connected: true,
                reason: None
            }
        );
        // A disconnect keeps the feed's reason.
        r.feed_status(
            gen,
            false,
            Some("Zerodha feed disconnected; reconnecting.".into()),
        );
        assert_eq!(
            r.status().reason.as_deref(),
            Some("Zerodha feed disconnected; reconnecting.")
        );
    }

    #[test]
    fn same_credentials_are_a_no_op_and_new_ones_replace_the_feed() {
        let mut r = KiteRelay::default();
        let gen = lookup(&r.start(&creds()));
        r.lookup_done(gen, Ok(refs()));
        assert!(r.start(&creds()).is_empty());
        let fresh = KiteCreds {
            api_key: "key".into(),
            access_token: "fresh".into(),
        };
        let fx = r.start(&fresh);
        assert_eq!(fx[0], RelayEffect::CloseFeed);
        let gen2 = lookup(&fx);
        assert!(matches!(
            r.lookup_done(gen2, Ok(refs()))[0],
            RelayEffect::OpenFeed { .. }
        ));
        // Ticks from the replaced feed are dropped.
        assert!(r
            .feed_tick(
                gen,
                &KiteQuote {
                    token: "256265".into(),
                    ltp: 1.0,
                    ..Default::default()
                },
                1
            )
            .is_none());
        assert!(r.feed_status(gen, true, None).is_empty());
    }

    #[test]
    fn stopped_while_resolving_opens_no_feed() {
        let mut r = KiteRelay::default();
        let gen = lookup(&r.start(&creds()));
        assert_eq!(r.stop(), vec![RelayEffect::Status]);
        assert!(r.lookup_done(gen, Ok(refs())).is_empty());
        assert_eq!(r.status(), RelayStatus::default());
    }

    #[test]
    fn stop_closes_the_feed_and_reports_inactive() {
        let mut r = KiteRelay::default();
        let gen = lookup(&r.start(&creds()));
        r.lookup_done(gen, Ok(refs()));
        assert_eq!(r.stop(), vec![RelayEffect::CloseFeed, RelayEffect::Status]);
        assert_eq!(r.status(), RelayStatus::default());
        // Stopping an inactive relay reports nothing.
        assert!(r.stop().is_empty());
    }

    #[test]
    fn empty_lookup_is_explained() {
        let mut r = KiteRelay::default();
        let gen = lookup(&r.start(&creds()));
        assert_eq!(
            r.lookup_done(gen, Ok(Vec::new())),
            vec![RelayEffect::Status]
        );
        let s = r.status();
        assert!(s.active && !s.connected);
        assert!(s.reason.unwrap().contains("no index instruments"));
    }

    #[test]
    fn retries_the_lookup_after_a_failure_but_not_while_one_is_in_flight() {
        let mut r = KiteRelay::default();
        let gen = lookup(&r.start(&creds()));
        assert!(r.start(&creds()).is_empty()); // in flight
        r.lookup_done(gen, Err("network blip".into()));
        assert_eq!(
            r.status().reason.as_deref(),
            Some("Zerodha instrument lookup failed: network blip")
        );
        let gen2 = lookup(&r.start(&creds()));
        assert!(matches!(
            r.lookup_done(gen2, Ok(refs()))[0],
            RelayEffect::OpenFeed { .. }
        ));
    }

    #[test]
    fn missing_credentials_are_a_stop() {
        let mut r = KiteRelay::default();
        let gen = lookup(&r.start(&creds()));
        r.lookup_done(gen, Ok(refs()));
        let fx = r.start(&KiteCreds {
            api_key: "key".into(),
            access_token: String::new(),
        });
        assert_eq!(fx, vec![RelayEffect::CloseFeed, RelayEffect::Status]);
        assert!(!r.status().active);
    }

    #[test]
    fn helpers() {
        assert!(alnum("abc123", 64));
        assert!(!alnum("", 64));
        assert!(!alnum("a-b", 64));
        assert!(!alnum(&"a".repeat(65), 64));
        assert_eq!(slice_utf16("abcdef", 3), "abc");
        assert_eq!(
            kite_ws_url(
                "wss://ws.kite.trade",
                &KiteCreds {
                    api_key: "k1".into(),
                    access_token: "t 2".into()
                }
            ),
            "wss://ws.kite.trade?api_key=k1&access_token=t%202"
        );
    }
}
