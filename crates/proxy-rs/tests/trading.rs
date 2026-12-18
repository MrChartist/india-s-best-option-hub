//! Trading on `/api/dhan-proxy`: `serve()` with `Config::trading` against a local mock of the Dhan
//! order / portfolio API, the scrip master and the live feed. Nothing here can reach a real broker:
//! every upstream is 127.0.0.1 and every key is an obvious fake.

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{header, StatusCode};
use axum::response::Response;
use axum::Router;
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};
use tokio_tungstenite::tungstenite::Message;

const FIX: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures");
const ID: &str = "FAKETRADE01";
const TOKEN: &str = "fake.trade.token.not-a-secret-01";
/// Tuesday 2025-10-21 11:00 IST (market open).
const OPEN: i64 = 1_761_024_600_000;
/// Saturday 2025-10-25 11:00 IST.
const WEEKEND: i64 = OPEN + 4 * 86_400_000;
const JSON_CT: (&str, &str) = ("Content-Type", "application/json");

// ── Mock Dhan API ─────────────────────────────────────────────────────────────────────────────

#[derive(Default)]
struct Mock {
    /// (method, path after /dhan, client-id header, body).
    calls: Mutex<Vec<(String, String, String, Value)>>,
    /// The open order book GET /orders answers with.
    orders: Mutex<Vec<Value>>,
    /// The position book GET /positions answers with (a panic close removes the position).
    positions: Mutex<Vec<Value>>,
    next_order: Mutex<u32>,
}

impl Mock {
    fn calls(&self, method: &str, prefix: &str) -> Vec<(String, Value)> {
        self.calls
            .lock()
            .unwrap()
            .iter()
            .filter(|(m, p, _, _)| m == method && p.starts_with(prefix))
            .map(|(_, p, _, b)| (p.clone(), b.clone()))
            .collect()
    }
    fn order_posts(&self) -> Vec<Value> {
        self.calls("POST", "/orders")
            .into_iter()
            .map(|(_, b)| b)
            .collect()
    }
}

fn reply(status: u16, body: impl Into<Body>) -> Response {
    let mut r = Response::new(body.into());
    *r.status_mut() = StatusCode::from_u16(status).unwrap();
    r.headers_mut()
        .insert(header::CONTENT_TYPE, "application/json".parse().unwrap());
    r
}

