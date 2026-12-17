//! `/ws` live feed: the proxy against a mock Dhan feed, a mock Kite ticker and a mock Kite
//! instrument dump, with browser clients over `/ws`. No network; every key is an obvious fake.

use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::net::TcpStream;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::http::StatusCode;
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
use tokio_tungstenite::tungstenite::protocol::CloseFrame;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};

const ID1: &str = "FAKEFEED01";
const TOKEN1: &str = "fake.feed.token.not-a-secret-01";
const ID2: &str = "FAKEFEED02";
const TOKEN2: &str = "fake.feed.token.not-a-secret-02";
const ENV_ID: &str = "FAKEENV01";
const ENV_TOKEN: &str = "fake.env.token.not-a-secret-0002";
const T: Duration = Duration::from_secs(5);
/// The release grace period the tests run with (5 s by default).
const GRACE_MS: u64 = 300;

// ── Mock WebSocket upstream (Dhan feed or Kite ticker) ───────────────────────────────────────

enum Out {
    Frame(Message),
    /// Drop the TCP connection without a close frame.
    Drop,
}

struct Conn {
    /// Request path and query of the handshake.
    path: String,
    out: UnboundedSender<Out>,
    inbox: UnboundedReceiver<String>,
}

impl Conn {
    fn send_bin(&self, b: Vec<u8>) {
        self.out
            .send(Out::Frame(Message::Binary(b.into())))
            .unwrap();
    }
    fn close(&self) {
        let _ = self.out.send(Out::Frame(Message::Close(Some(CloseFrame {
            code: CloseCode::Normal,
            reason: "bye".into(),
        }))));
    }
    async fn recv(&mut self) -> Value {
        let t = tokio::time::timeout(T, self.inbox.recv())
            .await
            .expect("upstream message")
            .expect("upstream open");
        serde_json::from_str(&t).unwrap()
    }
    async fn recv_raw(&mut self) -> String {
        tokio::time::timeout(T, self.inbox.recv())
            .await
            .expect("upstream message")
            .expect("upstream open")
    }
}

struct MockWs {
    url: String,
    conns: UnboundedReceiver<Conn>,
    /// Answer the handshake with this HTTP status instead (0 = accept).
    reject: Arc<AtomicU16>,
    /// Every handshake path seen, accepted or not.
    attempts: Arc<Mutex<Vec<String>>>,
}

impl MockWs {
    async fn conn(&mut self) -> Conn {
        tokio::time::timeout(T, self.conns.recv())
            .await
            .expect("upstream connection")
            .unwrap()
    }
    async fn no_conn_for(&mut self, ms: u64) -> bool {
        tokio::time::timeout(Duration::from_millis(ms), self.conns.recv())
            .await
            .is_err()
    }
    fn attempts(&self) -> usize {
        self.attempts.lock().unwrap().len()
    }
}

async fn mock_ws() -> MockWs {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}", listener.local_addr().unwrap());
    let (ctx, crx) = unbounded_channel();
    let reject = Arc::new(AtomicU16::new(0));
    let attempts = Arc::new(Mutex::new(Vec::new()));
    let (rj, at) = (reject.clone(), attempts.clone());
    tokio::spawn(async move {
        while let Ok((tcp, _)) = listener.accept().await {
            let (ctx, rj, at) = (ctx.clone(), rj.clone(), at.clone());
            tokio::spawn(async move {
                let path = Arc::new(Mutex::new(String::new()));
                let p2 = path.clone();
                let cb = move |req: &Request, res: Response| -> Result<Response, ErrorResponse> {
                    let p = req.uri().to_string();
                    at.lock().unwrap().push(p.clone());
                    *p2.lock().unwrap() = p;
                    let code = rj.load(Ordering::SeqCst);
                    if code != 0 {
                        let mut e = ErrorResponse::new(None);
                        *e.status_mut() = StatusCode::from_u16(code).unwrap();
                        return Err(e);
                    }
                    Ok(res)
                };
                let Ok(mut ws) = tokio_tungstenite::accept_hdr_async(tcp, cb).await else {
                    return;
                };
                let (otx, mut orx) = unbounded_channel();
                let (itx, irx) = unbounded_channel();
                let path = path.lock().unwrap().clone();
                let _ = ctx.send(Conn {
                    path,
                    out: otx,
                    inbox: irx,
                });
                loop {
                    tokio::select! {
                        m = orx.recv() => match m {
                            Some(Out::Frame(f)) => { if ws.send(f).await.is_err() { break; } }
                            Some(Out::Drop) | None => break,
                        },
                        m = ws.next() => match m {
                            Some(Ok(Message::Text(t))) => { let _ = itx.send(t.as_str().to_string()); }
                            Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                            Some(Ok(_)) => {}
                        },
                    }
                }
            });
        }
    });
    MockWs {
        url,
        conns: crx,
        reject,
        attempts,
    }
}