async fn mock_handler(State(m): State<Arc<Mock>>, req: Request) -> Response {
    let method = req.method().to_string();
    let path = req.uri().path().to_string();
    let client = req
        .headers()
        .get("client-id")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let bytes = axum::body::to_bytes(req.into_body(), 1 << 20)
        .await
        .unwrap();
    if path == "/dhanimg/api-data/api-scrip-master.csv" {
        return reply(
            200,
            std::fs::read(format!("{FIX}/dhan_scrip_master.csv")).unwrap(),
        );
    }
    let Some(api) = path.strip_prefix("/dhan") else {
        return reply(404, "no route");
    };
    let body: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    m.calls
        .lock()
        .unwrap()
        .push((method.clone(), api.to_string(), client, body.clone()));
    let seg = |i: usize| api.split('/').nth(i).unwrap_or("").to_string();
    match (method.as_str(), api) {
        ("POST", "/orders") => {
            if body["securityId"] == "2885" {
                return reply(
                    400,
                    r#"{"errorType":"Order_Error","errorCode":"DH-906","errorMessage":"Insufficient margin for this order"}"#,
                );
            }
            if let Some(c) = body["correlationId"]
                .as_str()
                .filter(|c| c.starts_with("panic-"))
            {
                let sid = body["securityId"].as_str().unwrap_or("").to_string();
                if sid == "35003" {
                    return reply(
                        400,
                        r#"{"errorMessage":"Order rejected: market is closed"}"#,
                    );
                }
                let _ = c;
                m.positions
                    .lock()
                    .unwrap()
                    .retain(|p| p["securityId"].as_str() != Some(sid.as_str()));
            }
            let n = {
                let mut n = m.next_order.lock().unwrap();
                *n += 1;
                *n
            };
            reply(
                200,
                format!(r#"{{"orderId":"OID-{n}","orderStatus":"TRANSIT"}}"#),
            )
        }
        ("GET", "/orders") => reply(
            200,
            Value::Array(m.orders.lock().unwrap().clone()).to_string(),
        ),
        ("GET", p) if p.starts_with("/orders/") => reply(
            200,
            json!({ "orderId": seg(2), "orderStatus": "TRADED" }).to_string(),
        ),
        ("DELETE", p) if p.starts_with("/orders/") => {
            let id = seg(2);
            if id == "STUCK" {
                return reply(400, r#"{"errorMessage":"Order already traded"}"#);
            }
            m.orders
                .lock()
                .unwrap()
                .retain(|o| o["orderId"].as_str() != Some(id.as_str()));
            reply(
                200,
                json!({ "orderId": id, "orderStatus": "CANCELLED" }).to_string(),
            )
        }
        ("PUT", p) if p.starts_with("/orders/") => reply(
            200,
            json!({ "orderId": seg(2), "orderStatus": "TRANSIT", "echo": body }).to_string(),
        ),
        ("GET", "/positions") => reply(
            200,
            Value::Array(m.positions.lock().unwrap().clone()).to_string(),
        ),
        ("GET", "/holdings") => reply(200, r#"[{"tradingSymbol":"RELIANCE","totalQty":5}]"#),
        ("GET", "/fundlimit") => reply(200, r#"{"availabelBalance":100000.5}"#),
        ("GET", "/trades") => reply(200, r#"[]"#),
        ("GET", p) if p.starts_with("/trades/") => {
            reply(200, json!([{ "orderId": seg(2) }]).to_string())
        }
        // Dhan's margin calculator (same answers as tests/parity/mock-upstream.mjs).
        ("POST", "/margincalculator") => {
            if body["securityId"] == "2885" {
                return reply(
                    400,
                    r#"{"errorType":"Order_Error","errorCode":"DH-905","errorMessage":"Margin not available for this segment"}"#,
                );
            }
            let q = body["quantity"].as_f64().unwrap_or(0.0);
            let price = body["price"].as_f64().unwrap_or(0.0);
            let sell = body["transactionType"] == "SELL";
            let (span, exposure) = if sell {
                (80.0 * q, 20.0 * q)
            } else {
                (0.0, 0.0)
            };
            let total = span + exposure + if sell { 0.0 } else { q * price };
            reply(
                200,
                json!({ "totalMargin": total, "spanMargin": span, "exposureMargin": exposure, "availableBalance": 250000.5, "variableMargin": 0, "insufficientBalance": 0 }).to_string(),
            )
        }
        ("POST", "/margincalculator/multi") => {
            let scripts = body["scripList"].as_array().cloned().unwrap_or_default();
            if scripts.iter().any(|s| s["securityId"] == "8001") {
                return reply(500, r#"{"errorMessage":"basket margin unavailable"}"#);
            }
            if scripts.len() > 2 {
                reply(
                    200,
                    r#"{"total_margin":"42,000.50","span_margin":"30000.00","exposure_margin":"12000.50","hedge_benefit":"1500.25"}"#,
                )
            } else {
                reply(
                    200,
                    r#"{"total_margin":"9,000.00","span_margin":"7000.00","exposure_margin":"2000.00"}"#,
                )
            }
        }
        ("POST", "/optionchain/expirylist") => reply(
            200,
            r#"{"data":["2025-11-04","2025-10-28","2025-11-25"],"status":"success"}"#,
        ),
        ("POST", "/optionchain") => {
            if body["Expiry"] == "2025-11-25" {
                reply(
                    200,
                    r#"{"data":{"last_price":1,"oc":{}},"status":"success"}"#,
                )
            } else {
                reply(
                    200,
                    std::fs::read(format!("{FIX}/dhan_option_chain.json")).unwrap(),
                )
            }
        }
        _ => reply(404, r#"{"errorCode":"DH-404","errorMessage":"no route"}"#),
    }
}

async fn start_mock() -> (String, Arc<Mock>) {
    let mock = Arc::new(Mock::default());
    let app = Router::new()
        .fallback(mock_handler)
        .with_state(mock.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (format!("http://{addr}"), mock)
}

/// A mock Dhan live feed: every accepted connection gets the frames sent on the returned channel.
async fn mock_feed() -> (String, Arc<Mutex<Vec<UnboundedSender<Vec<u8>>>>>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}", listener.local_addr().unwrap());
    let conns: Arc<Mutex<Vec<UnboundedSender<Vec<u8>>>>> = Arc::default();
    let c2 = conns.clone();
    tokio::spawn(async move {
        while let Ok((tcp, _)) = listener.accept().await {
            let c3 = c2.clone();
            tokio::spawn(async move {
                let Ok(mut ws) = tokio_tungstenite::accept_async(tcp).await else {
                    return;
                };
                let (tx, mut rx) = unbounded_channel::<Vec<u8>>();
                c3.lock().unwrap().push(tx);
                loop {
                    tokio::select! {
                        f = rx.recv() => match f {
                            Some(b) => { if ws.send(Message::Binary(b.into())).await.is_err() { break; } }
                            None => break,
                        },
                        m = ws.next() => if !matches!(m, Some(Ok(_))) { break },
                    }
                }
            });
        }
    });
    (url, conns)
}

/// A Dhan ticker packet (code 2): segment byte, security id, float32 LTP, int32 LTT.
fn ticker(seg: u8, id: u32, ltp: f32) -> Vec<u8> {
    let mut b = vec![2u8];
    b.extend_from_slice(&16u16.to_le_bytes());
    b.push(seg);
    b.extend_from_slice(&id.to_le_bytes());
    b.extend_from_slice(&ltp.to_le_bytes());
    b.extend_from_slice(&1_761_021_000i32.to_le_bytes());
    b
}

// ── Proxy under test ──────────────────────────────────────────────────────────────────────────

struct Proxy {
    base: String,
    mock: Arc<Mock>,
    dir: PathBuf,
    feed: Arc<Mutex<Vec<UnboundedSender<Vec<u8>>>>>,
    handle: Option<proxy_rs::ServerHandle>,
}

impl Drop for Proxy {
    fn drop(&mut self) {
        if let Some(h) = self.handle.take() {
            h.shutdown();
        }
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn temp_dir(tag: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!(
        "proxy-rs-trading-{tag}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&d).unwrap();
    d
}

async fn start_with(tag: &str, f: impl FnOnce(&mut proxy_rs::Config)) -> Proxy {
    let (mock_base, mock) = start_mock().await;
    let (feed_url, feed) = mock_feed().await;
    let dir = temp_dir(tag);
    let mut cfg = proxy_rs::Config {
        port: 0,
        warm_nse_session: false,
        upstreams: proxy_rs::Upstreams {
            nse_base: format!("{mock_base}/nse"),
            nse_archives_base: format!("{mock_base}/arch"),
            yahoo_base: format!("{mock_base}/yahoo"),
            dhan_base: format!("{mock_base}/dhan"),
            dhan_images_base: format!("{mock_base}/dhanimg"),
            dhan_feed_url: feed_url.clone(),
            kite_ws_url: feed_url,
            kite_api_base: format!("{mock_base}/kite"),
        },
        trading: true,
        trading_dir: Some(dir.clone()),
        trading_test_clock_ms: Some(OPEN),
        ..Default::default()
    };
    f(&mut cfg);
    let handle = proxy_rs::serve(cfg).await.unwrap();
    Proxy {
        base: format!("http://{}", handle.addr),
        mock,
        dir,
        feed,
        handle: Some(handle),
    }
}

async fn start(tag: &str) -> Proxy {
    start_with(tag, |_| {}).await
}

struct Got {
    status: u16,
    text: String,
}

impl Got {
    fn json(&self) -> Value {
        serde_json::from_str(&self.text).unwrap_or_else(|e| panic!("not JSON ({e}): {}", self.text))
    }
}

async fn send(
    p: &Proxy,
    method: &str,
    path: &str,
    headers: &[(&str, &str)],
    body: Option<String>,
) -> Got {
    let client = reqwest::Client::builder().no_proxy().build().unwrap();
    let mut r = client.request(method.parse().unwrap(), format!("{}{path}", p.base));
    for (k, v) in headers {
        r = r.header(*k, *v);
    }
    if let Some(b) = body {
        r = r.body(b);
    }
    let res = r.send().await.unwrap();
    Got {
        status: res.status().as_u16(),
        text: res.text().await.unwrap(),
    }
}

const KEYS: [(&str, &str); 2] = [("x-dhan-client-id", ID), ("x-dhan-access-token", TOKEN)];

/// GET a trading endpoint with the fake keys.
async fn tget(p: &Proxy, query: &str) -> Got {
    send(
        p,
        "GET",
        &format!("/api/dhan-proxy?endpoint={query}"),
        &KEYS,
        None,
    )
    .await
}

/// POST a trading endpoint with the fake keys and a JSON body.
async fn tpost(p: &Proxy, query: &str, body: Value) -> Got {
    send(
        p,
        "POST",
        &format!("/api/dhan-proxy?endpoint={query}"),
        &[KEYS[0], KEYS[1], JSON_CT],
        Some(body.to_string()),
    )
    .await
}

fn err_body(code: &str, msg: &str) -> String {
    json!({ "status": "error", "error": msg, "message": msg, "code": code }).to_string()
}

fn audit_lines(p: &Proxy) -> Vec<Value> {
    let mut out = Vec::new();
    if let Ok(rd) = std::fs::read_dir(p.dir.join("audit")) {
        for e in rd.flatten() {
            for l in std::fs::read_to_string(e.path()).unwrap().lines() {
                out.push(serde_json::from_str(l).unwrap());
            }
        }
    }
    out.sort_by_key(|v: &Value| v["ts"].as_i64().unwrap_or(0));
    out
}

fn order(extra: Value) -> Value {
    let mut o = json!({ "securityId": "35001", "exchangeSegment": "NSE_FNO", "transactionType": "BUY", "lots": 2, "orderType": "MARKET", "lotSize": 25, "liveArmed": true });
    for (k, v) in extra.as_object().unwrap() {
        o[k] = v.clone();
    }
    o
}

// ── Tests ─────────────────────────────────────────────────────────────────────────────────────

#[tokio::test]
async fn trading_needs_a_directory_and_is_off_by_default() {
    let cfg = proxy_rs::Config {
        port: 0,
        warm_nse_session: false,
        trading: true,
        ..Default::default()
    };
    let e = proxy_rs::serve(cfg).await.err().expect("refused");
    assert!(e.to_string().contains("trading_dir"), "{e}");
    assert!(!proxy_rs::Config::default().trading);
}

#[tokio::test]
async fn admission_body_and_credential_rules() {
    let p = start("admission").await;
    // Method rules first.
    let g = send(
        &p,
        "GET",
        "/api/dhan-proxy?endpoint=place-order",
        &KEYS,
        None,
    )
    .await;
    assert_eq!(g.status, 405);
    // Body rules (before credentials and before any lock or guard check).
    let url = "/api/dhan-proxy?endpoint=cancel-order";
    let g = send(&p, "POST", url, &KEYS, Some("{}".into())).await;
    assert_eq!(g.status, 415);
    assert_eq!(
        g.text,
        err_body(
            "UNSUPPORTED_MEDIA_TYPE",
            "Send a JSON body (Content-Type: application/json)"
        )
    );
    let g = send(
        &p,
        "POST",
        url,
        &[("Content-Type", "text/plain")],
        Some("{}".into()),
    )
    .await;
    assert_eq!(g.status, 415);
    let big = format!("{{\"x\":\"{}\"}}", "a".repeat(70_000));
    let g = send(&p, "POST", url, &[JSON_CT], Some(big)).await;
    assert_eq!(g.status, 413);
    assert_eq!(g.text, err_body("BODY_TOO_LARGE", "Request body too large"));
    for bad in ["[1]", "null", "{oops", "\"s\"", " "] {
        let g = send(
            &p,
            "POST",
            url,
            &[JSON_CT, KEYS[0], KEYS[1]],
            Some(bad.into()),
        )
        .await;
        assert_eq!(g.status, 400, "{bad}");
        assert_eq!(g.text, err_body("BAD_JSON", "Invalid JSON body"));
    }
    // Content-Type with parameters is fine; an empty body is `{}`.
    let g = send(
        &p,
        "POST",
        url,
        &[
            ("Content-Type", "Application/JSON; charset=utf-8"),
            KEYS[0],
            KEYS[1],
        ],
        None,
    )
    .await;
    assert_eq!(g.status, 400);
    assert_eq!(
        g.text,
        r#"{"status":"error","error":"Bad request","reason":"Invalid orderId"}"#
    );

    // No keys: 401 NO_CREDENTIALS for broker endpoints (loopback has no .env keys here).
    for ep in [
        "orders",
        "positions",
        "holdings",
        "funds",
        "trades",
        "order-status",
    ] {
        let g = send(
            &p,
            "GET",
            &format!("/api/dhan-proxy?endpoint={ep}"),
            &[],
            None,
        )
        .await;
        assert_eq!(g.status, 401, "{ep}");
        assert_eq!(
            g.text,
            err_body(
                "NO_CREDENTIALS",
                "Dhan credentials not configured (Broker settings or .env)"
            )
        );
    }
    let g = send(
        &p,
        "POST",
        "/api/dhan-proxy?endpoint=place-order",
        &[JSON_CT],
        Some("{}".into()),
    )
    .await;
    assert_eq!(g.status, 401);
    // Malformed keys: 400 before anything else.
    let g = send(
        &p,
        "GET",
        "/api/dhan-proxy?endpoint=orders",
        &[("x-dhan-client-id", "x"), ("x-dhan-access-token", TOKEN)],
        None,
    )
    .await;
    assert_eq!(g.status, 400);
    assert_eq!(
        g.json()["reason"],
        "Dhan credentials have an invalid format"
    );
    // Credential-less endpoints work without keys.
    let g = send(&p, "GET", "/api/dhan-proxy?endpoint=risk-status", &[], None).await;
    assert_eq!(g.status, 200);
    assert_eq!(
        p.mock.calls.lock().unwrap().len(),
        0,
        "nothing reached Dhan"
    );
}

/// A non-loopback peer (skipped when the machine has no non-loopback address).
#[tokio::test]
async fn non_loopback_peers() {
    let Some(ip) = std::net::UdpSocket::bind("0.0.0.0:0")
        .and_then(|s| {
            s.connect("10.255.255.1:9")?;
            s.local_addr()
        })
        .ok()
        .map(|a| a.ip())
        .filter(|ip| !ip.is_loopback() && !ip.is_unspecified())
    else {
        eprintln!("skipped: no non-loopback address");
        return;
    };
    let p = start_with("lan", |c| {
        c.host = "0.0.0.0".into();
        c.extra_hosts = vec![ip.to_string()];
    })
    .await;
    let port: u16 = p.base.rsplit(':').next().unwrap().parse().unwrap();
    let base = format!("http://{}", SocketAddr::new(ip, port));
    let client = reqwest::Client::builder().no_proxy().build().unwrap();
    let get = |path: &str, origin: bool| {
        let mut r = client
            .get(format!("{base}{path}"))
            .header(KEYS[0].0, KEYS[0].1)
            .header(KEYS[1].0, KEYS[1].1);
        if origin {
            r = r.header("Origin", "http://localhost:8080");
        }
        r.send()
    };
    let r = get("/api/dhan-proxy?endpoint=orders", false).await.unwrap();
    assert_eq!(r.status().as_u16(), 403);
    assert_eq!(
        r.text().await.unwrap(),
        r#"{"error":"Forbidden","reason":"Trading endpoints accept non-browser clients only from loopback"}"#
    );
    let r = get("/api/dhan-proxy?endpoint=risk-status", true)
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 403);
    assert_eq!(
        r.text().await.unwrap(),
        r#"{"error":"Forbidden","reason":"Risk and lock controls accept only trusted clients (loopback or PROXY_TRUSTED_NETS)"}"#
    );
    // A browser on an allowed Origin with its own keys may read its book.
    let r = get("/api/dhan-proxy?endpoint=orders", true).await.unwrap();
    assert_eq!(r.status().as_u16(), 200);
}

#[tokio::test]
async fn trading_lock_gates_new_orders_only() {
    let p = start("lock").await;
    let lock_file = p.dir.join("trading-lock.json");
    // First run: no file → unlocked, persisted.
    let g = tget(&p, "panic-lock-state").await;
    assert_eq!(g.status, 200);
    assert_eq!(
        g.text,
        format!(r#"{{"state":"unlocked","since":{OPEN},"meta":{{"reason":"first-run"}}}}"#)
    );
    assert_eq!(std::fs::read_to_string(&lock_file).unwrap(), g.text);

    // Lock by user.
    let g = tpost(
        &p,
        "panic-set-lock",
        json!({ "state": "locked-by-user", "intentId": "lock-1" }),
    )
    .await;
    assert_eq!(g.status, 200);
    assert_eq!(
        g.text,
        format!(r#"{{"state":"locked-by-user","since":{OPEN},"meta":{{"by":"{ID}"}}}}"#)
    );
    let locked = err_body(
        "TRADING_LOCKED",
        "Trading is locked (locked-by-user). New orders are blocked; exits (F6 / F7) still work.",
    );
    let g = tpost(&p, "place-order", order(json!({}))).await;
    assert_eq!((g.status, g.text.as_str()), (422, locked.as_str()));
    let g = tpost(&p, "basket-deploy", json!({ "basket": { "legs": [] } })).await;
    assert_eq!(
        (g.status, g.text.as_str()),
        (422, locked.as_str()),
        "lock first, then basket checks"
    );
    assert!(p.mock.order_posts().is_empty());
    // Exits and edits still work while locked.
    let g = tpost(&p, "cancel-order", json!({ "orderId": "OID-9" })).await;
    assert_eq!(g.status, 200);
    let g = tpost(
        &p,
        "modify-order",
        json!({ "orderId": "OID-9", "orderType": "LIMIT", "validity": "DAY", "price": 10 }),
    )
    .await;
    assert_eq!(g.status, 200);
    let g = tpost(&p, "panic-cancel-all", json!({})).await;
    assert_eq!(g.status, 200, "{}", g.text);

    // Only two states from a client.
    let g = tpost(
        &p,
        "panic-set-lock",
        json!({ "state": "locked-by-mtm-loss" }),
    )
    .await;
    assert_eq!(g.status, 422);
    assert_eq!(
        g.text,
        err_body(
            "BAD_LOCK_STATE",
            r#"panic-set-lock only accepts "locked-by-user" or "unlocked" from a client; the other states are engine-set."#
        )
    );
    // Unlock.
    let g = tpost(
        &p,
        "panic-set-lock",
        json!({ "state": "unlocked", "intentId": "lock-2" }),
    )
    .await;
    assert_eq!(g.status, 200);
    assert_eq!(g.json()["state"], "unlocked");
    let kinds: Vec<(String, String)> = audit_lines(&p)
        .iter()
        .filter(|l| l["type"].as_str().unwrap().starts_with("TRADING_LOCK"))
        .map(|l| {
            (
                l["intentId"].as_str().unwrap().into(),
                l["type"].as_str().unwrap().into(),
            )
        })
        .collect();
    assert_eq!(
        kinds,
        [
            ("lock-1".to_string(), "TRADING_LOCK_SET".to_string()),
            ("lock-2".to_string(), "TRADING_LOCK_CLEARED".to_string())
        ]
    );

    // A corrupt record fails closed: no new orders, and no unlock by click.
    std::fs::write(&lock_file, "{corrupt").unwrap();
    let g = tget(&p, "panic-lock-state").await;
    assert_eq!(
        g.text,
        r#"{"state":"locked-by-engine-fault","since":null,"meta":null,"reason":"Lock file is corrupt JSON."}"#
    );
    let g = tpost(&p, "place-order", order(json!({}))).await;
    assert_eq!(
        g.text,
        err_body(
            "TRADING_LOCKED",
            "Trading is locked (locked-by-engine-fault). New orders are blocked; exits (F6 / F7) still work."
        )
    );
    let g = tpost(&p, "panic-set-lock", json!({ "state": "unlocked" })).await;
    assert_eq!(g.status, 422);
    assert_eq!(
        g.text,
        err_body(
            "UNLOCK_REJECTED",
            "The trading lock record is unreadable or corrupt. Check .cache/trading-lock.json (delete it to reset to unlocked), then reload."
        )
    );
    assert_eq!(std::fs::read_to_string(&lock_file).unwrap(), "{corrupt");
    // Deleting the file resets to unlocked (first run).
    std::fs::remove_file(&lock_file).unwrap();
    assert_eq!(
        tget(&p, "panic-lock-state").await.json()["state"],
        "unlocked"
    );

    // Loss-triggered lock: cooling period, then the typed figure.
    std::fs::write(
        &lock_file,
        json!({ "state": "locked-by-mtm-loss", "since": OPEN - 60_000, "meta": { "realisedLoss": 12345.5 } }).to_string(),
    )
    .unwrap();
    let g = tpost(
        &p,
        "panic-set-lock",
        json!({ "state": "unlocked", "typedFigure": "12,345.50" }),
    )
    .await;
    assert_eq!(
        g.text,
        err_body(
            "UNLOCK_REJECTED",
            "Cooling period not elapsed — 540s remaining."
        )
    );
    std::fs::write(
        &lock_file,
        json!({ "state": "locked-by-daily-loss-limit", "since": OPEN - 700_000, "meta": { "realisedLoss": 12345.5 } }).to_string(),
    )
    .unwrap();
    let g = tpost(
        &p,
        "panic-set-lock",
        json!({ "state": "unlocked", "typedFigure": "12,000" }),
    )
    .await;
    assert_eq!(
        g.text,
        err_body(
            "UNLOCK_REJECTED",
            "Typed figure does not match the realised loss — unlock refused."
        )
    );
    let g = tpost(
        &p,
        "panic-set-lock",
        json!({ "state": "unlocked", "typedFigure": "₹12,345.50" }),
    )
    .await;
    assert_eq!(g.status, 200);
    // A loss lock with no recorded figure fails closed.
    std::fs::write(
        &lock_file,
        json!({ "state": "locked-by-mtm-loss", "since": 0 }).to_string(),
    )
    .unwrap();
    let g = tpost(
        &p,
        "panic-set-lock",
        json!({ "state": "unlocked", "typedFigure": "0" }),
    )
    .await;
    assert_eq!(g.status, 422);
    // Locking is always allowed.
    let g = tpost(&p, "panic-set-lock", json!({ "state": "locked-by-user" })).await;
    assert_eq!(g.status, 200);
}

#[tokio::test]
async fn place_order_runs_the_guard() {
    let p = start("guard").await;
    // 1. not armed (strictly true)
    for armed in [json!(false), json!("true"), json!(1)] {
        let g = tpost(&p, "place-order", order(json!({ "liveArmed": armed }))).await;
        assert_eq!(g.status, 422);
        assert_eq!(
            g.text,
            err_body(
                "NOT_ARMED",
                "Live trading is not armed for this session. No real order was sent."
            )
        );
    }
    // 3. shape
    let g = tpost(&p, "place-order", order(json!({ "lots": 0 }))).await;
    assert_eq!(
        g.text,
        err_body(
            "BAD_LOTS",
            "Lots must be a whole number greater than zero (got 0)."
        )
    );
    let g = tpost(&p, "place-order", order(json!({ "securityId": null }))).await;
    assert_eq!(g.json()["code"], "NO_SECURITY_ID");
    // 4. lot size from the master: unknown instrument
    let g = tpost(&p, "place-order", order(json!({ "securityId": "99999" }))).await;
    assert_eq!(
        g.text,
        err_body(
            "LOT_SIZE_UNRESOLVED",
            "Unknown instrument NSE_FNO:99999 — refusing to guess lot size. Refresh the instrument master and try again."
        )
    );
    // 5. caps
    let g = tpost(&p, "place-order", order(json!({ "lots": 11 }))).await;
    assert_eq!(
        g.text,
        err_body("MAX_LOTS", "11 lots exceeds your 10-lot per-order cap.")
    );
    let g = tpost(
        &p,
        "place-order",
        order(json!({ "orderType": "LIMIT", "price": 2000 })),
    )
    .await;
    assert_eq!(
        g.text,
        err_body(
            "MAX_NOTIONAL",
            "₹3,00,000 exceeds your ₹2,00,000 per-order cap (2 lots × 75 × ₹2000)."
        )
    );
    assert!(p.mock.order_posts().is_empty(), "no order reached Dhan yet");

    // Accepted: the lot size is the master's (75), not the client's (25).
    let g = tpost(&p, "place-order", order(json!({ "correlationId": "c-1" }))).await;
    assert_eq!(g.status, 200, "{}", g.text);
    assert_eq!(
        g.text,
        r#"{"orderId":"OID-1","orderStatus":"TRANSIT","resolvedLotSize":75,"quantity":150,"warnings":[]}"#
    );
    let posts = p.mock.order_posts();
    assert_eq!(posts.len(), 1);
    assert_eq!(
        posts[0],
        json!({ "dhanClientId": ID, "transactionType": "BUY", "exchangeSegment": "NSE_FNO", "productType": "INTRADAY", "orderType": "MARKET", "validity": "DAY", "securityId": "35001", "quantity": 150, "price": 0, "correlationId": "c-1" })
    );
    // 8. the same intent again (same clock): duplicate.
    let g = tpost(&p, "place-order", order(json!({}))).await;
    assert_eq!(
        g.text,
        err_body(
            "DUPLICATE",
            "Identical order 0.0s ago — blocked as a double-tap."
        )
    );
    // A LIMIT with no live price: accepted with both warnings.
    let g = tpost(
        &p,
        "place-order",
        order(json!({ "orderType": "LIMIT", "price": 100.5, "lots": 1 })),
    )
    .await;
    assert_eq!(g.status, 200);
    assert_eq!(
        g.json()["warnings"],
        json!(["No live price: the limit-price sanity band could not be checked."])
    );
    // A broker rejection is a 502 with Dhan's own words; a payload the order builder refuses too.
    let g = tpost(
        &p,
        "place-order",
        order(json!({ "securityId": "2885", "exchangeSegment": "NSE_EQ" })),
    )
    .await;
    assert_eq!(g.status, 502);
    assert_eq!(
        g.text,
        err_body(
            "UPSTREAM_ERROR",
            r#"Dhan API error [400]: {"errorType":"Order_Error","errorCode":"DH-906","errorMessage":"Insufficient margin for this order"}"#
        )
    );
    let g = tpost(&p, "place-order", order(json!({ "lots": "3" }))).await;
    assert_eq!(g.status, 502);
    assert_eq!(
        g.json()["message"],
        "Invalid lots: must be a positive whole number"
    );
    // 7. user limits only ratchet down: 4 orders per minute, 4 already recorded.
    let g = tpost(
        &p,
        "place-order",
        order(json!({ "lots": 4, "limits": { "maxOrdersPerMinute": 4, "maxLotsPerOrder": 50 } })),
    )
    .await;
    assert_eq!(
        g.text,
        err_body(
            "RATE_LIMIT",
            "4 orders in the last minute — rate limit hit. Nothing was sent."
        )
    );
}

#[tokio::test]
async fn market_closed_blocks_before_anything_else() {
    let p = start_with("closed", |c| c.trading_test_clock_ms = Some(WEEKEND)).await;
    let g = tpost(&p, "place-order", order(json!({}))).await;
    assert_eq!(g.status, 422);
    assert_eq!(
        g.text,
        err_body("MARKET_CLOSED", "Weekend. No order was sent.")
    );
    let p = start_with("preopen", |c| {
        c.trading_test_clock_ms = Some(OPEN - 115 * 60_000)
    })
    .await;
    let g = tpost(&p, "place-order", order(json!({}))).await;
    assert_eq!(g.json()["code"], "PRE_OPEN");
    assert!(p.mock.order_posts().is_empty());
}

#[tokio::test]
async fn portfolio_reads_cancel_and_modify() {
    let p = start("portfolio").await;
    *p.mock.positions.lock().unwrap() = vec![json!({ "securityId": "1", "netQty": 5 })];
    assert_eq!(
        tget(&p, "positions").await.text,
        r#"[{"securityId":"1","netQty":5}]"#
    );
    assert_eq!(
        tget(&p, "holdings").await.json()[0]["tradingSymbol"],
        "RELIANCE"
    );
    assert_eq!(
        tget(&p, "funds").await.text,
        r#"{"availabelBalance":100000.5}"#
    );
    assert_eq!(tget(&p, "trades").await.text, "[]");
    assert_eq!(
        tget(&p, "trades&orderId=OID-7").await.text,
        r#"[{"orderId":"OID-7"}]"#
    );
    assert_eq!(tget(&p, "orders").await.text, "[]");
    assert_eq!(
        tget(&p, "order-status&orderId=OID-7").await.text,
        r#"{"orderId":"OID-7","orderStatus":"TRADED"}"#
    );
    for bad in [
        "order-status",
        "order-status&orderId=a%2Fb",
        "trades&orderId=x%20y",
    ] {
        let g = tget(&p, bad).await;
        assert_eq!(g.status, 400, "{bad}");
        assert_eq!(
            g.text,
            r#"{"status":"error","error":"Bad request","reason":"Invalid orderId"}"#
        );
    }
    // cancel: body id wins over the query; a number is fine.
    let g = tpost(&p, "cancel-order&orderId=Q-1", json!({ "orderId": 12345 })).await;
    assert_eq!(g.text, r#"{"orderId":"12345","orderStatus":"CANCELLED"}"#);
    let g = tpost(&p, "cancel-order&orderId=Q-1", json!({})).await;
    assert_eq!(g.json()["orderId"], "Q-1");
    // modify: orderId / dhanClientId in the payload never reach Dhan as such.
    let g = tpost(
        &p,
        "modify-order",
        json!({ "orderId": "OID-3", "dhanClientId": "SOMEONEELSE", "orderType": "STOP_LOSS", "validity": "DAY", "quantity": 75, "price": 101, "triggerPrice": 100 }),
    )
    .await;
    assert_eq!(g.status, 200, "{}", g.text);
    assert_eq!(
        g.json()["echo"].to_string(),
        format!(
            r#"{{"dhanClientId":"{ID}","orderId":"OID-3","orderType":"STOP_LOSS","validity":"DAY","quantity":75,"price":101,"triggerPrice":100}}"#
        )
    );
    assert_eq!(p.mock.calls("PUT", "/orders/OID-3").len(), 1);
    let g = tpost(
        &p,
        "modify-order",
        json!({ "orderId": "OID-3", "orderType": "LIMIT" }),
    )
    .await;
    assert_eq!(g.status, 502);
    assert_eq!(g.json()["message"], "Invalid validity: undefined");
    // Every call carried the caller's client id.
    assert!(p
        .mock
        .calls
        .lock()
        .unwrap()
        .iter()
        .all(|(_, _, c, _)| c == ID));
}

#[tokio::test]
async fn panic_cancel_all_and_close_all() {
    let p = start("panic").await;
    *p.mock.orders.lock().unwrap() = vec![
        json!({ "orderId": "A1", "orderStatus": "PENDING" }),
        json!({ "orderId": "A2", "orderStatus": "TRADED" }),
        json!({ "orderId": "STUCK", "orderStatus": "TRANSIT" }),
    ];
    let g = tpost(
        &p,
        "panic-cancel-all",
        json!({ "intentId": "f7-1", "source": "button" }),
    )
    .await;
    assert_eq!(g.status, 200, "{}", g.text);
    let b = g.json();
    assert_eq!(b["success"], false, "STUCK is still open");
    assert_eq!(
        b["passes"][0]["results"].as_array().unwrap().len(),
        2,
        "only resting orders"
    );
    assert_eq!(
        b["passes"][0]["results"][0]["result"]["orderStatus"],
        "CANCELLED"
    );
    assert_eq!(
        b["passes"][0]["results"][1]["message"],
        r#"Dhan API error [400]: {"errorMessage":"Order already traded"}"#
    );
    assert_eq!(b["remainingOrders"][0]["orderId"], "STUCK");
    assert_eq!(
        p.mock.calls("DELETE", "/orders/").len(),
        3,
        "A1 once, STUCK twice"
    );
    let events: Vec<String> = audit_lines(&p)
        .iter()
        .filter(|l| l["intentId"] == "f7-1")
        .map(|l| l["type"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(events.first().unwrap(), "PANIC_CANCEL_ALL_REQUESTED");
    assert_eq!(events.last().unwrap(), "PANIC_CANCEL_ALL_COMPLETE");
    assert!(events.contains(&"PANIC_CANCEL_ALL_INCOMPLETE".to_string()));
    let req = audit_lines(&p)
        .into_iter()
        .find(|l| l["type"] == "PANIC_CANCEL_ALL_REQUESTED")
        .unwrap();
    assert_eq!(req["payload"], json!({ "source": "button" }));

    // F6: cancel first, then close in waves; the trading lock does not block it.
    tpost(&p, "panic-set-lock", json!({ "state": "locked-by-user" })).await;
    *p.mock.orders.lock().unwrap() = vec![json!({ "orderId": "B1", "orderStatus": "PENDING" })];
    *p.mock.positions.lock().unwrap() = vec![
        json!({ "exchangeSegment": "NSE_FNO", "securityId": "35002", "productType": "MARGIN", "drvOptionType": "CALL", "netQty": 75, "multiplier": 75, "unrealizedProfit": 10, "positionType": "LONG" }),
        json!({ "exchangeSegment": "NSE_FNO", "securityId": "35001", "productType": "INTRADAY", "drvOptionType": "PUT", "netQty": -150, "multiplier": 75, "unrealizedProfit": -500, "positionType": "SHORT" }),
        json!({ "exchangeSegment": "NSE_FNO", "securityId": "35003", "netQty": 50, "multiplier": 50, "positionType": "LONG" }),
        json!({ "exchangeSegment": "NSE_EQ", "securityId": "9", "netQty": 0, "positionType": "CLOSED" }),
    ];
    let g = tpost(&p, "panic-close-all", json!({})).await;
    assert_eq!(g.status, 200, "{}", g.text);
    let b = g.json();
    assert_eq!(b["cancelAll"]["success"], true);
    let close = &b["closeAll"];
    assert_eq!(close["success"], false, "the future's close was refused");
    assert_eq!(
        close["waves"]["a"]["results"][0]["position"]["id"],
        "NSE_FNO:35001"
    );
    assert_eq!(
        close["waves"]["b"]["results"][0]["position"]["id"],
        "NSE_FNO:35002"
    );
    let c = &close["waves"]["c"]["results"][0];
    assert_eq!(c["classification"], "MARKET_CLOSED_OR_CIRCUIT");
    assert_eq!(close["remainingPositions"][0]["id"], "NSE_FNO:35003");
    // Close orders: MARKET / IOC, lot size from the position's multiplier, short first.
    let closes: Vec<Value> = p
        .mock
        .order_posts()
        .into_iter()
        .filter(|o| {
            o["correlationId"]
                .as_str()
                .is_some_and(|c| c.starts_with("panic-"))
        })
        .collect();
    assert_eq!(closes.len(), 3);
    assert_eq!(
        closes[0],
        json!({ "dhanClientId": ID, "transactionType": "BUY", "exchangeSegment": "NSE_FNO", "productType": "INTRADAY", "orderType": "MARKET", "validity": "IOC", "securityId": "35001", "quantity": 150, "price": 0, "correlationId": "panic-NSE_FNO:35001-w1" })
    );
    assert_eq!(closes[1]["transactionType"], "SELL");
    assert_eq!(closes[1]["productType"], "MARGIN");
    assert_eq!(closes[2]["productType"], "INTRADAY");
    // The cancel came before any close.
    let calls = p.mock.calls.lock().unwrap().clone();
    let first_close = calls
        .iter()
        .position(|(m, p, _, b)| {
            m == "POST"
                && p == "/orders"
                && b["correlationId"]
                    .as_str()
                    .is_some_and(|c| c.starts_with("panic-"))
        })
        .unwrap();
    let cancel_b1 = calls
        .iter()
        .position(|(m, p, _, _)| m == "DELETE" && p == "/orders/B1")
        .unwrap();
    assert!(cancel_b1 < first_close);
    let types: Vec<String> = audit_lines(&p)
        .iter()
        .map(|l| l["type"].as_str().unwrap().to_string())
        .filter(|t| t.starts_with("PANIC_CLOSE_ALL") || t.starts_with("PANIC_WAVE"))
        .collect();
    assert_eq!(types.first().unwrap(), "PANIC_CLOSE_ALL_REQUESTED");
    assert!(types.contains(&"PANIC_WAVE_OPEN".to_string()));
    assert!(types.contains(&"PANIC_CLOSE_ALL_INCOMPLETE".to_string()));
    assert_eq!(types.last().unwrap(), "PANIC_CLOSE_ALL_COMPLETE");
}

#[tokio::test]
async fn basket_deploy_resolves_without_ordering() {
    let p = start("basket").await;
    let g = tpost(&p, "basket-deploy", json!({ "basket": { "legs": [] } })).await;
    assert_eq!(
        g.text,
        err_body("BASKET_INVALID", "basket.legs must hold 1-20 legs")
    );
    let g = tpost(
        &p,
        "basket-deploy",
        json!({ "basket": { "legs": vec![json!({}); 21] } }),
    )
    .await;
    assert_eq!(g.status, 422);
    let g = tpost(
        &p,
        "basket-deploy&symbol=TCS",
        json!({ "basket": { "legs": [{}] } }),
    )
    .await;
    assert_eq!(g.status, 400);
    let basket = json!({ "intentId": "bk-1", "basket": { "legs": [
        { "legId": "short", "action": "SELL", "optionType": "CE", "lots": 1, "strikeSpec": { "kind": "relative", "offset": 0 }, "expirySpec": { "kind": "nearest", "weeksOut": 0 } },
        { "legId": "hedge", "action": "BUY", "optionType": "PE", "lots": 1, "strikeSpec": { "kind": "absolute", "strike": 25000 }, "expirySpec": { "kind": "absolute", "date": "2025-10-28" } },
    ] } });
    let g = tpost(&p, "basket-deploy", basket).await;
    assert_eq!(g.status, 200, "{}", g.text);
    assert_eq!(
        g.text,
        r#"{"legs":[{"legId":"short","action":"SELL","optionType":"CE","lots":1,"expiry":"2025-10-28","strike":25100,"securityId":"42528","exchangeSegment":"NSE_FNO","blocked":false,"blockedReason":null},{"legId":"hedge","action":"BUY","optionType":"PE","lots":1,"expiry":"2025-10-28","strike":25000,"securityId":null,"exchangeSegment":null,"blocked":true,"blockedReason":"No broker security ID for 2025-10-28 25000 PE — this leg is paper-only and blocks live deploy."}],"blockedForLive":true,"blockedLegIds":["hedge"],"spot":25145.1,"stepSize":100,"symbol":"NIFTY"}"#
    );
    assert!(
        p.mock.order_posts().is_empty(),
        "a basket never places an order"
    );
    let a = audit_lines(&p)
        .into_iter()
        .find(|l| l["type"] == "BASKET_RESOLVE")
        .unwrap();
    assert_eq!(a["intentId"], "bk-1");
    assert_eq!(
        a["payload"],
        json!({ "symbol": "NIFTY", "spot": 25145.1, "stepSize": 100, "blockedForLive": true, "blockedLegIds": ["hedge"] })
    );
}

#[tokio::test]
async fn risk_engine_arms_and_consumes_live_ticks() {
    let p = start_with("risk", |c| {
        c.dhan_env = Some(proxy_rs::DhanCredentials {
            client_id: ID.into(),
            access_token: TOKEN.into(),
        });
    })
    .await;
    // The feed connects with the .env keys on start.
    for _ in 0..50 {
        if !p.feed.lock().unwrap().is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let feed = p.feed.lock().unwrap()[0].clone();
    // A quiet feed socket counts as connected once it has stayed open for FEED_CONFIRM (2 s).
    tokio::time::sleep(Duration::from_millis(2600)).await;
    let s = tget(&p, "risk-status").await.json();
    assert_eq!(s["alive"], true);
    assert_eq!(s["armedCount"], 0);
    assert_eq!(s["dhanConnected"], true);
    assert!(s["lastTickAgeMs"].is_null());

    let g = tpost(&p, "risk-arm", json!({ "exchangeSegment": "IDX_I", "securityId": 13, "s0": 25000, "side": "SELL", "optionType": "CE", "slPts": 40, "tgtPts": 60 })).await;
    assert_eq!(g.text, r#"{"ok":true,"id":"1"}"#);
    let g = tpost(&p, "risk-arm", json!({ "exchangeSegment": "IDX_I", "securityId": 13, "s0": 25000, "side": "SELL", "optionType": "XX", "slPts": 40, "tgtPts": 60 })).await;
    assert_eq!(g.status, 422);
    assert_eq!(
        g.text,
        err_body(
            "RISK_ARM_REJECTED",
            "Invalid optionType: XX. Must be CE or PE."
        )
    );
    let g = tpost(&p, "risk-arm", json!({ "exchangeSegment": "IDX_I", "securityId": 25, "s0": 50000, "side": "BUY", "optionType": "PE", "slPts": 10, "tgtPts": 10 })).await;
    assert_eq!(g.json()["id"], "2");
    let g = tpost(&p, "risk-disarm&id=2", json!({})).await;
    assert_eq!(g.text, r#"{"ok":true}"#);
    let g = tpost(&p, "risk-disarm", json!({ "id": "2" })).await;
    assert_eq!(
        g.text,
        err_body("RISK_DISARM_REJECTED", "Unknown position id: 2")
    );
    assert_eq!(tget(&p, "risk-status").await.json()["armedCount"], 1);

    // Two ticks past the SL (SELL CE: spot up 40) fire it; the exit executor is not wired, so the
    // leg is no longer armed and nothing is sent to the broker.
    feed.send(ticker(0, 13, 25_045.0)).unwrap();
    feed.send(ticker(0, 13, 25_050.0)).unwrap();
    let mut armed = 1;
    for _ in 0..50 {
        tokio::time::sleep(Duration::from_millis(50)).await;
        armed = tget(&p, "risk-status").await.json()["armedCount"]
            .as_i64()
            .unwrap();
        if armed == 0 {
            break;
        }
    }
    assert_eq!(armed, 0, "the risk engine consumed the live ticks");
    let s = tget(&p, "risk-status").await.json();
    assert!(s["lastTickAgeMs"].as_i64().unwrap() < 5_000);
    assert!(p.mock.order_posts().is_empty());
    let h = send(&p, "GET", "/health", &[], None).await.json();
    assert_eq!(h["riskEngine"]["alive"], true);
    assert_eq!(h["riskEngine"]["armedCount"], 0);
    // A disarm after the trigger is refused by the state machine.
    let g = tpost(&p, "risk-disarm", json!({ "id": "1" })).await;
    assert_eq!(
        g.json()["message"],
        "Illegal transition: 'disarm' is not valid from EXIT_FAILED"
    );

    // A fresh live price drives the guard's price band.
    feed.send(ticker(2, 35001, 100.0)).unwrap();
    tokio::time::sleep(Duration::from_millis(300)).await;
    let g = tpost(
        &p,
        "place-order",
        order(json!({ "orderType": "LIMIT", "price": 110 })),
    )
    .await;
    assert_eq!(
        g.text,
        err_body(
            "PRICE_BAND",
            "Limit price ₹110 is more than ₹3.00 away from LTP ₹100. Re-enter the price if this is deliberate."
        )
    );
    let g = tpost(
        &p,
        "place-order",
        order(json!({ "orderType": "LIMIT", "price": 101.5 })),
    )
    .await;
    assert_eq!(g.status, 200, "{}", g.text);
    assert_eq!(g.json()["warnings"], json!([]));
}

#[tokio::test]
async fn margin_calc_admission_rules_match_node() {
    let p = start("margin-calc").await;
    let url = "/api/dhan-proxy?endpoint=margin-calc";
    // POST + JSON only, like every trading body endpoint.
    let g = send(&p, "GET", url, &KEYS, None).await;
    assert_eq!(g.status, 405);
    let t = send(
        &p,
        "POST",
        url,
        &[KEYS[0], KEYS[1], ("Content-Type", "text/plain")],
        Some("{}".into()),
    )
    .await;
    assert_eq!(t.status, 415);
    // No keys: 401 before anything else, as in Node.
    let n = send(&p, "POST", url, &[JSON_CT], Some("{}".into())).await;
    assert_eq!(n.status, 401);
    assert_eq!(n.json()["code"], "NO_CREDENTIALS");
    // Bad legs: 422 with the first problem, and no Dhan call.
    let b = tpost(&p, "margin-calc", json!({ "legs": [{ "lots": 0 }] })).await;
    assert_eq!(b.status, 422);
    assert_eq!(
        b.json(),
        json!({ "status": "error", "error": "Leg 1: transactionType must be BUY or SELL", "message": "Leg 1: transactionType must be BUY or SELL", "code": "MARGIN_INPUT_INVALID" })
    );
    for (body, code) in [
        (
            json!({ "legs": [{ "symbol": "NIFTY", "expiry": "2025-10-28", "strike": 25100, "optionType": "CE", "transactionType": "SELL", "lots": 1, "price": 1 }] }),
            "CONTRACT_NOT_FOUND",
        ),
        (
            json!({ "legs": [{ "securityId": "35001", "transactionType": "SELL", "quantity": 70, "price": 1 }] }),
            "QTY_NOT_LOT_MULTIPLE",
        ),
        (
            json!({ "legs": [{ "securityId": "99999", "transactionType": "SELL", "lots": 1, "price": 1 }] }),
            "LOT_SIZE_UNRESOLVED",
        ),
    ] {
        let r = tpost(&p, "margin-calc", body).await;
        assert_eq!(
            (r.status, r.json()["code"].as_str()),
            (422, Some(code)),
            "{}",
            r.text
        );
    }
    assert!(p.mock.calls("POST", "/margincalculator").is_empty());
}

#[tokio::test]
async fn margin_calc_asks_dhan_per_leg_and_for_the_basket() {
    let p = start("margin-calc-dhan").await;
    // The trading lock is never consulted: margin is read-only.
    let lock = send(
        &p,
        "POST",
        "/api/dhan-proxy?endpoint=panic-set-lock",
        &[JSON_CT],
        Some(json!({ "state": "locked-by-user" }).to_string()),
    )
    .await;
    assert_eq!(lock.status, 200);

    // One leg: Dhan's figures, the master's lot size, cached for the next identical request.
    let one = json!({ "legs": [{ "securityId": "35001", "transactionType": "SELL", "lots": 1, "price": 100 }] });
    let r = tpost(&p, "margin-calc", one.clone()).await;
    assert_eq!(r.status, 200, "{}", r.text);
    let v = r.json();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64;
    assert!((now - v["asOf"].as_i64().unwrap()).abs() < 60_000);
    let mut masked = v.clone();
    masked["asOf"] = json!(0);
    assert_eq!(
        masked,
        json!({ "source": "dhan", "perLeg": [{ "securityId": "35001", "exchangeSegment": "NSE_FNO", "tradingSymbol": "NIFTY-Oct2025-25000-CE", "transactionType": "SELL", "quantity": 75, "lotSize": 75, "span": 6000, "exposure": 1500, "variable": 0, "total": 7500, "available": 250000.5 }], "perLegTotal": 7500, "available": 250000.5, "asOf": 0, "basis": "single", "label": "single leg", "hedgeBenefit": false, "hedgeBenefitAmount": null, "span": 6000, "exposure": 1500, "total": 7500, "cached": false })
    );
    let calls = p.mock.calls("POST", "/margincalculator");
    assert_eq!(calls.len(), 1);
    assert_eq!(
        calls[0].1,
        json!({ "dhanClientId": ID, "exchangeSegment": "NSE_FNO", "transactionType": "SELL", "quantity": 75, "productType": "MARGIN", "securityId": "35001", "price": 100 })
    );
    let again = tpost(&p, "margin-calc", one).await;
    assert_eq!(again.json()["cached"], true);
    assert_eq!(p.mock.calls("POST", "/margincalculator").len(), 1);

    // Two legs, one named by its terms: per-leg calls plus /multi, which gives the headline.
    let two = json!({ "productType": "INTRADAY", "legs": [
        { "symbol": "nifty", "expiry": "2025-10-28", "strike": 25000, "optionType": "CE", "transactionType": "SELL", "lots": 2, "price": 120 },
        { "securityId": "8001", "exchangeSegment": "BSE_FNO", "transactionType": "BUY", "quantity": 20, "price": 50, "triggerPrice": 49.5 },
    ] });
    let t0 = std::time::Instant::now();
    let b = tpost(&p, "margin-calc", two).await;
    assert_eq!(b.status, 200, "{}", b.text);
    let b = b.json();
    // SENSEX (8001) has no basket answer in the mock: the per-leg sum, labelled as such.
    assert_eq!(
        (
            b["basis"].as_str(),
            b["label"].as_str(),
            &b["hedgeBenefit"],
            &b["total"]
        ),
        (
            Some("per-leg"),
            Some("per leg, no hedge benefit"),
            &json!(false),
            &json!(16000)
        )
    );
    assert_eq!(
        b["basketError"],
        r#"Dhan API error [500]: {"errorMessage":"basket margin unavailable"}"#
    );
    assert_eq!(b["perLeg"][0]["securityId"], "35001");
    assert_eq!(b["perLeg"][0]["quantity"], 150);
    assert_eq!(b["perLeg"][1]["tradingSymbol"], "SENSEX-Oct2025-80000-PE");
    // Three calls through the margin queue: at least 2 × 125 ms apart.
    assert!(t0.elapsed() >= Duration::from_millis(240));
    let multi = p.mock.calls("POST", "/margincalculator/multi");
    assert_eq!(multi.len(), 1);
    assert_eq!(multi[0].1["includePosition"], false);
    assert_eq!(multi[0].1["scripList"][1]["triggerPrice"], 49.5);
    assert_eq!(multi[0].1["scripList"][1]["productType"], "INTRADAY");

    // A basket Dhan answers: its total, and the hedge benefit (reported, or computed).
    let nifty = |k: u32, side: &str| json!({ "symbol": "NIFTY", "expiry": "2025-10-28", "strike": k, "optionType": "CE", "transactionType": side, "lots": 1, "price": 10 });
    let hb = tpost(&p, "margin-calc", json!({ "legs": [nifty(25000, "SELL"), { "securityId": "35001", "transactionType": "BUY", "lots": 1, "price": 10 }] })).await.json();
    assert_eq!(
        (
            hb["basis"].as_str(),
            &hb["total"],
            &hb["hedgeBenefitAmount"],
            &hb["span"]
        ),
        (Some("basket"), &json!(9000), &json!(0), &json!(7000))
    );
    let three = tpost(
        &p,
        "margin-calc",
        json!({ "legs": [nifty(25000, "SELL"), nifty(25000, "BUY"), nifty(25000, "SELL")] }),
    )
    .await
    .json();
    assert_eq!(
        (
            &three["total"],
            &three["hedgeBenefitAmount"],
            &three["label"]
        ),
        (
            &json!(42000.5),
            &json!(1500.25),
            &json!("basket, with hedge benefit")
        )
    );

    // Dhan refusing a leg: 502 with its own text.
    let e = tpost(&p, "margin-calc", json!({ "legs": [{ "securityId": "2885", "exchangeSegment": "NSE_EQ", "transactionType": "BUY", "quantity": 1, "price": 1 }] })).await;
    assert_eq!(e.status, 502);
    assert_eq!(e.json()["code"], "UPSTREAM_ERROR");
    assert!(e.json()["message"]
        .as_str()
        .unwrap()
        .starts_with("Dhan API error [400]: "));

    // Identical requests in flight share one computation.
    let same = json!({ "legs": [{ "securityId": "114", "exchangeSegment": "MCX_COMM", "transactionType": "BUY", "lots": 3, "price": 7 }] });
    let before = p.mock.calls("POST", "/margincalculator").len();
    let (x, y) = tokio::join!(
        tpost(&p, "margin-calc", same.clone()),
        tpost(&p, "margin-calc", same)
    );
    let mut flags = [x.json()["cached"].clone(), y.json()["cached"].clone()];
    flags.sort_by_key(|f| f.to_string());
    assert_eq!(flags, [json!(false), json!(true)]);
    assert_eq!(p.mock.calls("POST", "/margincalculator").len(), before + 1);
}