/// The Kite instrument dump (GET /instruments/:exchange), recording the Authorization headers.
async fn mock_kite_api() -> (String, Arc<Mutex<Vec<String>>>) {
    use axum::extract::{Path, State};
    use axum::http::HeaderMap;
    let auth = Arc::new(Mutex::new(Vec::new()));
    let app = axum::Router::new()
        .route(
            "/instruments/{ex}",
            axum::routing::get(
                |State(a): State<Arc<Mutex<Vec<String>>>>, Path(ex): Path<String>, h: HeaderMap| async move {
                    a.lock().unwrap().push(format!(
                        "{ex} {} v{}",
                        h.get("authorization").and_then(|v| v.to_str().ok()).unwrap_or(""),
                        h.get("x-kite-version").and_then(|v| v.to_str().ok()).unwrap_or("")
                    ));
                    match ex.as_str() {
                        "NSE" => "instrument_token,exchange_token,tradingsymbol,name,segment,exchange\n256265,1001,NIFTY 50,NIFTY 50,INDICES,NSE\n260105,1016,NIFTY BANK,NIFTY BANK,INDICES,NSE\n264969,1035,INDIA VIX,INDIA VIX,INDICES,NSE\n738561,2885,RELIANCE,RELIANCE,NSE,NSE\n".into_response_text(),
                        "BSE" => "instrument_token,exchange_token,tradingsymbol,name,segment,exchange\n265,1,SENSEX,SENSEX,INDICES,BSE\n".into_response_text(),
                        _ => String::new(),
                    }
                },
            ),
        )
        .with_state(auth.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (format!("http://{addr}"), auth)
}

trait IntoText {
    fn into_response_text(self) -> String;
}
impl IntoText for &str {
    fn into_response_text(self) -> String {
        self.to_string()
    }
}

// ── Proxy and browsers ────────────────────────────────────────────────────────────────────────

struct Setup {
    handle: Option<proxy_rs::ServerHandle>,
    addr: std::net::SocketAddr,
    dhan: MockWs,
    kite: MockWs,
    kite_auth: Arc<Mutex<Vec<String>>>,
}

impl Drop for Setup {
    fn drop(&mut self) {
        if let Some(h) = self.handle.take() {
            h.shutdown();
        }
    }
}

impl Setup {
    async fn health(&self) -> Value {
        let res = reqwest::Client::builder()
            .no_proxy()
            .build()
            .unwrap()
            .get(format!("http://{}/health", self.addr))
            .send()
            .await
            .unwrap();
        serde_json::from_str(&res.text().await.unwrap()).unwrap()
    }
    async fn browser(&self) -> Browser {
        let (ws, _) = tokio_tungstenite::connect_async(format!("ws://{}/ws", self.addr))
            .await
            .unwrap();
        Browser { ws }
    }
    fn ticks(&self) -> tokio::sync::broadcast::Receiver<proxy_rs::FeedTick> {
        self.handle.as_ref().unwrap().subscribe_dhan_ticks()
    }
}

async fn setup_with(f: impl FnOnce(&mut proxy_rs::Config)) -> Setup {
    let dhan = mock_ws().await;
    let kite = mock_ws().await;
    let (kite_api, kite_auth) = mock_kite_api().await;
    let mut cfg = proxy_rs::Config {
        port: 0,
        warm_nse_session: false,
        upstreams: proxy_rs::Upstreams {
            nse_base: "http://127.0.0.1:9".into(),
            nse_archives_base: "http://127.0.0.1:9".into(),
            yahoo_base: "http://127.0.0.1:9".into(),
            dhan_base: "http://127.0.0.1:9".into(),
            dhan_images_base: "http://127.0.0.1:9".into(),
            dhan_feed_url: dhan.url.clone(),
            kite_ws_url: kite.url.clone(),
            kite_api_base: kite_api,
        },
        feed_release_grace_ms: GRACE_MS,
        ..Default::default()
    };
    f(&mut cfg);
    let handle = proxy_rs::serve(cfg).await.unwrap();
    Setup {
        addr: handle.addr,
        handle: Some(handle),
        dhan,
        kite,
        kite_auth,
    }
}

async fn setup() -> Setup {
    setup_with(|_| {}).await
}

struct Browser {
    ws: WebSocketStream<MaybeTlsStream<TcpStream>>,
}

/// `"timestamp":<now>` → `"timestamp":0`, after checking it is a current epoch-ms value.
fn mask(text: &str) -> String {
    let re = regex::Regex::new(r#""timestamp":(\d+)"#).unwrap();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64;
    for c in re.captures_iter(text) {
        let ts: i64 = c[1].parse().unwrap();
        assert!((now - ts).abs() < 60_000, "timestamp {ts} not now");
    }
    re.replace_all(text, r#""timestamp":0"#).into_owned()
}

impl Browser {
    async fn send(&mut self, v: Value) {
        self.ws
            .send(Message::Text(v.to_string().into()))
            .await
            .unwrap();
    }
    /// The next text message, timestamps masked.
    async fn next(&mut self) -> String {
        loop {
            let m = tokio::time::timeout(T, self.ws.next())
                .await
                .expect("browser message")
                .expect("socket open")
                .expect("socket ok");
            if let Message::Text(t) = m {
                return mask(t.as_str());
            }
        }
    }
    async fn next_json(&mut self) -> Value {
        serde_json::from_str(&self.next().await).unwrap()
    }
    /// Read until a message satisfies `f`; returns it.
    async fn until(&mut self, f: impl Fn(&Value) -> bool) -> Value {
        loop {
            let v = self.next_json().await;
            if f(&v) {
                return v;
            }
        }
    }
    async fn quiet_for(&mut self, ms: u64) -> bool {
        tokio::time::timeout(Duration::from_millis(ms), self.ws.next())
            .await
            .is_err()
    }
    async fn configure(&mut self, id: &str, token: &str) {
        self.send(json!({ "type": "configure", "clientId": id, "accessToken": token }))
            .await;
    }
}

fn status(connected: bool, code: Value, message: Value, count: usize) -> String {
    json!({ "type": "status", "connected": connected, "dhanConnected": connected, "zerodhaConnected": false, "zerodhaMessage": null, "disconnectCode": code, "message": message, "instrumentCount": count }).to_string()
}

// ── Dhan packets (little-endian, float32 prices) ──────────────────────────────────────────────

fn header(code: u8, len: u16, seg: u8, id: u32) -> Vec<u8> {
    let mut b = vec![code];
    b.extend_from_slice(&len.to_le_bytes());
    b.push(seg);
    b.extend_from_slice(&id.to_le_bytes());
    b
}
fn ticker(seg: u8, id: u32, ltp: f32, ltt: i32) -> Vec<u8> {
    let mut b = header(2, 16, seg, id);
    b.extend_from_slice(&ltp.to_le_bytes());
    b.extend_from_slice(&ltt.to_le_bytes());
    b
}
fn prev_close(seg: u8, id: u32, pc: f32) -> Vec<u8> {
    let mut b = header(6, 16, seg, id);
    b.extend_from_slice(&pc.to_le_bytes());
    b.extend_from_slice(&0i32.to_le_bytes());
    b
}
fn oi(seg: u8, id: u32, v: i32) -> Vec<u8> {
    let mut b = header(5, 12, seg, id);
    b.extend_from_slice(&v.to_le_bytes());
    b
}
fn disconnect(code: i16) -> Vec<u8> {
    let mut b = header(50, 10, 0, 0);
    b.extend_from_slice(&code.to_le_bytes());
    b
}
fn full(seg: u8, id: u32, ltp: f32) -> Vec<u8> {
    let mut b = header(8, 162, seg, id);
    b.extend_from_slice(&ltp.to_le_bytes());
    b.resize(162, 0);
    b
}

fn instruments(ids: std::ops::Range<u32>) -> Value {
    Value::Array(
        ids.map(|i| json!({ "ExchangeSegment": "NSE_FNO", "SecurityId": i.to_string() }))
            .collect(),
    )
}

const PINNED: &str = r#"[{"ExchangeSegment":"IDX_I","SecurityId":"13"},{"ExchangeSegment":"IDX_I","SecurityId":"25"},{"ExchangeSegment":"IDX_I","SecurityId":"27"},{"ExchangeSegment":"IDX_I","SecurityId":"442"},{"ExchangeSegment":"IDX_I","SecurityId":"21"},{"ExchangeSegment":"IDX_I","SecurityId":"51"},{"ExchangeSegment":"IDX_I","SecurityId":"69"}]"#;

// ── Tests ─────────────────────────────────────────────────────────────────────────────────────

#[tokio::test]
async fn configure_subscribe_ticks_fan_out_and_replay() {
    let mut s = setup().await;
    let mut ticks = s.ticks();
    let mut a = s.browser().await;
    assert_eq!(a.next().await, status(false, Value::Null, Value::Null, 7));

    a.configure(ID1, TOKEN1).await;
    let mut up = s.dhan.conn().await;
    assert_eq!(
        up.path,
        format!("/?version=2&token={TOKEN1}&clientId={ID1}&authType=2")
    );
    // On open: the pinned index feeds (RequestCode 21), then the status.
    assert_eq!(
        up.recv_raw().await,
        format!(r#"{{"RequestCode":21,"InstrumentCount":7,"InstrumentList":{PINNED}}}"#)
    );
    assert_eq!(a.next().await, status(true, Value::Null, Value::Null, 7));

    a.send(json!({ "type": "subscribe", "instruments": [{ "ExchangeSegment": "NSE_FNO", "SecurityId": 35001 }, { "ExchangeSegment": "IDX_I", "SecurityId": "13" }] }))
        .await;
    assert_eq!(
        up.recv_raw().await,
        r#"{"RequestCode":21,"InstrumentCount":1,"InstrumentList":[{"ExchangeSegment":"NSE_FNO","SecurityId":"35001"}]}"#
    );

    // Ticks: Node's exact JSON (timestamp masked), merged per key.
    up.send_bin(ticker(0, 13, 25_123.45, 1_761_021_000));
    assert_eq!(
        a.next().await,
        r#"{"responseCode":2,"exchangeSegment":"IDX_I","securityId":13,"key":"IDX_I:13","symbol":"NIFTY","type":"ticker","ltp":25123.45,"ltt":1761021000,"timestamp":0}"#
    );
    up.send_bin(prev_close(0, 13, 25_000.0));
    assert_eq!(
        a.next().await,
        r#"{"responseCode":6,"exchangeSegment":"IDX_I","securityId":13,"key":"IDX_I:13","symbol":"NIFTY","type":"prevClose","ltp":25123.45,"ltt":1761021000,"timestamp":0,"prevClose":25000,"prevOI":0,"change":123.45,"changePercent":0.49}"#
    );
    // A multi-packet frame: OI + an unknown code (skipped) + a full packet.
    let mut unknown = header(3, 12, 0, 13);
    unknown.extend_from_slice(&[0; 4]);
    up.send_bin([oi(2, 35_001, 5_123_400), unknown, full(2, 35_001, 182.4)].concat());
    assert_eq!(
        a.next().await,
        r#"{"responseCode":5,"exchangeSegment":"NSE_FNO","securityId":35001,"key":"NSE_FNO:35001","symbol":"ID_35001","type":"oi","oi":5123400,"timestamp":0}"#
    );
    let f = a.next_json().await;
    assert_eq!(
        (f["type"].as_str(), f["oi"].as_i64(), f["ltp"].as_f64()),
        (Some("full"), Some(0), Some(182.4))
    );
    assert_eq!(f["depth"].as_array().unwrap().len(), 5);

    // In-process channel: only packets with a price (ticker, full), never OI / prevClose alone.
    let t1 = ticks.recv().await.unwrap();
    assert_eq!(t1["type"], "ticker");
    let t2 = ticks.recv().await.unwrap();
    assert_eq!(
        (t2["type"].as_str(), t2["key"].as_str()),
        (Some("full"), Some("NSE_FNO:35001"))
    );
    assert!(ticks.try_recv().is_err());

    // A second browser: status, then the latest pinned index ticks only (it holds nothing yet).
    let mut b = s.browser().await;
    assert_eq!(b.next().await, status(true, Value::Null, Value::Null, 8));
    assert_eq!(b.next_json().await["key"], "IDX_I:13");
    assert!(b.quiet_for(200).await);
    // Subscribing an instrument that already streams: its latest tick at once, nothing upstream.
    b.send(json!({ "type": "subscribe", "instruments": [{ "ExchangeSegment": "NSE_FNO", "SecurityId": "35001" }] }))
        .await;
    let r = b.next_json().await;
    assert_eq!(
        (r["key"].as_str(), r["type"].as_str()),
        (Some("NSE_FNO:35001"), Some("full"))
    );
    assert!(b.quiet_for(200).await);
    assert!(
        tokio::time::timeout(Duration::from_millis(100), up.inbox.recv())
            .await
            .is_err()
    );
    b.send(json!({ "type": "unsubscribe", "instruments": [{ "ExchangeSegment": "NSE_FNO", "SecurityId": "35001" }] }))
        .await;

    let h = s.health().await;
    assert_eq!(
        h["websocket"],
        json!({ "dhanConnected": true, "zerodhaIndexFeed": { "active": false, "connected": false, "reason": null }, "browserClients": 2, "instrumentsSubscribed": 8, "cachedTicks": 2, "lastDisconnectCode": null })
    );
    assert!(h["upstreams"]["dhan"]["lastSuccess"].is_number());

    // Unsubscribe: after the grace period RequestCode 22 upstream and the last tick is forgotten;
    // pinned keys stay.
    a.send(json!({ "type": "unsubscribe", "instruments": [{ "ExchangeSegment": "NSE_FNO", "SecurityId": "35001" }, { "ExchangeSegment": "IDX_I", "SecurityId": "13" }] }))
        .await;
    assert_eq!(
        up.recv_raw().await,
        r#"{"RequestCode":22,"InstrumentCount":1,"InstrumentList":[{"ExchangeSegment":"NSE_FNO","SecurityId":"35001"}]}"#
    );
    let h = s.health().await;
    assert_eq!(h["websocket"]["cachedTicks"], 1);
    assert_eq!(h["websocket"]["instrumentsSubscribed"], 7);

    // The subscriber leaving releases what only it held (B subscribes, then closes).
    b.send(json!({ "type": "subscribe", "instruments": instruments(1..3) }))
        .await;
    assert_eq!(up.recv().await["InstrumentCount"], 2);
    b.ws.close(None).await.unwrap();
    let rel = up.recv().await;
    assert_eq!(
        (rel["RequestCode"].as_i64(), rel["InstrumentCount"].as_i64()),
        (Some(22), Some(2))
    );
}

#[tokio::test]
async fn reconnect_resubscribes_in_chunks_of_100() {
    let mut s = setup().await;
    let mut a = s.browser().await;
    a.next().await;
    a.configure(ID1, TOKEN1).await;
    let mut up = s.dhan.conn().await;
    assert_eq!(up.recv().await["InstrumentCount"], 7);
    a.send(json!({ "type": "subscribe", "instruments": instruments(1000..1100) }))
        .await;
    a.send(json!({ "type": "subscribe", "instruments": instruments(1100..1150) }))
        .await;
    assert_eq!(up.recv().await["InstrumentCount"], 100);
    assert_eq!(up.recv().await["InstrumentCount"], 50);

    // The feed closes: status goes down, the proxy reconnects (2 s) and resubscribes everything.
    up.close();
    a.until(|v| v["type"] == "status" && v["connected"] == false)
        .await;
    let mut up2 = s.dhan.conn().await;
    let first = up2.recv().await;
    assert_eq!(
        (
            first["RequestCode"].as_i64(),
            first["InstrumentCount"].as_i64()
        ),
        (Some(21), Some(100))
    );
    assert_eq!(
        first["InstrumentList"][0],
        json!({ "ExchangeSegment": "IDX_I", "SecurityId": "13" })
    );
    assert_eq!(up2.recv().await["InstrumentCount"], 57);
    a.until(|v| v["type"] == "status" && v["connected"] == true)
        .await;

    // A dropped TCP connection (no close frame) reconnects too.
    up2.out.send(Out::Drop).unwrap();
    a.until(|v| v["type"] == "status" && v["connected"] == false)
        .await;
    let mut up3 = s.dhan.conn().await;
    assert_eq!(up3.recv().await["InstrumentCount"], 100);

    // A browser (re)connecting gets the status, and the latest tick of what it subscribes. (The
    // owner `a` stays: its leaving would stop the feed, there being no other keys.)
    up3.send_bin(ticker(2, 1000, 10.5, 1));
    a.until(|v| v["key"] == "NSE_FNO:1000").await;
    let mut a2 = s.browser().await;
    let st = a2.next_json().await;
    assert_eq!(
        (st["type"].as_str(), st["connected"].as_bool()),
        (Some("status"), Some(true))
    );
    assert!(a2.quiet_for(200).await);
    a2.send(json!({ "type": "subscribe", "instruments": instruments(1000..1001) }))
        .await;
    assert_eq!(a2.next_json().await["key"], "NSE_FNO:1000");
}

#[tokio::test]
async fn disconnect_codes_back_off_or_halt() {
    let mut s = setup().await;
    let mut a = s.browser().await;
    a.next().await;

    // 805: too many connections → status with the code, then a 2-minute back-off.
    a.configure(ID1, TOKEN1).await;
    let mut up = s.dhan.conn().await;
    up.recv().await;
    a.next().await; // connected
    up.send_bin(disconnect(805));
    assert_eq!(
        a.next().await,
        status(
            true,
            json!(805),
            json!("Too many Dhan feed connections for this account."),
            7
        )
    );
    up.close();
    assert_eq!(
        a.next().await,
        status(
            false,
            json!(805),
            json!("Too many Dhan feed connections for this account."),
            7
        )
    );
    assert!(
        s.dhan.no_conn_for(3000).await,
        "reconnected within the 805 back-off"
    );
    let h = s.health().await;
    assert_eq!(h["websocket"]["lastDisconnectCode"], 805);
    assert_eq!(h["upstreams"]["dhan"]["lastError"], "Feed disconnect 805");

    // New keys reset the back-off and connect at once; 807 halts until different keys arrive.
    a.configure(ID2, TOKEN2).await;
    let mut up = s.dhan.conn().await;
    assert!(up.path.contains(TOKEN2));
    up.recv().await;
    assert_eq!(a.next().await, status(true, Value::Null, Value::Null, 7));
    up.send_bin(disconnect(807));
    assert_eq!(
        a.next().await,
        status(true, json!(807), json!("Dhan access token has expired."), 7)
    );
    up.close();
    a.next().await; // disconnected
    assert!(s.dhan.no_conn_for(2500).await, "reconnected while halted");
    a.configure(ID2, TOKEN2).await; // same keys: still halted
    assert!(s.dhan.no_conn_for(500).await);
    a.configure(ID1, TOKEN1).await; // different keys: connect
    let up = s.dhan.conn().await;
    assert!(up.path.contains(TOKEN1));

    // An unknown code is reported as such and does not halt.
    up.send_bin(disconnect(811));
    let st = a.until(|v| v["disconnectCode"] == 811).await;
    assert_eq!(st["message"], "Dhan disconnect code 811");
}

#[tokio::test]
async fn handshake_429_backs_off_and_unconfigure_stops_the_feed() {
    let mut s = setup().await;
    s.dhan.reject.store(429, Ordering::SeqCst);
    let mut a = s.browser().await;
    a.next().await;
    a.configure(ID1, TOKEN1).await;
    // error + close: one status (still down), no retry for 2 minutes.
    assert_eq!(a.next().await, status(false, Value::Null, Value::Null, 7));
    tokio::time::sleep(Duration::from_millis(2500)).await;
    assert_eq!(s.dhan.attempts(), 1);
    assert_eq!(
        s.health().await["upstreams"]["dhan"]["lastError"],
        "Unexpected server response: 429"
    );
    // Removing the keys stops the feed (status broadcast) and forgets the credentials.
    a.send(json!({ "type": "unconfigure" })).await;
    assert_eq!(a.next().await, status(false, Value::Null, Value::Null, 7));
    s.dhan.reject.store(0, Ordering::SeqCst);
    assert!(s.dhan.no_conn_for(500).await);
}

#[tokio::test]
async fn the_most_recent_configuring_socket_owns_the_feed() {
    let mut s = setup_with(|c| {
        c.dhan_env = Some(proxy_rs::DhanCredentials {
            client_id: ENV_ID.into(),
            access_token: ENV_TOKEN.into(),
        })
    })
    .await;
    // Start-up connects with the .env keys, as Node does.
    let up = s.dhan.conn().await;
    assert!(
        up.path.contains(ENV_TOKEN) && up.path.contains(ENV_ID),
        "{}",
        up.path
    );
    let mut watcher = s.browser().await;
    watcher
        .until(|v| v["type"] == "status" && v["connected"] == true)
        .await;

    let mut a = s.browser().await;
    a.configure(ID1, TOKEN1).await;
    assert!(s.dhan.conn().await.path.contains(TOKEN1));
    let mut b = s.browser().await;
    b.configure(ID2, TOKEN2).await;
    assert!(s.dhan.conn().await.path.contains(TOKEN2));
    // A re-configuring with its own keys becomes the most recent owner again.
    a.configure(ID1, TOKEN1).await;
    assert!(s.dhan.conn().await.path.contains(TOKEN1));
    // A leaves → B's keys; B leaves → the .env keys.
    a.ws.close(None).await.unwrap();
    assert!(s.dhan.conn().await.path.contains(TOKEN2));
    b.ws.close(None).await.unwrap();
    assert!(s.dhan.conn().await.path.contains(ENV_TOKEN));
    // A socket that does not own the feed leaving changes nothing.
    let mut c = s.browser().await;
    c.configure(ID1, TOKEN1).await;
    assert!(s.dhan.conn().await.path.contains(TOKEN1));
    let mut d = s.browser().await;
    d.configure(ID2, TOKEN2).await;
    assert!(s.dhan.conn().await.path.contains(TOKEN2));
    c.ws.close(None).await.unwrap();
    assert!(s.dhan.no_conn_for(500).await);
    drop(watcher);
}

#[tokio::test]
async fn without_any_keys_the_last_owner_leaving_stops_the_feed() {
    let mut s = setup().await;
    let mut watcher = s.browser().await;
    watcher.next().await;
    let mut a = s.browser().await;
    a.configure(ID1, TOKEN1).await;
    let mut up = s.dhan.conn().await;
    up.recv().await;
    watcher.until(|v| v["connected"] == true).await;
    a.ws.close(None).await.unwrap();
    assert_eq!(
        watcher.next().await,
        status(false, Value::Null, Value::Null, 7)
    );
    // The proxy closed the upstream and does not reconnect.
    assert!(tokio::time::timeout(T, up.inbox.recv())
        .await
        .unwrap()
        .is_none());
    assert!(s.dhan.no_conn_for(2500).await);
}

/// `{"retryAfterMs":<n>}` → `0` after checking it is within the 10 s window.
fn mask_retry(text: &str) -> String {
    let re = regex::Regex::new(r#""retryAfterMs":(\d+)"#).unwrap();
    for c in re.captures_iter(text) {
        let ms: u64 = c[1].parse().unwrap();
        assert!(ms <= 10_000, "retryAfterMs {ms}");
    }
    re.replace_all(text, r#""retryAfterMs":0"#).into_owned()
}

const RATE_LIMITED_CONTROL: &str = r#"{"type":"error","code":"RATE_LIMITED","message":"Too many subscribe/unsubscribe messages: at most 120 per 10 s per connection","op":"subscribe","retryAfterMs":0}"#;
const RATE_LIMITED_OTHER: &str = r#"{"type":"error","code":"RATE_LIMITED","message":"Too many messages: at most 30 per 10 s per connection","op":null,"retryAfterMs":0}"#;

#[tokio::test]
async fn budgets_answer_rate_limited_frames() {
    let s = setup().await;
    let mut a = s.browser().await;
    a.next().await;
    // subscribe / unsubscribe: 120 a window, then explicit RATE_LIMITED answers.
    for _ in 0..125 {
        a.send(json!({ "type": "subscribe", "instruments": [] }))
            .await;
    }
    for _ in 0..120 {
        assert_eq!(
            a.next().await,
            r#"{"type":"error","message":"instruments must be an array of 1-100 items"}"#
        );
    }
    for _ in 0..5 {
        assert_eq!(mask_retry(&a.next().await), RATE_LIMITED_CONTROL);
    }
    assert!(a.quiet_for(300).await);
    // Other messages have their own budget of 30, untouched by the subscribes.
    for _ in 0..32 {
        a.send(json!({ "type": "configure", "clientId": "x" }))
            .await;
    }
    for _ in 0..30 {
        assert_eq!(
            a.next().await,
            r#"{"type":"error","message":"configure needs clientId and accessToken"}"#
        );
    }
    for _ in 0..2 {
        assert_eq!(mask_retry(&a.next().await), RATE_LIMITED_OTHER);
    }
    // At most 30 RATE_LIMITED answers a window (5 + 2 so far): a flood past that is ignored.
    for _ in 0..40 {
        a.ws.send(Message::Text("not json".into())).await.unwrap();
    }
    for _ in 0..23 {
        assert_eq!(mask_retry(&a.next().await), RATE_LIMITED_OTHER);
    }
    assert!(a.quiet_for(500).await);

    // Non-JSON, primitives and arrays are ignored silently within the budget (but counted).
    let s2 = setup().await;
    let mut b = s2.browser().await;
    b.next().await;
    for m in ["not json", "42", "null", "[1,2]", r#"{"type":"nope"}"#] {
        b.ws.send(Message::Text(m.into())).await.unwrap();
    }
    assert!(b.quiet_for(300).await);
}

#[tokio::test]
async fn at_most_1000_instruments_per_socket() {
    let s = setup().await;
    let mut a = s.browser().await;
    a.next().await;
    for k in 0..10 {
        a.send(json!({ "type": "subscribe", "instruments": instruments(k * 100..k * 100 + 100) }))
            .await;
    }
    // Re-subscribing held instruments is fine; one more is not.
    a.send(json!({ "type": "subscribe", "instruments": instruments(0..100) }))
        .await;
    assert!(a.quiet_for(300).await);
    a.send(json!({ "type": "subscribe", "instruments": instruments(950..1001) }))
        .await;
    assert_eq!(
        a.next().await,
        r#"{"type":"error","code":"TOO_MANY_INSTRUMENTS","message":"At most 1000 instruments per connection; unsubscribe some first"}"#
    );
    assert_eq!(s.health().await["websocket"]["instrumentsSubscribed"], 1007);
    // After an unsubscribe there is room again.
    a.send(json!({ "type": "unsubscribe", "instruments": instruments(0..1) }))
        .await;
    a.send(json!({ "type": "subscribe", "instruments": instruments(1000..1001) }))
        .await;
    assert!(a.quiet_for(300).await);
}

#[tokio::test]
async fn ticks_reach_only_their_subscribers_and_releases_wait_out_the_grace_period() {
    let mut s = setup().await;
    let mut a = s.browser().await;
    let mut b = s.browser().await;
    a.next().await;
    b.next().await;
    a.configure(ID1, TOKEN1).await;
    let mut up = s.dhan.conn().await;
    assert_eq!(up.recv().await["InstrumentCount"], 7);
    a.next().await;
    b.next().await;
    let nse = |id: u32| json!({ "ExchangeSegment": "NSE_FNO", "SecurityId": id.to_string() });
    a.send(json!({ "type": "subscribe", "instruments": [nse(1), nse(2)] }))
        .await;
    assert_eq!(up.recv().await["InstrumentCount"], 2);
    b.send(json!({ "type": "subscribe", "instruments": [nse(2), nse(3)] }))
        .await;
    let sub = up.recv().await;
    assert_eq!(sub["InstrumentList"], json!([nse(3)]));

    for id in [1, 2, 3] {
        up.send_bin(ticker(2, id, id as f32, 1));
    }
    up.send_bin(ticker(0, 13, 25_000.5, 1)); // pinned: everyone
    let keys = |v: Vec<Value>| -> Vec<String> {
        v.iter()
            .map(|m| m["key"].as_str().unwrap_or("").to_string())
            .collect()
    };
    let mut got_a = Vec::new();
    let mut got_b = Vec::new();
    for _ in 0..3 {
        got_a.push(a.next_json().await);
        got_b.push(b.next_json().await);
    }
    assert_eq!(keys(got_a), ["NSE_FNO:1", "NSE_FNO:2", "IDX_I:13"]);
    assert_eq!(keys(got_b), ["NSE_FNO:2", "NSE_FNO:3", "IDX_I:13"]);
    assert!(a.quiet_for(150).await);

    // b leaves 3 and comes back within the grace period: no RequestCode 22 / 21 churn, and the
    // latest tick at once.
    b.send(json!({ "type": "unsubscribe", "instruments": [nse(3)] }))
        .await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    up.send_bin(ticker(2, 3, 3.5, 2)); // nobody holds 3 now: kept, sent to nobody
    assert!(b.quiet_for(100).await);
    b.send(json!({ "type": "subscribe", "instruments": [nse(3)] }))
        .await;
    let r = b.next_json().await;
    assert_eq!(
        (r["key"].as_str(), r["ltp"].as_f64()),
        (Some("NSE_FNO:3"), Some(3.5))
    );
    assert!(
        tokio::time::timeout(Duration::from_millis(GRACE_MS + 300), up.inbox.recv())
            .await
            .is_err(),
        "no upstream churn"
    );

    // Released for good: RequestCode 22 only after the grace period.
    let t0 = std::time::Instant::now();
    b.send(json!({ "type": "unsubscribe", "instruments": [nse(3)] }))
        .await;
    let rel = up.recv().await;
    assert!(t0.elapsed() >= Duration::from_millis(GRACE_MS - 50));
    assert_eq!(
        js_compact(&rel),
        r#"{"RequestCode":22,"InstrumentCount":1,"InstrumentList":[{"ExchangeSegment":"NSE_FNO","SecurityId":"3"}]}"#
    );
    assert_eq!(s.health().await["websocket"]["cachedTicks"], 3);

    // A socket closing releases its instruments the same way (2 is still a's).
    b.send(json!({ "type": "subscribe", "instruments": [nse(4)] }))
        .await;
    assert_eq!(up.recv().await["InstrumentList"], json!([nse(4)]));
    b.ws.close(None).await.unwrap();
    let rel = up.recv().await;
    assert_eq!(
        (rel["RequestCode"].as_i64(), &rel["InstrumentList"]),
        (Some(22), &json!([nse(4)]))
    );
}

fn js_compact(v: &Value) -> String {
    v.to_string()
}

#[tokio::test]
async fn a_stalled_browser_is_cut_off_at_4_mb() {
    let mut s = setup().await;
    // The stalled client: a small receive buffer, and it never reads.
    let sock = tokio::net::TcpSocket::new_v4().unwrap();
    sock.set_recv_buffer_size(4096).unwrap();
    let tcp = sock.connect(s.addr).await.unwrap();
    let (mut stalled, _) =
        tokio_tungstenite::client_async(format!("ws://{}/ws", s.addr), MaybeTlsStream::Plain(tcp))
            .await
            .unwrap();
    let mut a = s.browser().await;
    // Both hold the instruments the frames below carry (ticks go only to their subscribers).
    for k in 0..4 {
        let sub = json!({ "type": "subscribe", "instruments": instruments(40_000 + k * 100..40_100 + k * 100) });
        stalled
            .send(Message::Text(sub.to_string().into()))
            .await
            .unwrap();
        a.send(sub).await;
    }
    a.configure(ID1, TOKEN1).await;
    let mut up = s.dhan.conn().await;
    up.recv().await;
    // A healthy client keeps reading in the background.
    let reader = tokio::spawn(async move {
        let mut n = 0usize;
        while let Ok(Some(Ok(_))) = tokio::time::timeout(Duration::from_secs(10), a.ws.next()).await
        {
            n += 1;
        }
        n
    });
    assert_eq!(s.health().await["websocket"]["browserClients"], 2);
    let frame: Vec<u8> = (0..400).flat_map(|i| full(2, 40_000 + i, 100.5)).collect();
    let mut cut = false;
    for _ in 0..200 {
        up.send_bin(frame.clone());
        tokio::time::sleep(Duration::from_millis(20)).await;
        if s.health().await["websocket"]["browserClients"] == 1 {
            cut = true;
            break;
        }
    }
    assert!(cut, "the stalled client was never cut off");
    up.send_bin(ticker(0, 13, 1.0, 1));
    tokio::time::sleep(Duration::from_millis(300)).await;
    drop(up);
    let received = reader.await.unwrap();
    assert!(received > 1000, "healthy client received {received}");
}

const KITE_KEY: &str = "fakekey01";
const KITE_TOKEN: &str = "faketoken01";

fn kite_index_frame(token: u32, ltp: i32, close: i32) -> Vec<u8> {
    let mut p = vec![0u8; 28];
    p[0..4].copy_from_slice(&token.to_be_bytes());
    for (v, o) in [
        (ltp, 4),
        (ltp + 500, 8),
        (ltp - 500, 12),
        (close + 100, 16),
        (close, 20),
    ] {
        p[o..o + 4].copy_from_slice(&v.to_be_bytes());
    }
    let mut f = 1i16.to_be_bytes().to_vec();
    f.extend_from_slice(&28i16.to_be_bytes());
    f.extend_from_slice(&p);
    f
}

#[tokio::test]
async fn zerodha_index_relay() {
    let mut s = setup().await;
    let mut ticks = s.ticks();
    let mut a = s.browser().await;
    a.next().await;
    a.send(json!({ "type": "configure", "broker": "zerodha", "apiKey": KITE_KEY, "accessToken": KITE_TOKEN }))
        .await;
    assert_eq!(
        a.next().await,
        r#"{"type":"status","connected":false,"dhanConnected":false,"zerodhaConnected":false,"zerodhaMessage":"Looking up Zerodha index tokens…","disconnectCode":null,"message":null,"instrumentCount":7}"#
    );
    let mut kc = s.kite.conn().await;
    assert_eq!(
        kc.path,
        format!("/?api_key={KITE_KEY}&access_token={KITE_TOKEN}")
    );
    assert_eq!(
        *s.kite_auth.lock().unwrap(),
        vec![
            format!("NSE token {KITE_KEY}:{KITE_TOKEN} v3"),
            format!("BSE token {KITE_KEY}:{KITE_TOKEN} v3")
        ]
    );
    // Full-mode subscription of the resolved index tokens, in Node's order.
    assert_eq!(
        kc.recv_raw().await,
        r#"{"a":"subscribe","v":[256265,260105,265,264969]}"#
    );
    assert_eq!(
        kc.recv_raw().await,
        r#"{"a":"mode","v":["full",[256265,260105,265,264969]]}"#
    );
    let st = a.next_json().await;
    assert_eq!(
        (
            st["zerodhaConnected"].as_bool(),
            st["zerodhaMessage"].is_null()
        ),
        (Some(true), true)
    );
    assert_eq!(st["connected"], false);

    // An index tick, re-keyed to the Dhan index key.
    kc.send_bin(kite_index_frame(260_105, 5_600_000, 5_500_000));
    assert_eq!(
        a.next().await,
        r#"{"type":"quote","source":"zerodha","exchangeSegment":"IDX_I","securityId":25,"key":"IDX_I:25","symbol":"BANKNIFTY","ltp":56000,"timestamp":0,"open":55001,"high":56005,"low":55995,"close":55000,"prevClose":55000,"change":1000,"changePercent":1.82}"#
    );
    // A heartbeat and an unknown token produce nothing.
    kc.send_bin(vec![0]);
    kc.send_bin(kite_index_frame(999, 1, 1));
    assert!(a.quiet_for(300).await);
    // Zerodha ticks never reach the in-process Dhan channel, nor latestTicks.
    assert!(ticks.try_recv().is_err());
    let h = s.health().await;
    assert_eq!(
        h["websocket"]["zerodhaIndexFeed"],
        json!({ "active": true, "connected": true, "reason": null })
    );
    assert_eq!(h["websocket"]["cachedTicks"], 0);

    // A new browser gets the Zerodha tick in its replay.
    let mut b = s.browser().await;
    assert_eq!(b.next_json().await["zerodhaConnected"], true);
    assert_eq!(b.next_json().await["source"], "zerodha");

    // Dhan keys take over: the relay stops (status) and its socket is closed.
    a.configure(ID1, TOKEN1).await;
    let st = a.next_json().await;
    assert_eq!(
        (
            st["zerodhaConnected"].as_bool(),
            st["zerodhaMessage"].is_null()
        ),
        (Some(false), true)
    );
    assert!(tokio::time::timeout(T, kc.inbox.recv())
        .await
        .unwrap()
        .is_none());
    let mut up = s.dhan.conn().await;
    up.recv().await;
    a.until(|v| v["connected"] == true).await;
    // Dhan keys removed: Zerodha resumes (the dump is cached for the day).
    a.send(json!({ "type": "unconfigure" })).await;
    let mut kc2 = s.kite.conn().await;
    assert_eq!(kc2.recv().await["a"], "subscribe");
    assert_eq!(s.kite_auth.lock().unwrap().len(), 2);
    // The Kite feed drops: "reconnecting" status, then it reconnects and resubscribes.
    kc2.close();
    let st = a
        .until(|v| v["zerodhaMessage"] == "Zerodha feed disconnected; reconnecting.")
        .await;
    assert_eq!(st["zerodhaConnected"], false);
    let mut kc3 = s.kite.conn().await;
    assert_eq!(kc3.recv().await["a"], "subscribe");
    // Zerodha keys removed: relay stops.
    a.send(json!({ "type": "unconfigure", "broker": "zerodha" }))
        .await;
    a.until(|v| {
        v["type"] == "status" && v["zerodhaMessage"].is_null() && v["zerodhaConnected"] == false
    })
    .await;
    assert_eq!(
        s.health().await["websocket"]["zerodhaIndexFeed"]["active"],
        false
    );
}

#[tokio::test]
async fn zerodha_refused_handshake_and_empty_lookup() {
    let s = setup().await;
    s.kite.reject.store(403, Ordering::SeqCst);
    let mut a = s.browser().await;
    a.next().await;
    a.send(json!({ "type": "configure", "broker": "zerodha", "apiKey": KITE_KEY, "accessToken": KITE_TOKEN }))
        .await;
    let st = a
        .until(|v| {
            v["zerodhaMessage"]
                .as_str()
                .is_some_and(|m| m.contains("refused"))
        })
        .await;
    assert_eq!(
        st["zerodhaMessage"],
        "Zerodha refused the feed (HTTP 403). Generate a fresh access token."
    );
    tokio::time::sleep(Duration::from_millis(1500)).await;
    assert_eq!(s.kite.attempts(), 1, "retried after a refused handshake");

    // No index rows (the dump endpoint is not there): explained, no feed.
    let mut s = setup_with(|c| c.upstreams.kite_api_base = "http://127.0.0.1:9".into()).await;
    let mut a = s.browser().await;
    a.next().await;
    a.send(json!({ "type": "configure", "broker": "zerodha", "apiKey": KITE_KEY, "accessToken": KITE_TOKEN }))
        .await;
    let st = a
        .until(|v| {
            v["zerodhaMessage"]
                .as_str()
                .is_some_and(|m| m.contains("no index"))
        })
        .await;
    assert_eq!(
        st["zerodhaMessage"],
        "Zerodha returned no index instruments. Check the API key and access token."
    );
    assert!(s.kite.no_conn_for(300).await);
}

#[tokio::test]
async fn upgrade_gate() {
    let s = setup().await;
    let url = format!("ws://{}/ws", s.addr);
    let with = |k: &'static str, v: &str, u: &str| {
        let mut r =
            tokio_tungstenite::tungstenite::client::IntoClientRequest::into_client_request(u)
                .unwrap();
        r.headers_mut().insert(k, v.parse().unwrap());
        r
    };
    for req in [
        with("Origin", "https://evil.example", &url),
        with("Host", "evil.example", &url),
        with("Origin", "null", &url),
        with(
            "Origin",
            "tauri://localhost",
            &format!("ws://{}/wsx", s.addr),
        ),
    ] {
        let err = tokio_tungstenite::connect_async(req).await.unwrap_err();
        assert!(err.to_string().contains("403"), "{err}");
    }
    // Allowed origins (and a query string on /ws) are accepted.
    for o in ["tauri://localhost", "http://localhost:5173"] {
        let (mut ws, _) =
            tokio_tungstenite::connect_async(with("Origin", o, &format!("{url}?v=1")))
                .await
                .unwrap();
        assert!(matches!(ws.next().await, Some(Ok(Message::Text(_)))));
    }
}

#[tokio::test]
async fn a_leaving_dhan_owner_with_zerodha_keys_does_not_restart_the_lookup() {
    let mut s = setup().await;
    let mut watcher = s.browser().await;
    watcher.next().await;
    let mut a = s.browser().await;
    a.send(json!({ "type": "configure", "broker": "zerodha", "apiKey": KITE_KEY, "accessToken": KITE_TOKEN }))
        .await;
    let mut kc = s.kite.conn().await;
    // Dhan keys take over: the relay stops and its socket closes.
    a.configure(ID1, TOKEN1).await;
    // (subscribe + mode were sent on open; then the proxy closes the Kite socket.)
    while tokio::time::timeout(T, kc.inbox.recv())
        .await
        .unwrap()
        .is_some()
    {}
    let mut up = s.dhan.conn().await;
    up.recv().await;
    watcher
        .until(|v| v["type"] == "status" && v["connected"] == true)
        .await;
    // The owner leaves: the feed stops with one status; no Zerodha lookup starts and stops again.
    a.ws.close(None).await.unwrap();
    let mut after = Vec::new();
    while let Ok(m) = tokio::time::timeout(Duration::from_millis(500), watcher.next()).await {
        after.push(m);
    }
    assert_eq!(after, vec![status(false, Value::Null, Value::Null, 7)]);
    assert!(s.kite.no_conn_for(300).await);
    assert_eq!(
        s.health().await["websocket"]["zerodhaIndexFeed"]["active"],
        false
    );
}
