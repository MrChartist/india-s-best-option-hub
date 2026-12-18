//! Integration tests: `serve()` on port 0 against a local mock of NSE, Yahoo and Dhan (no network).
//! Every Dhan key here is an obvious fake.

use std::net::SocketAddr;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::Response;
use axum::Router;
use serde_json::{json, Value};

const FIX: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures");

fn fixture(name: &str) -> Vec<u8> {
    std::fs::read(format!("{FIX}/{name}")).unwrap()
}

// ── Mock upstream ─────────────────────────────────────────────────────────────────────────────

#[derive(Default)]
struct Mock {
    hits: Mutex<Vec<String>>,
    /// Requests to the API that carried the session cookie.
    with_cookie: AtomicUsize,
    /// www.nseindia.com answers 403 to everything (Akamai block).
    nse_blocked: AtomicBool,
    /// NSE API answers 500 (to exercise last-good copies).
    nse_down: AtomicBool,
    /// Delay (ms) before Yahoo answers (to exercise coalescing).
    yahoo_delay_ms: AtomicUsize,
    /// The Dhan API answers 500.
    dhan_down: AtomicBool,
    /// Delay (ms) before Dhan answers.
    dhan_delay_ms: AtomicUsize,
    /// Dhan calls: (path after /dhan, client-id header, request body).
    dhan_calls: Mutex<Vec<(String, String, Value)>>,
}

impl Mock {
    fn count(&self, needle: &str) -> usize {
        self.hits
            .lock()
            .unwrap()
            .iter()
            .filter(|h| h.contains(needle))
            .count()
    }

    fn dhan_calls(&self, api: &str) -> Vec<(String, Value)> {
        self.dhan_calls
            .lock()
            .unwrap()
            .iter()
            .filter(|(a, _, _)| a == api)
            .map(|(_, c, b)| (c.clone(), b.clone()))
            .collect()
    }
}

/// IST midnight of today, in epoch seconds (how Dhan stamps daily candles).
fn ist_midnight_today_sec() -> i64 {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64;
    (now + 19_800).div_euclid(86_400) * 86_400 - 19_800
}

/// Civil date (y, m, d) of a day number since 1970-01-01.
fn civil(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

async fn dhan_mock(m: &Mock, api: &str, req: Request) -> Response {
    let (client, token) = {
        let hdr = |k: &str| {
            req.headers()
                .get(k)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .to_string()
        };
        (hdr("client-id"), hdr("access-token"))
    };
    let bytes = axum::body::to_bytes(req.into_body(), 1 << 20)
        .await
        .unwrap();
    let body: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    m.dhan_calls
        .lock()
        .unwrap()
        .push((api.to_string(), client, body.clone()));
    let delay = m.dhan_delay_ms.load(Ordering::SeqCst);
    if delay > 0 {
        tokio::time::sleep(Duration::from_millis(delay as u64)).await;
    }
    let json_ct = "application/json";
    if m.dhan_down.load(Ordering::SeqCst) {
        return reply(500, "text/html", "<html><body>Bad gateway</body></html>");
    }
    if token.contains("badtoken") {
        return reply(
            200,
            json_ct,
            r#"{"errorType":"Invalid_Authentication","errorCode":"DH-901","errorMessage":"Access token is invalid or expired"}"#,
        );
    }
    if token.contains("future") {
        // server/proxyChainMulti.test.mjs: three upcoming weekly expiries; the second one fails.
        let days = ist_midnight_today_sec() / 86_400 + 1;
        let iso = |d: i64| {
            let (y, m, dd) = civil(d);
            format!("{y:04}-{m:02}-{dd:02}")
        };
        let exp: Vec<String> = [7, 14, 21].iter().map(|k| iso(days + k)).collect();
        return match api {
            "optionchain/expirylist" => reply(
                200,
                json_ct,
                json!({ "status": "success", "data": exp }).to_string(),
            ),
            "optionchain" if body["Expiry"] == exp[1] => reply(500, "text/plain", "upstream broke"),
            "optionchain" => reply(200, json_ct, fixture("dhan_option_chain.json")),
            _ => reply(404, json_ct, "{}"),
        };
    }
    if token.contains("ratelimit") && api == "optionchain" {
        let mut r = reply(
            429,
            json_ct,
            r#"{"errorCode":"DH-904","errorMessage":"Too many requests"}"#,
        );
        r.headers_mut()
            .insert(header::RETRY_AFTER, "30".parse().unwrap());
        return r;
    }
    match api {
        "optionchain/expirylist" => {
            if body["UnderlyingScrip"] == 25 {
                reply(200, json_ct, r#"{"data":[],"status":"success"}"#)
            } else {
                reply(
                    200,
                    json_ct,
                    r#"{"data":["2025-11-04","2025-10-28","2025-11-25"],"status":"success"}"#,
                )
            }
        }
        "optionchain" => {
            if body["Expiry"] == "2025-11-25" {
                reply(
                    200,
                    json_ct,
                    r#"{"data":{"last_price":1,"oc":{}},"status":"success"}"#,
                )
            } else {
                reply(200, json_ct, fixture("dhan_option_chain.json"))
            }
        }
        "marketfeed/ltp" => reply(
            200,
            json_ct,
            r#"{"data":{"IDX_I":{"13":{"last_price":25321.35}}},"status":"success"}"#,
        ),
        "marketfeed/ohlc" => reply(200, json_ct, fixture("dhan_ohlc.json")),
        "charts/historical" => {
            let t = ist_midnight_today_sec();
            let out = json!({ "open": [1, 2, 3], "high": [1, 2, 3], "low": [1, 2, 3], "close": [25100.5, 25200.25, 25300], "volume": [0, 0, 0], "timestamp": [t - 2 * 86_400, t - 86_400, t], "echo": body });
            reply(200, json_ct, out.to_string())
        }
        "charts/intraday" => {
            let out =
                json!({ "open": [1], "close": [2], "timestamp": [1_761_018_300], "echo": body });
            reply(200, json_ct, out.to_string())
        }
        _ => reply(
            404,
            json_ct,
            r#"{"errorCode":"DH-404","errorMessage":"no route"}"#,
        ),
    }
}

fn reply(status: u16, ctype: &str, body: impl Into<Body>) -> Response {
    let mut r = Response::new(body.into());
    *r.status_mut() = StatusCode::from_u16(status).unwrap();
    r.headers_mut()
        .insert(header::CONTENT_TYPE, ctype.parse().unwrap());
    r
}

async fn mock_handler(State(m): State<Arc<Mock>>, req: Request) -> Response {
    let path = req.uri().path().to_string();
    let full = req.uri().to_string();
    m.hits.lock().unwrap().push(full.clone());
    if let Some(api) = path.strip_prefix("/dhan/") {
        let api = api.to_string();
        return dhan_mock(&m, &api, req).await;
    }
    if path == "/dhanimg/api-data/api-scrip-master.csv" {
        return reply(200, "text/csv", fixture("dhan_scrip_master.csv"));
    }
    let cookie = req
        .headers()
        .get("cookie")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let json_ct = "application/json";
    if path.starts_with("/nse") && m.nse_blocked.load(Ordering::SeqCst) {
        return reply(
            403,
            "text/html",
            "<html><body><h1>Access Denied</h1> You don't have permission</body></html>",
        );
    }
    match path.as_str() {
        "/nse/" => {
            let mut r = reply(200, "text/html", "<html>home</html>");
            r.headers_mut().append(
                header::SET_COOKIE,
                "nsit=abc123; Path=/; HttpOnly".parse().unwrap(),
            );
            r.headers_mut()
                .append(header::SET_COOKIE, "nseappid=xyz; Path=/".parse().unwrap());
            return r;
        }
        "/nse/option-chain" => {
            let mut r = reply(200, "text/html", "<html>oc</html>");
            r.headers_mut()
                .append(header::SET_COOKIE, "bm_sv=qwe; Path=/".parse().unwrap());
            return r;
        }
        _ => {}
    }
    if let Some(api) = path.strip_prefix("/nse/api/") {
        if !cookie.contains("nsit=abc123") {
            return reply(401, json_ct, r#"{"error":"no session"}"#);
        }
        m.with_cookie.fetch_add(1, Ordering::SeqCst);
        if m.nse_down.load(Ordering::SeqCst) {
            return reply(500, "text/html", "<html><body>Internal error</body></html>");
        }
        return match api {
            "option-chain-contract-info" => reply(200, json_ct, fixture("nse_contract_info.json")),
            "option-chain-v3" => reply(200, json_ct, fixture("nse_oc_v3.json")),
            "allIndices" => reply(200, json_ct, fixture("nse_all_indices.json")),
            "live-analysis-oi-spurts-underlyings" => {
                reply(200, json_ct, fixture("nse_oi_spurts_underlyings.json"))
            }
            "historical/vixhistory" => reply(200, json_ct, fixture("nse_vix_history.json")),
            _ => reply(404, json_ct, "{}"),
        };
    }
    if path == "/arch/content/fo/fo_secban.csv" {
        return reply(200, "text/csv", fixture("fo_secban.csv"));
    }
    if path.starts_with("/arch/content/nsccl/fao_participant_oi_") {
        return reply(200, "text/csv", fixture("participant_oi.csv"));
    }
    if path.starts_with("/arch/archives/nsccl/mwpl/combineoi_") {
        return reply(
            200,
            "application/zip",
            proxy_rs::testutil::zip_one("c.csv", &fixture("mwpl.csv"), true),
        );
    }
    if path.starts_with("/arch/content/fo/BhavCopy_NSE_FO_0_0_0_") {
        return reply(
            200,
            "application/zip",
            proxy_rs::testutil::zip_one("b.csv", &fixture("bhavcopy_fo.csv"), false),
        );
    }
    if let Some(sym) = path.strip_prefix("/yahoo/v8/finance/chart/") {
        let delay = m.yahoo_delay_ms.load(Ordering::SeqCst);
        if delay > 0 {
            tokio::time::sleep(Duration::from_millis(delay as u64)).await;
        }
        return match sym {
            "%5ENSEI" => reply(200, json_ct, fixture("yahoo_chart_nifty.json")),
            "%5EINDIAVIX" => reply(200, json_ct, fixture("yahoo_chart_vix.json")),
            "TCS.NS" => {
                let mut r = reply(429, json_ct, "{}");
                r.headers_mut()
                    .insert(header::RETRY_AFTER, "30".parse().unwrap());
                r
            }
            _ => reply(404, json_ct, r#"{"chart":{"result":null}}"#),
        };
    }
    reply(404, "text/plain", "no route")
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

// ── Proxy under test ──────────────────────────────────────────────────────────────────────────

struct Proxy {
    base: String,
    addr: SocketAddr,
    mock: Arc<Mock>,
    handle: Option<proxy_rs::ServerHandle>,
}

impl Drop for Proxy {
    fn drop(&mut self) {
        if let Some(h) = self.handle.take() {
            h.shutdown();
        }
    }
}

/// A WebSocket server that accepts every connection and stays silent: the live feed of tests that
/// are not about it (the `.env` keys make the proxy connect on start; never to the internet).
async fn silent_feed() -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        while let Ok((tcp, _)) = listener.accept().await {
            tokio::spawn(async move {
                use futures_util::StreamExt;
                if let Ok(mut ws) = tokio_tungstenite::accept_async(tcp).await {
                    while let Some(Ok(_)) = ws.next().await {}
                }
            });
        }
    });
    format!("ws://{addr}")
}

async fn start_with(f: impl FnOnce(&mut proxy_rs::Config)) -> Proxy {
    let (mock_base, mock) = start_mock().await;
    let feed = silent_feed().await;
    let mut cfg = proxy_rs::Config {
        port: 0,
        warm_nse_session: false,
        upstreams: proxy_rs::Upstreams {
            nse_base: format!("{mock_base}/nse"),
            nse_archives_base: format!("{mock_base}/arch"),
            yahoo_base: format!("{mock_base}/yahoo"),
            dhan_base: format!("{mock_base}/dhan"),
            dhan_images_base: format!("{mock_base}/dhanimg"),
            dhan_feed_url: feed.clone(),
            kite_ws_url: feed,
            kite_api_base: format!("{mock_base}/kite"),
        },
        ..Default::default()
    };
    f(&mut cfg);
    let handle = proxy_rs::serve(cfg).await.unwrap();
    let addr = handle.addr;
    Proxy {
        base: format!("http://{addr}"),
        addr,
        mock,
        handle: Some(handle),
    }
}

async fn start() -> Proxy {
    start_with(|_| {}).await
}

struct Got {
    status: u16,
    headers: HeaderMap,
    text: String,
}

impl Got {
    fn json(&self) -> Value {
        serde_json::from_str(&self.text).unwrap_or_else(|e| panic!("not JSON ({e}): {}", self.text))
    }
    fn header(&self, name: &str) -> Option<&str> {
        self.headers.get(name).and_then(|v| v.to_str().ok())
    }
}

async fn req(p: &Proxy, method: &str, path: &str, headers: &[(&str, &str)]) -> Got {
    let client = reqwest::Client::builder().no_proxy().build().unwrap();
    let mut r = client.request(method.parse().unwrap(), format!("{}{path}", p.base));
    for (k, v) in headers {
        r = r.header(*k, *v);
    }
    let res = r.send().await.unwrap();
    let status = res.status().as_u16();
    let headers = res.headers().clone();
    Got {
        status,
        headers,
        text: res.text().await.unwrap(),
    }
}

async fn get(p: &Proxy, path: &str) -> Got {
    req(p, "GET", path, &[]).await
}

fn assert_json_no_store(g: &Got) {
    assert_eq!(
        g.header("content-type"),
        Some("application/json; charset=utf-8"),
        "{}",
        g.text
    );
    assert_eq!(g.header("cache-control"), Some("no-store"));
}

// ── Security model ────────────────────────────────────────────────────────────────────────────

#[tokio::test]
async fn binds_loopback_on_a_free_port() {
    let p = start().await;
    assert!(p.addr.ip().is_loopback());
    assert_ne!(p.addr.port(), 0);
}

#[tokio::test]
async fn health_shape() {
    let p = start().await;
    let g = req(&p, "GET", "/health", &[("Origin", "tauri://localhost")]).await;
    assert_eq!(g.status, 200);
    assert_json_no_store(&g);
    assert_eq!(
        g.header("access-control-allow-origin"),
        Some("tauri://localhost")
    );
    let h = g.json();
    assert_eq!(h["status"], "ok");
    assert_eq!(h["version"], "2.0.0");
    assert_eq!(h["native"], true);
    assert_eq!(h["engine"], "rust");
    assert!(h["uptime"].is_number());
    assert_eq!(h["websocket"]["dhanConnected"], false);
    assert_eq!(h["recorder"]["enabled"], false);
    assert_eq!(
        h["sources"],
        json!({ "dhan": false, "nse": true, "yahoo": true })
    );
    assert_eq!(h["security"]["host"], "127.0.0.1");
    let origins: Vec<&str> = h["security"]["allowedOrigins"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap())
        .collect();
    for o in [
        "http://localhost:8080",
        "http://127.0.0.1:5173",
        "tauri://localhost",
        "http://tauri.localhost",
        "https://tauri.localhost",
        "capacitor://localhost",
    ] {
        assert!(origins.contains(&o), "{o} missing");
    }
    for s in ["dhan", "nse", "bse", "yahoo"] {
        assert!(h["upstreams"][s].is_object());
    }
    assert_eq!(
        h["cache"],
        json!({ "entries": 0, "lastGood": 0, "inflight": 0 })
    );
}

#[tokio::test]
async fn host_and_origin_allowlists() {
    let p = start_with(|c| c.extra_origins = vec!["https://app.example.com/".into()]).await;
    let g = req(&p, "GET", "/health", &[("Host", "evil.example")]).await;
    assert_eq!(g.status, 403);
    assert_json_no_store(&g);
    assert_eq!(
        g.json(),
        json!({ "error": "Host not allowed", "reason": "Add this host to PROXY_ALLOWED_HOSTS" })
    );
    assert!(g.header("access-control-allow-origin").is_none());

    let g = req(&p, "GET", "/health", &[("Host", "localhost:4002")]).await;
    assert_eq!(g.status, 200);

    let g = req(&p, "GET", "/health", &[("Origin", "https://evil.example")]).await;
    assert_eq!(g.status, 403);
    assert_eq!(
        g.json(),
        json!({ "error": "Origin not allowed", "reason": "Add https://evil.example to PROXY_ALLOWED_ORIGINS" })
    );
    assert!(g.header("access-control-allow-origin").is_none());

    for origin in [
        "http://localhost:8080",
        "http://tauri.localhost",
        "https://tauri.localhost",
        "capacitor://localhost",
        "https://app.example.com",
    ] {
        let g = req(&p, "GET", "/health", &[("Origin", origin)]).await;
        assert_eq!(g.status, 200, "{origin}");
        assert_eq!(g.header("access-control-allow-origin"), Some(origin));
        assert_eq!(g.header("vary"), Some("Origin"));
    }
    // No Origin (curl, same machine): allowed, no CORS headers.
    let g = get(&p, "/health").await;
    assert_eq!(g.status, 200);
    assert!(g.header("access-control-allow-origin").is_none());
}

#[tokio::test]
async fn preflight_and_method_rules() {
    let p = start().await;
    let g = req(
        &p,
        "OPTIONS",
        "/api/nse-proxy",
        &[
            ("Origin", "http://localhost:5173"),
            ("Access-Control-Request-Method", "GET"),
        ],
    )
    .await;
    assert_eq!(g.status, 204);
    assert_eq!(g.text, "");
    assert_eq!(
        g.header("access-control-allow-origin"),
        Some("http://localhost:5173")
    );
    assert_eq!(
        g.header("access-control-allow-methods"),
        Some("GET, POST, OPTIONS")
    );
    assert_eq!(
        g.header("access-control-allow-headers"),
        Some(
            "Content-Type, x-dhan-client-id, x-dhan-access-token, x-broker-credentials, x-priority"
        )
    );
    assert_eq!(g.header("access-control-max-age"), Some("600"));

    let g = req(&p, "PUT", "/health", &[]).await;
    assert_eq!(
        (g.status, g.json()),
        (405, json!({ "error": "Method not allowed" }))
    );
    let g = req(&p, "POST", "/api/nse-proxy", &[]).await;
    assert_eq!(
        (g.status, g.json()),
        (405, json!({ "error": "Method not allowed" }))
    );
    let g = get(&p, "/api/broker-session-login").await;
    assert_eq!(g.status, 405);
    assert_eq!(g.header("allow"), Some("POST"));
    assert_eq!(
        g.json(),
        json!({ "error": "Method not allowed", "reason": "Use POST with a JSON body" })
    );
    let g = get(&p, "/api/dhan-proxy?endpoint=place-order").await;
    assert_eq!((g.status, g.header("allow")), (405, Some("POST")));
}

#[tokio::test]
async fn per_ip_rate_limit() {
    let p = start().await;
    // One client for the burst: building a client loads the platform's root store (about 20 ms),
    // which would let the bucket refill between requests.
    let client = reqwest::Client::builder().no_proxy().build().unwrap();
    let mut limited = None;
    for _ in 0..120 {
        let res = client.get(format!("{}/nope", p.base)).send().await.unwrap();
        if res.status().as_u16() == 429 {
            limited = Some(res);
            break;
        }
    }
    let res = limited.expect("token bucket never ran dry");
    assert_eq!(
        res.headers()
            .get("retry-after")
            .and_then(|v| v.to_str().ok()),
        Some("1")
    );
    let body: serde_json::Value = serde_json::from_slice(&res.bytes().await.unwrap()).unwrap();
    assert_eq!(
        body,
        json!({ "error": "Too many requests", "reason": "Slow down: per-IP rate limit" })
    );
}

// ── 404 / 503 / 400 shapes ────────────────────────────────────────────────────────────────────

#[tokio::test]
async fn not_found_and_not_ported() {
    let p = start().await;
    let g = get(&p, "/nope").await;
    assert_eq!(g.status, 404);
    assert_json_no_store(&g);
    assert_eq!(
        g.text,
        r#"{"error":"Not found","routes":["/api/dhan-proxy","/api/broker-proxy","/api/broker-test-connection","/api/broker-capabilities","/api/broker-session-login","/api/nse-proxy","/api/yahoo-chart","/api/x/*","/api/x/snapshots.csv","/api/test-connection","/health","/ws"]}"#
    );

    for path in [
        "/api/broker-proxy?broker=zerodha",
        "/api/broker-capabilities",
        "/api/broker-test-connection?broker=dhan",
    ] {
        let g = get(&p, path).await;
        assert_eq!(g.status, 503, "{path}");
        assert_json_no_store(&g);
        let b = g.json();
        assert_eq!(b["error"], "Not available in the native build yet");
        assert!(b["reason"].as_str().unwrap().contains("not ported"));
    }
    let g = req(&p, "POST", "/api/broker-session-login?broker=zerodha", &[]).await;
    assert_eq!(g.status, 503);

    let g = get(&p, "/api/x/nope").await;
    assert_eq!(g.status, 404);
    assert_eq!(g.json()["meta"]["reason"], "Unknown /api/x route");

    let g = get(&p, "/api/x/oi-spurts?type=bad").await;
    assert_eq!(g.status, 400);
    assert_eq!(g.json()["meta"]["reason"], "Invalid type: bad");

    let g = get(&p, "/api/yahoo-chart?symbol=bad%20sym").await;
    assert_eq!(g.status, 400);
    assert_eq!(
        g.text,
        r#"{"status":"error","error":"Bad request","reason":"Invalid symbol: bad sym"}"#
    );
    assert_eq!(
        p.mock.hits.lock().unwrap().len(),
        0,
        "no upstream call for rejected input"
    );
}

#[tokio::test]
async fn background_engine_is_not_ported() {
    let p = start().await;
    for (method, path) in [
        ("GET", "/api/x/engine/status"),
        ("GET", "/api/x/engine/log?since=0"),
        ("POST", "/api/x/engine/alerts"),
        ("POST", "/api/x/engine/paper"),
        ("POST", "/api/x/engine/telegram"),
        ("POST", "/api/x/engine/telegram/test"),
    ] {
        let g = req(&p, method, path, &[("content-type", "application/json")]).await;
        assert_eq!(g.status, 501, "{method} {path}");
        assert_json_no_store(&g);
        let b = g.json();
        assert_eq!(b["code"], "ENGINE_NOT_PORTED");
        assert_eq!(b["data"], serde_json::Value::Null);
        assert!(b["meta"]["reason"]
            .as_str()
            .unwrap()
            .contains("npm run proxy"));
    }
    // The bare prefix is an unknown /api/x route, as in Node.
    assert_eq!(get(&p, "/api/x/engine").await.status, 404);
    assert_eq!(p.mock.hits.lock().unwrap().len(), 0);
}

#[tokio::test]
async fn iv_history_and_recorder_config_are_not_ported() {
    let p = start().await;
    for (method, path, code) in [
        (
            "GET",
            "/api/x/iv-history?symbol=NIFTY&days=30",
            "IV_HISTORY_NOT_PORTED",
        ),
        ("GET", "/api/x/iv-history", "IV_HISTORY_NOT_PORTED"),
        (
            "GET",
            "/api/x/recorder/config",
            "RECORDER_CONFIG_NOT_PORTED",
        ),
        (
            "POST",
            "/api/x/recorder/config",
            "RECORDER_CONFIG_NOT_PORTED",
        ),
    ] {
        let g = req(&p, method, path, &[("content-type", "application/json")]).await;
        assert_eq!(g.status, 501, "{method} {path}");
        assert_json_no_store(&g);
        let b = g.json();
        assert_eq!(b["code"], code);
        assert_eq!(b["data"], serde_json::Value::Null);
        assert_eq!(b["meta"]["stale"], true);
        assert!(b["meta"]["reason"]
            .as_str()
            .unwrap()
            .contains("npm run proxy"));
    }
    assert_eq!(p.mock.hits.lock().unwrap().len(), 0);
}

// ── Yahoo ─────────────────────────────────────────────────────────────────────────────────────

#[tokio::test]
async fn yahoo_chart_normalised_cached_and_coalesced() {
    let p = start().await;
    p.mock.yahoo_delay_ms.store(200, Ordering::SeqCst);
    let path = "/api/yahoo-chart?symbol=NIFTY&interval=D&fromDate=2025-10-01&toDate=2025-10-21";
    let (a, b) = tokio::join!(get(&p, path), get(&p, path));
    assert_eq!((a.status, b.status), (200, 200));
    assert_json_no_store(&a);
    let expected = String::from_utf8(fixture("yahoo_chart_nifty.expected.json")).unwrap();
    assert_eq!(a.text, expected.trim_end());
    assert_eq!(b.text, a.text);
    assert_eq!(
        p.mock.count("/yahoo/"),
        1,
        "concurrent identical requests share one upstream call"
    );
    let c = get(&p, path).await;
    assert_eq!(c.text, a.text);
    assert_eq!(p.mock.count("/yahoo/"), 1, "served from cache");
    // period1/period2 are IST calendar days.
    let hit = p.mock.hits.lock().unwrap()[0].clone();
    assert!(hit.contains("/v8/finance/chart/%5ENSEI?period1=1759257000&period2=1761071399&interval=1d&includePrePost=false"), "{hit}");
}

#[tokio::test]
async fn yahoo_errors_and_429_backoff() {
    let p = start().await;
    let g = get(&p, "/api/yahoo-chart?symbol=RELIANCE").await;
    assert_eq!(g.status, 502);
    assert_eq!(
        g.text,
        r#"{"error":"Yahoo Finance unavailable","reason":"yahoo HTTP 404: {\"chart\":{\"result\":null}}"}"#
    );

    let g = get(&p, "/api/yahoo-chart?symbol=TCS").await;
    assert_eq!(g.json()["reason"], "yahoo HTTP 429: {}");
    let before = p.mock.count("/yahoo/");
    let g = get(&p, "/api/yahoo-chart?symbol=INFY").await;
    assert_eq!(g.status, 502);
    assert_eq!(g.json()["reason"], "yahoo rate-limited; retry after 30s");
    assert_eq!(
        p.mock.count("/yahoo/"),
        before,
        "blocked calls never reach Yahoo"
    );
    let h = get(&p, "/health").await.json();
    assert!(h["upstreams"]["yahoo"]["blockedUntil"].is_number());
    assert_eq!(h["upstreams"]["yahoo"]["lastError"], "yahoo HTTP 429: {}");
}

// ── NSE ───────────────────────────────────────────────────────────────────────────────────────

#[tokio::test]
async fn nse_option_chain_with_session() {
    let p = start().await;
    let g = get(&p, "/api/nse-proxy?endpoint=option-chain&symbol=NIFTY").await;
    assert_eq!(g.status, 200, "{}", g.text);
    assert_json_no_store(&g);
    let b = g.json();
    assert_eq!(
        b["records"]["expiryDates"],
        json!(["28-Oct-2025", "04-Nov-2025", "25-Nov-2025"])
    );
    assert_eq!(b["records"]["underlyingValue"], json!(25145.1));
    assert_eq!(b["records"]["data"][0]["expiryDate"], "28-Oct-2025");
    assert_eq!(b["records"]["data"][1]["expiryDate"], "28-Oct-2025");
    assert_eq!(
        b["filtered"],
        json!({ "CE": { "totOI": 91234, "totVol": 456789 }, "PE": { "totOI": 110711, "totVol": 12345 } })
    );
    assert!(
        g.text.contains(r#""lastPrice":215,"#),
        "JS number formatting: {}",
        g.text
    );
    // Warm-up pages first, then the APIs with the session cookie.
    let hits = p.mock.hits.lock().unwrap().clone();
    assert_eq!(&hits[..2], &["/nse/", "/nse/option-chain"]);
    assert!(
        hits[3].contains("option-chain-v3?type=Indices&symbol=NIFTY&expiry=28-Oct-2025"),
        "{hits:?}"
    );
    assert_eq!(p.mock.with_cookie.load(Ordering::SeqCst), 2);

    let g = get(&p, "/api/nse-proxy?endpoint=option-chain&symbol=SENSEX").await;
    assert_eq!(g.status, 502);
    assert_eq!(
        g.json()["reason"],
        "SENSEX trades on BSE; NSE has no chain. Add Dhan keys for BSE indices."
    );
}

#[tokio::test]
async fn nse_simple_endpoint_and_last_good_from_disk() {
    let dir = std::env::temp_dir().join(format!("proxy-rs-it-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    // A last-good copy as the Node proxy (or a previous run) writes it.
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64
        - 60_000;
    std::fs::write(
        dir.join("lastgood_nse_oc_NIFTY_near.json"),
        format!(r#"{{"key":"lastgood:nse:oc:NIFTY:near","data":{{"records":{{"data":[1]}}}},"source":"nse","timestamp":{ts}}}"#),
    )
    .unwrap();
    let d = dir.clone();
    let p = start_with(move |c| c.cache_dir = Some(d)).await;
    p.mock.nse_down.store(true, Ordering::SeqCst);

    let g = get(&p, "/api/nse-proxy?endpoint=option-chain&symbol=NIFTY").await;
    assert_eq!(g.status, 200);
    assert_eq!(
        g.text,
        format!(r#"{{"records":{{"data":[1]}},"stale":true,"cachedAt":{ts}}}"#)
    );

    let g = get(&p, "/api/nse-proxy?endpoint=indices").await;
    assert_eq!(g.status, 502);
    assert_eq!(
        g.text,
        r#"{"error":"NSE indices unavailable","reason":"nse HTTP 500: Internal error"}"#
    );

    p.mock.nse_down.store(false, Ordering::SeqCst);
    let g = get(&p, "/api/nse-proxy?endpoint=indices").await;
    assert_eq!(g.status, 200);
    // Passed through as JSON.parse/JSON.stringify would: same keys and order, JS number formatting.
    let want = String::from_utf8(fixture("nse_all_indices.json"))
        .unwrap()
        .trim_end()
        .replace("25100.0", "25100");
    assert_eq!(g.text, want);
    // Saved for next time.
    assert!(dir.join("lastgood_nse_indices.json").exists());
    drop(p);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn nse_block_backs_off() {
    let p = start().await;
    p.mock.nse_blocked.store(true, Ordering::SeqCst);
    let g = get(&p, "/api/nse-proxy?endpoint=option-chain&symbol=NIFTY").await;
    assert_eq!(g.status, 502);
    let r = g.json()["reason"].as_str().unwrap().to_string();
    assert!(r.starts_with("nse HTTP 403: Access Denied"), "{r}");
    let before = p.mock.hits.lock().unwrap().len();
    let g = get(&p, "/api/nse-proxy?endpoint=indices").await;
    assert_eq!(
        g.json()["reason"],
        "NSE website is blocking this network (HTTP 403). Retrying in 60s"
    );
    assert_eq!(
        p.mock.hits.lock().unwrap().len(),
        before,
        "no request while backing off"
    );
    // Archives are a different host and keep working.
    let g = get(&p, "/api/x/ban-list").await;
    assert_eq!(g.status, 200);
}

// ── /api/x envelopes ──────────────────────────────────────────────────────────────────────────

#[tokio::test]
async fn envelopes() {
    let p = start().await;
    let g = get(&p, "/api/x/ban-list").await;
    assert_eq!(g.status, 200);
    assert_json_no_store(&g);
    let b = g.json();
    assert_eq!(
        b["data"],
        json!({ "date": "2025-10-21", "symbols": ["RBLBANK", "SAIL", "M&M"] })
    );
    assert_eq!(
        (b["meta"]["source"].as_str(), b["meta"]["stale"].as_bool()),
        (Some("nse"), Some(false))
    );

    let b = get(&p, "/api/x/mwpl").await.json();
    let rows = b["data"].as_array().unwrap();
    assert_eq!(
        rows[0],
        json!({ "symbol": "RBLBANK", "mwplPct": 95.51, "mwpl": 104_573_280, "oi": 99_876_543, "limitNextDay": 0 })
    );
    assert_eq!(rows.len(), 3);

    let b = get(&p, "/api/x/bhavcopy-fo?date=2025-10-20&symbol=NIFTY")
        .await
        .json();
    assert_eq!(b["data"].as_array().unwrap().len(), 4);
    assert_eq!(b["meta"]["asOf"], json!(1_760_965_200_000i64)); // 2025-10-20 18:30 IST
    assert_eq!(b["data"][0]["type"], "FUT");
    assert_eq!(
        b["data"][1],
        json!({ "symbol": "NIFTY", "expiry": "2025-10-28", "strike": 25000, "type": "CE", "close": 215, "settle": 215, "oi": 51234, "chgOi": -1200, "volume": 456789, "underlyingClose": 25145.1 })
    );

    let b = get(&p, "/api/x/participant-oi?date=2025-10-20")
        .await
        .json();
    assert_eq!(b["data"].as_array().unwrap().len(), 4);
    assert_eq!(b["data"][0]["futIdxLong"], json!(234_567));

    let b = get(&p, "/api/x/oi-spurts").await.json();
    assert_eq!(b["data"][0]["chgOiPct"], json!(23.45));
    assert_eq!(b["data"][1]["symbol"], "SAIL");

    let b = get(&p, "/api/x/vix-history?days=30").await.json();
    assert_eq!(b["meta"]["source"], "nse");
    assert_eq!(
        b["data"],
        json!([{ "date": "2025-10-17", "close": 11.6, "open": 11.6, "high": 12.1 }, { "date": "2025-10-20", "close": 11.5, "open": 11.3 }])
    );

    // A failed fetch with no last-good copy: 502 envelope.
    let g = get(&p, "/api/x/oi-spurts?type=contracts").await;
    assert_eq!(g.status, 502);
    let b = g.json();
    assert_eq!(b["data"], Value::Null);
    assert_eq!(b["meta"]["stale"], true);
    assert_eq!(b["meta"]["reason"], "nse HTTP 404: {}");
}

#[tokio::test]
async fn vix_history_falls_back_to_yahoo() {
    let p = start().await;
    p.mock.nse_down.store(true, Ordering::SeqCst);
    let b = get(&p, "/api/x/vix-history?days=10").await.json();
    assert_eq!(b["meta"]["source"], "yahoo");
    assert_eq!(
        b["meta"]["reason"],
        "NSE unavailable (nse HTTP 500: Internal error); Yahoo Finance used"
    );
    assert_eq!(
        b["data"][1],
        json!({ "date": "2025-10-20", "close": 11.73, "open": 11.46, "high": 12, "low": 11.1 })
    );
}

// ── /ws ───────────────────────────────────────────────────────────────────────────────────────

#[tokio::test]
async fn websocket_status_and_errors() {
    use futures_util::{SinkExt, StreamExt};
    use tokio_tungstenite::tungstenite::Message;

    let p = start().await;
    let url = format!("ws://{}/ws", p.addr);
    let (mut ws, _) = tokio_tungstenite::connect_async(&url).await.unwrap();
    let first = tokio::time::timeout(Duration::from_secs(5), ws.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    // No keys anywhere: Node's status with the seven pinned index instruments.
    assert_eq!(
        first.into_text().unwrap().as_str(),
        r#"{"type":"status","connected":false,"dhanConnected":false,"zerodhaConnected":false,"zerodhaMessage":null,"disconnectCode":null,"message":null,"instrumentCount":7}"#
    );
    assert_eq!(
        get(&p, "/health").await.json()["websocket"],
        json!({ "dhanConnected": false, "zerodhaIndexFeed": { "active": false, "connected": false, "reason": null }, "browserClients": 1, "instrumentsSubscribed": 7, "cachedTicks": 0, "lastDisconnectCode": null })
    );
    for (msg, err) in [
        (
            r#"{"type":"configure","clientId":"x","accessToken":"y"}"#,
            "Dhan credentials have an invalid format",
        ),
        (
            r#"{"type":"configure","clientId":"FAKE01"}"#,
            "configure needs clientId and accessToken",
        ),
        (
            r#"{"type":"configure","broker":"zerodha","apiKey":"k-1","accessToken":"t"}"#,
            "configure zerodha needs apiKey and accessToken",
        ),
        (
            r#"{"type":"subscribe","instruments":[]}"#,
            "instruments must be an array of 1-100 items",
        ),
        (
            r#"{"type":"unsubscribe","instruments":[{"ExchangeSegment":"NSE","SecurityId":"1"}]}"#,
            "Invalid instrument in subscribe payload",
        ),
    ] {
        ws.send(Message::Text(msg.into())).await.unwrap();
        let m = tokio::time::timeout(Duration::from_secs(5), ws.next())
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        assert_eq!(
            m.into_text().unwrap().as_str(),
            format!(r#"{{"type":"error","message":"{err}"}}"#)
        );
    }
    ws.close(None).await.unwrap();

    // Cross-site WebSocket hijacking defence: a foreign Origin is refused at the upgrade.
    let mut bad = tokio_tungstenite::tungstenite::client::IntoClientRequest::into_client_request(
        url.as_str(),
    )
    .unwrap();
    bad.headers_mut()
        .insert("Origin", "https://evil.example".parse().unwrap());
    let err = tokio_tungstenite::connect_async(bad).await.unwrap_err();
    assert!(err.to_string().contains("403"), "{err}");
    // A plain GET /ws is not an upgrade: 404 like Node.
    assert_eq!(get(&p, "/ws").await.status, 404);
}

#[tokio::test]
async fn shutdown_stops_listening() {
    let mut p = start().await;
    let addr = p.addr;
    p.handle.take().unwrap().shutdown();
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(tokio::net::TcpStream::connect(addr).await.is_err());
}

// ── Dhan: credential policy ───────────────────────────────────────────────────────────────────

const HDR_ID: &str = "FAKEHDR01";
const HDR_TOKEN: &str = "fake.header.token.not-a-secret-0001";
const ENV_ID: &str = "FAKEENV01";
const ENV_TOKEN: &str = "fake.env.token.not-a-secret-0002";

fn dhan_headers(id: &'static str, token: &'static str) -> [(&'static str, &'static str); 2] {
    [("x-dhan-client-id", id), ("x-dhan-access-token", token)]
}

fn with_env_keys(c: &mut proxy_rs::Config) {
    c.dhan_env = Some(proxy_rs::DhanCredentials {
        client_id: ENV_ID.into(),
        access_token: ENV_TOKEN.into(),
    });
}

const NOT_CONFIGURED: &str =
    r#"{"status":"error","reason":"Dhan credentials not configured (Broker settings or .env)"}"#;

#[tokio::test]
async fn dhan_credentials_from_headers_or_trusted_env() {
    // No keys anywhere: 401 before any cache or upstream.
    let p = start().await;
    for ep in [
        "option-chain",
        "expiry-list",
        "ltp",
        "index-quotes",
        "historical",
    ] {
        let g = get(&p, &format!("/api/dhan-proxy?endpoint={ep}")).await;
        assert_eq!((g.status, g.text.as_str()), (401, NOT_CONFIGURED), "{ep}");
        assert_json_no_store(&g);
    }
    assert_eq!(get(&p, "/health").await.json()["sources"]["dhan"], false);
    let g = get(&p, "/api/test-connection").await;
    assert_eq!(
        (g.status, g.text.as_str()),
        (
            200,
            r#"{"status":"error","message":"No Dhan keys. Add them in Broker settings or .env."}"#
        )
    );

    // Header keys.
    let h = dhan_headers(HDR_ID, HDR_TOKEN);
    let g = req(
        &p,
        "GET",
        "/api/dhan-proxy?endpoint=expiry-list&symbol=nifty",
        &h,
    )
    .await;
    assert_eq!(
        (g.status, g.text.as_str()),
        (
            200,
            r#"{"status":"success","data":["2025-10-28","2025-11-04","2025-11-25"]}"#
        )
    );
    let calls = p.mock.dhan_calls("optionchain/expirylist");
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0].0, HDR_ID);
    assert_eq!(
        calls[0].1,
        json!({ "UnderlyingScrip": 13, "UnderlyingSeg": "IDX_I" })
    );
    let g = req(&p, "GET", "/api/test-connection", &h).await;
    assert_eq!(
        g.text,
        r#"{"status":"success","message":"Dhan API connected (3 NIFTY expiries)"}"#
    );

    // Malformed header keys are a 400 on /api/dhan-proxy (even for instruments), an "error"
    // answer on test-connection, a 400 envelope on chain-multi, and do not affect NSE routes.
    let bad = dhan_headers("x", HDR_TOKEN);
    let g = req(&p, "GET", "/api/dhan-proxy?endpoint=instruments", &bad).await;
    assert_eq!(
        (g.status, g.text.as_str()),
        (
            400,
            r#"{"status":"error","error":"Bad request","reason":"Dhan credentials have an invalid format"}"#
        )
    );
    let g = req(&p, "GET", "/api/test-connection", &bad).await;
    assert_eq!(
        g.text,
        r#"{"status":"error","message":"Dhan credentials have an invalid format"}"#
    );
    let g = req(&p, "GET", "/api/x/chain-multi?symbol=NIFTY", &bad).await;
    assert_eq!(g.status, 400);
    assert_eq!(
        g.json()["meta"]["reason"],
        "Dhan credentials have an invalid format"
    );
    assert_eq!(req(&p, "GET", "/api/x/ban-list", &bad).await.status, 200);

    // Env keys: used for a loopback peer that sends none; header keys still win.
    let p = start_with(with_env_keys).await;
    assert_eq!(get(&p, "/health").await.json()["sources"]["dhan"], true);
    let g = get(&p, "/api/dhan-proxy?endpoint=ltp").await;
    assert_eq!(
        (g.status, g.text.as_str()),
        (
            200,
            r#"{"data":{"IDX_I":{"13":{"last_price":25321.35}}},"status":"success"}"#
        )
    );
    assert_eq!(p.mock.dhan_calls("marketfeed/ltp")[0].0, ENV_ID);
    assert_eq!(
        p.mock.dhan_calls("marketfeed/ltp")[0].1,
        json!({ "IDX_I": [13] })
    );
    let g = req(&p, "GET", "/api/dhan-proxy?endpoint=ltp", &h).await;
    assert_eq!(g.status, 200);
    let ltp = p.mock.dhan_calls("marketfeed/ltp");
    assert_eq!(ltp.len(), 2, "header keys have their own cache entry");
    assert_eq!(ltp[1].0, HDR_ID);
    // A trusted peer may mix a header half with an env half (as in Node).
    let g = req(
        &p,
        "GET",
        "/api/test-connection",
        &[("x-dhan-client-id", HDR_ID)],
    )
    .await;
    assert_eq!(g.json()["status"], "success");
    assert_eq!(
        p.mock
            .dhan_calls("optionchain/expirylist")
            .last()
            .unwrap()
            .0,
        HDR_ID
    );

    // Dhan's own error answers become "Dhan: <message>".
    let g = req(
        &p,
        "GET",
        "/api/test-connection",
        &dhan_headers(HDR_ID, "fake.badtoken.value-000001"),
    )
    .await;
    assert_eq!(
        g.text,
        r#"{"status":"error","message":"Dhan: Access token is invalid or expired"}"#
    );
    let h = get(&p, "/health").await.json();
    assert_eq!(
        h["upstreams"]["dhan"]["lastError"],
        "Dhan: Access token is invalid or expired"
    );
}

/// A non-loopback address of this machine (the default route's source address), if any.
fn lan_ip() -> Option<std::net::IpAddr> {
    let s = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect("10.255.255.255:9").ok()?; // no packet is sent for a UDP connect
    let ip = s.local_addr().ok()?.ip();
    (!ip.is_loopback() && !ip.is_unspecified()).then_some(ip)
}

#[tokio::test]
async fn untrusted_peers_never_get_env_keys() {
    let Some(ip) = lan_ip() else {
        eprintln!("skipped: no non-loopback address on this machine");
        return;
    };
    for trusted in [false, true] {
        let p = start_with(|c| {
            with_env_keys(c);
            c.host = "0.0.0.0".into();
            c.extra_hosts = vec![ip.to_string()];
            if trusted {
                c.trusted_nets = vec![format!("{ip}/32")];
            }
        })
        .await;
        let lan = Proxy {
            base: format!("http://{ip}:{}", p.addr.port()),
            addr: SocketAddr::new(ip, p.addr.port()),
            mock: p.mock.clone(),
            handle: None,
        };
        let g = get(&lan, "/api/dhan-proxy?endpoint=expiry-list").await;
        let g2 = get(&lan, "/api/test-connection").await;
        if trusted {
            assert_eq!(g.status, 200, "{}", g.text);
            assert_eq!(p.mock.dhan_calls("optionchain/expirylist")[0].0, ENV_ID);
            assert_eq!(g2.json()["status"], "success");
        } else {
            // Same answers as Node for an untrusted peer without header keys.
            assert_eq!((g.status, g.text.as_str()), (401, NOT_CONFIGURED));
            assert_eq!(
                g2.text,
                r#"{"status":"error","message":"No Dhan keys. Add them in Broker settings or .env."}"#
            );
            assert!(p.mock.dhan_calls("optionchain/expirylist").is_empty());
            // Header keys still work from anywhere.
            let g = req(
                &lan,
                "GET",
                "/api/dhan-proxy?endpoint=expiry-list",
                &dhan_headers(HDR_ID, HDR_TOKEN),
            )
            .await;
            assert_eq!(g.status, 200);
            assert_eq!(p.mock.dhan_calls("optionchain/expirylist")[0].0, HDR_ID);
            // The live-feed socket is for trusted peers only.
            let err = tokio_tungstenite::connect_async(format!("ws://{ip}:{}/ws", p.addr.port()))
                .await
                .unwrap_err();
            assert!(err.to_string().contains("403"), "{err}");
        }
    }
}

// ── Dhan: data endpoints ──────────────────────────────────────────────────────────────────────

#[tokio::test]
async fn dhan_option_chain_cached_coalesced_and_last_good() {
    let p = start_with(with_env_keys).await;
    p.mock.dhan_delay_ms.store(150, Ordering::SeqCst);
    let path = "/api/dhan-proxy?endpoint=option-chain&symbol=NIFTY&expiry=2025-10-28";
    let (a, b) = tokio::join!(get(&p, path), get(&p, path));
    assert_eq!((a.status, b.status), (200, 200));
    assert_eq!(a.text, b.text);
    assert_eq!(p.mock.dhan_calls("optionchain").len(), 1, "coalesced");
    let body = a.json();
    assert_eq!(body["status"], "success");
    assert_eq!(body["expiry"], "2025-10-28");
    assert_eq!(body["data"]["last_price"], json!(25145.1));
    assert!(a
        .text
        .starts_with(r#"{"status":"success","data":{"last_price":25145.1,"oc":{"25100.000000""#));
    assert_eq!(
        p.mock.dhan_calls("optionchain")[0].1,
        json!({ "UnderlyingScrip": 13, "UnderlyingSeg": "IDX_I", "Expiry": "2025-10-28" })
    );
    get(&p, path).await;
    assert_eq!(p.mock.dhan_calls("optionchain").len(), 1, "cached 3 s");

    // No expiry: the nearest one from the (sorted) expiry list.
    p.mock.dhan_delay_ms.store(0, Ordering::SeqCst);
    let g = get(&p, "/api/dhan-proxy?endpoint=option-chain").await;
    assert_eq!(g.json()["expiry"], "2025-10-28");

    // An empty chain is an error, not a cached empty answer.
    let g = get(
        &p,
        "/api/dhan-proxy?endpoint=option-chain&expiry=2025-11-25",
    )
    .await;
    assert_eq!(
        (g.status, g.text.as_str()),
        (
            502,
            r#"{"status":"error","reason":"Dhan returned an empty option chain"}"#
        )
    );
    // BANKNIFTY has no expiries in the mock.
    let g = get(&p, "/api/dhan-proxy?endpoint=option-chain&symbol=BANKNIFTY").await;
    assert_eq!(
        g.text,
        r#"{"status":"error","reason":"Dhan returned no expiries"}"#
    );
    // Input errors are 400s.
    let g = get(&p, "/api/dhan-proxy?endpoint=option-chain&symbol=TCS").await;
    assert_eq!(
        (g.status, g.json()["reason"].as_str()),
        (400, Some("Unsupported symbol for Dhan: TCS"))
    );
    let g = get(&p, "/api/dhan-proxy?endpoint=expiry-list&symbol=TCS").await;
    assert_eq!(
        g.json()["reason"],
        "Unsupported symbol for Dhan: TCS. Supported: NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, SENSEX, BANKEX"
    );
    let g = get(&p, "/api/dhan-proxy?endpoint=ltp&symbol=TCS").await;
    assert_eq!(
        (g.status, g.json()["reason"].as_str()),
        (400, Some("Unknown index: TCS"))
    );
    let g = get(&p, "/api/dhan-proxy?endpoint=option-chain&expiry=soon").await;
    assert_eq!(g.json()["reason"], "Invalid expiry: soon");

    // Dhan down: last-good copies (stale, afterHours, cachedAt, reason) or 502.
    p.mock.dhan_down.store(true, Ordering::SeqCst);
    tokio::time::sleep(Duration::from_millis(3100)).await;
    let g = get(&p, path).await;
    assert_eq!(g.status, 200);
    let b = g.json();
    assert_eq!(b["stale"], true);
    assert_eq!(b["afterHours"], true);
    assert!(b["cachedAt"].is_number());
    assert_eq!(b["reason"], "dhan HTTP 500: Bad gateway");
    assert_eq!(b["data"]["last_price"], json!(25145.1));
    let keys: Vec<&String> = b.as_object().unwrap().keys().collect();
    assert_eq!(
        keys,
        [
            "status",
            "data",
            "expiry",
            "stale",
            "afterHours",
            "cachedAt",
            "reason"
        ]
    );
    // No expiry: found through the last-good expiry list.
    let g = get(&p, "/api/dhan-proxy?endpoint=option-chain").await;
    assert_eq!((g.status, g.json()["stale"].as_bool()), (200, Some(true)));
    let g = get(
        &p,
        "/api/dhan-proxy?endpoint=option-chain&expiry=2025-11-04",
    )
    .await;
    assert_eq!(
        (g.status, g.text.as_str()),
        (
            502,
            r#"{"status":"error","reason":"dhan HTTP 500: Bad gateway"}"#
        )
    );
    let g = get(&p, "/api/dhan-proxy?endpoint=ltp&symbol=BANKNIFTY").await;
    assert_eq!(g.status, 502);
    // Expiry list (cached 5 min) still answers fresh; another user's key has no copy at all.
    let g = req(
        &p,
        "GET",
        "/api/dhan-proxy?endpoint=expiry-list",
        &dhan_headers(HDR_ID, HDR_TOKEN),
    )
    .await;
    assert_eq!(g.status, 502);
}

#[tokio::test]
async fn dhan_rate_limits_and_queues() {
    let p = start().await;
    let limited = dhan_headers(HDR_ID, "fake.ratelimit.token-00001");
    let path = "/api/dhan-proxy?endpoint=option-chain&expiry=2025-10-28";
    let g = req(&p, "GET", path, &limited).await;
    assert_eq!(
        (g.status, g.text.as_str()),
        (
            502,
            r#"{"status":"error","reason":"dhan HTTP 429: {\"errorCode\":\"DH-904\",\"errorMessage\":\"Too many requests\"}"}"#
        )
    );
    // The option-chain family of that key is held back without another upstream call …
    let g = req(
        &p,
        "GET",
        "/api/dhan-proxy?endpoint=option-chain&expiry=2025-11-04",
        &limited,
    )
    .await;
    let reason = g.json()["reason"].as_str().unwrap().to_string();
    assert!(
        reason.starts_with("dhan rate-limited; retry after "),
        "{reason}"
    );
    assert_eq!(p.mock.dhan_calls("optionchain").len(), 1);
    // … but not its other endpoints, nor other keys.
    assert_eq!(
        req(&p, "GET", "/api/dhan-proxy?endpoint=ltp", &limited)
            .await
            .status,
        200
    );
    let other = dhan_headers(HDR_ID, HDR_TOKEN);
    let t0 = std::time::Instant::now();
    assert_eq!(req(&p, "GET", path, &other).await.status, 200);
    assert!(get(&p, "/health").await.json()["upstreams"]["dhan"]["blockedUntil"].is_number());

    // The option-chain queue runs one request per 3 s and holds at most 8 waiting: the rest are
    // refused at once with a 429 (502 to the caller, no upstream call).
    let expiries: Vec<String> = (1..=12).map(|d| format!("2026-01-{d:02}")).collect();
    let futs = expiries.iter().map(|e| {
        let p = &p;
        async move {
            let path = format!("/api/dhan-proxy?endpoint=option-chain&expiry={e}");
            tokio::time::timeout(
                Duration::from_millis(1500),
                req(p, "GET", &path, &dhan_headers(HDR_ID, HDR_TOKEN)),
            )
            .await
            .ok()
        }
    });
    let done: Vec<Got> = futures_util::future::join_all(futs)
        .await
        .into_iter()
        .flatten()
        .collect();
    let full: Vec<&Got> = done
        .iter()
        .filter(|g| {
            g.text
                .contains("dhan queue full (8 waiting); retry shortly")
        })
        .collect();
    assert!(
        full.len() >= 3,
        "{:?}",
        done.iter().map(|g| &g.text).collect::<Vec<_>>()
    );
    assert!(full.iter().all(|g| g.status == 502));
    // The first request after the earlier one waited for the 3 s spacing.
    assert!(t0.elapsed() >= Duration::from_millis(1400));
}

#[tokio::test]
async fn dhan_historical_instruments_and_trading() {
    let p = start_with(with_env_keys).await;
    // Intraday: at most 90 days per request.
    let g = get(&p, "/api/dhan-proxy?endpoint=historical&securityId=13&interval=5&fromDate=2025-01-01&toDate=2025-10-21").await;
    assert_eq!(g.status, 200);
    let b = g.json();
    assert_eq!(
        (b["status"].as_str(), b["source"].as_str()),
        (Some("success"), Some("dhan"))
    );
    assert_eq!(
        b["data"]["echo"],
        json!({ "securityId": "13", "exchangeSegment": "IDX_I", "instrument": "INDEX", "fromDate": "2025-07-24 09:15:00", "toDate": "2025-10-21 15:30:00", "oi": false, "interval": "5" })
    );
    // Daily, F&O segment: oi on, expiryCode 0.
    let g = get(&p, "/api/dhan-proxy?endpoint=historical&securityId=35001&exchangeSegment=NSE_FNO&instrument=OPTIDX&interval=D&fromDate=2025-10-01%2009:15&toDate=2025-10-21").await;
    assert_eq!(
        g.json()["data"]["echo"],
        json!({ "securityId": "35001", "exchangeSegment": "NSE_FNO", "instrument": "OPTIDX", "fromDate": "2025-10-01", "toDate": "2025-10-21", "oi": true, "expiryCode": 0 })
    );
    for (q, reason) in [
        ("securityId=abc", "Invalid securityId"),
        ("securityId=13&interval=W", "Invalid interval: W"),
        (
            "securityId=13&exchangeSegment=NYSE",
            "Invalid exchangeSegment: NYSE",
        ),
        (
            "securityId=13&fromDate=21-10-2025",
            "Invalid date/time (use yyyy-mm-dd or yyyy-mm-dd HH:MM)",
        ),
    ] {
        let g = get(&p, &format!("/api/dhan-proxy?endpoint=historical&{q}")).await;
        assert_eq!(
            (g.status, g.json()["reason"].as_str()),
            (400, Some(reason)),
            "{q}"
        );
    }

    // Instruments: no keys needed; filtered to NSE_EQ / NSE_FNO / IDX_I / BSE_FNO.
    let p2 = start().await;
    let g = get(&p2, "/api/dhan-proxy?endpoint=instruments").await;
    assert_eq!(g.status, 200);
    let b = g.json();
    assert_eq!(b["count"], 5);
    assert_eq!(
        b["instruments"][1],
        json!({ "securityId": "2885", "symbol": "Reliance", "tradingSymbol": "RELIANCE", "exchangeSegment": "NSE_EQ", "instrumentType": "EQUITY", "lotSize": 1 })
    );
    assert_eq!(b["instruments"][4]["exchangeSegment"], "IDX_I");
    get(&p2, "/api/dhan-proxy?endpoint=instruments").await;
    assert_eq!(p2.mock.count("/dhanimg/"), 1, "cached 1 h");

    let g = get(&p, "/api/dhan-proxy?endpoint=nope").await;
    assert_eq!(
        (g.status, g.json()["reason"].as_str()),
        (400, Some("Unknown endpoint. Use: option-chain, expiry-list, ltp, index-quotes, instruments, historical"))
    );
    let g = get(&p2, "/api/dhan-proxy").await;
    assert_eq!(g.status, 400);

    // Trading stays an honest 503, whatever the keys, and never reaches Dhan.
    let calls_before = p.mock.dhan_calls.lock().unwrap().len();
    for ep in [
        "orders",
        "positions",
        "funds",
        "holdings",
        "trades",
        "order-status",
        "risk-status",
        "panic-lock-state",
    ] {
        let g = get(&p, &format!("/api/dhan-proxy?endpoint={ep}")).await;
        assert_eq!(g.status, 503, "{ep}");
        assert_eq!(g.json()["error"], "Not available in the native build yet");
    }
    for ep in [
        "place-order",
        "cancel-order",
        "modify-order",
        "basket-deploy",
        "risk-arm",
        "risk-disarm",
        "panic-close-all",
        "panic-cancel-all",
        "panic-set-lock",
    ] {
        let g = req(
            &p,
            "POST",
            &format!("/api/dhan-proxy?endpoint={ep}"),
            &[("Content-Type", "application/json")],
        )
        .await;
        assert_eq!(g.status, 503, "{ep}");
        assert!(g.json()["reason"].as_str().unwrap().contains("not ported"));
    }
    assert_eq!(p.mock.dhan_calls.lock().unwrap().len(), calls_before);
    // Method rules still come first.
    assert_eq!(
        req(&p, "POST", "/api/dhan-proxy?endpoint=orders", &[])
            .await
            .status,
        405
    );
    assert_eq!(
        req(&p, "POST", "/api/dhan-proxy?endpoint=ltp", &[])
            .await
            .status,
        405
    );
}

#[tokio::test]
async fn dhan_index_quotes() {
    let p = start_with(with_env_keys).await;
    let g = get(&p, "/api/dhan-proxy?endpoint=index-quotes").await;
    assert_eq!(g.status, 200, "{}", g.text);
    let b = g.json();
    assert_eq!(
        (b["status"].as_str(), b["source"].as_str()),
        (Some("success"), Some("dhan"))
    );
    assert!(b["asOf"].is_number());
    assert_eq!(
        b["data"],
        json!([
            { "symbol": "NIFTY", "securityId": 13, "ltp": 25660.25, "open": 25596.2, "high": 25679.65, "low": 25455.9, "prevClose": 25200.25, "change": 460, "changePercent": 1.83 },
            { "symbol": "BANKNIFTY", "securityId": 25, "ltp": 57713.35, "open": 57540.1, "high": 57790, "low": 57400.5, "prevClose": 25200.25, "change": 32513.1, "changePercent": 129.02 },
            { "symbol": "INDIAVIX", "securityId": 21, "ltp": 11.5225, "open": 11.8, "high": 12, "low": null, "prevClose": 25200.25, "change": -25188.73, "changePercent": -99.95 }
        ])
    );
    assert_eq!(
        p.mock.dhan_calls("marketfeed/ohlc")[0].1,
        json!({ "IDX_I": [13, 25, 27, 442, 21, 51, 69] })
    );
    let hist = p.mock.dhan_calls("charts/historical");
    assert_eq!(hist.len(), 7);
    assert_eq!(hist[0].1["securityId"], "13");
    assert_eq!(hist[0].1["expiryCode"], 0);
    get(&p, "/api/dhan-proxy?endpoint=index-quotes").await;
    assert_eq!(p.mock.dhan_calls("marketfeed/ohlc").len(), 1, "cached 3 s");

    p.mock.dhan_down.store(true, Ordering::SeqCst);
    tokio::time::sleep(Duration::from_millis(3100)).await;
    let g = get(&p, "/api/dhan-proxy?endpoint=index-quotes").await;
    let s = g.json();
    assert_eq!((g.status, s["stale"].as_bool()), (200, Some(true)));
    assert!(s["cachedAt"].is_number());
    assert_eq!(s["data"], b["data"]);
    let g = req(
        &p,
        "GET",
        "/api/dhan-proxy?endpoint=index-quotes",
        &dhan_headers(HDR_ID, HDR_TOKEN),
    )
    .await;
    assert_eq!(
        (g.status, g.text.as_str()),
        (
            502,
            r#"{"status":"error","reason":"dhan HTTP 500: Bad gateway"}"#
        )
    );
}

// ── /api/x/chain-multi ────────────────────────────────────────────────────────────────────────

#[tokio::test]
async fn chain_multi_from_nse_and_dhan() {
    let p = start().await;
    let g = get(&p, "/api/x/chain-multi?symbol=NIFTY&expiries=2025-10-28").await;
    assert_eq!(g.status, 200, "{}", g.text);
    let b = g.json();
    assert_eq!(b["meta"]["source"], "nse");
    assert_eq!(b["data"]["symbol"], "NIFTY");
    assert_eq!(b["data"]["spot"], json!(25145.1));
    let e = &b["data"]["expiries"][0];
    assert_eq!(e["expiry"], "2025-10-28");
    assert_eq!(
        e["chain"][0]["ce"],
        json!({ "ltp": 215, "oi": 51234, "oiChange": -1200, "volume": 456789, "iv": 10.5, "delta": 0, "gamma": 0, "theta": 0, "vega": 0, "bidPrice": 214.9, "askPrice": 215.3, "change": -12.35, "prevClose": 227.35, "pChange": -5.43, "bidQty": 975, "askQty": 1050 })
    );
    for (q, reason) in [
        (
            "expiries=bad",
            "expiries must be next3, all or a comma list of dates",
        ),
        ("symbol=bad%20sym", "Invalid symbol: bad sym"),
    ] {
        let g = get(&p, &format!("/api/x/chain-multi?{q}")).await;
        assert_eq!(
            (g.status, g.json()["meta"]["reason"].as_str()),
            (400, Some(reason)),
            "{q}"
        );
    }
    // As in Node: without keys a bad date in the list is noted like an NSE failure (502).
    let g = get(
        &p,
        "/api/x/chain-multi?symbol=NIFTY&expiries=2025-10-2x,2025",
    )
    .await;
    assert_eq!(
        (g.status, g.json()["meta"]["reason"].as_str()),
        (502, Some("Invalid expiry: 2025-10-2x"))
    );
    let g = get(&p, "/api/x/chain-multi?symbol=NIFTY&expiries=2030-01-01").await;
    assert_eq!(g.status, 502);
    assert_eq!(
        g.json()["meta"]["reason"],
        "No chain data for the requested expiries"
    );

    // With keys: Dhan (rows sorted, non-numeric strikes dropped).
    let h = dhan_headers(HDR_ID, HDR_TOKEN);
    // (next3 includes 2025-11-25, empty in the mock: Dhan throws and NSE answers, as in Node.)
    let g = req(
        &p,
        "GET",
        "/api/x/chain-multi?symbol=NIFTY&expiries=next3",
        &h,
    )
    .await;
    // 2025-11-25 is empty on Dhan, so NSE fills just that one: mixed sources, nothing missing.
    let b = g.json();
    assert_eq!(b["meta"]["source"], "dhan");
    assert_eq!(b["meta"]["mixed"], true);
    assert_eq!(b["data"]["missing"], json!([]));
    assert_eq!(b["data"]["expiries"].as_array().unwrap().len(), 3);
    // No previous_oi: the OI change is unknown (null), not zero.
    assert_eq!(
        b["data"]["expiries"][0]["chain"][0]["pe"]["oiChange"],
        Value::Null
    );
    let g = req(
        &p,
        "GET",
        "/api/x/chain-multi?symbol=NIFTY&expiries=2025-11-04,28-Oct-2025,2030-01-01",
        &h,
    )
    .await;
    let b = g.json();
    assert_eq!(b["meta"]["source"], "dhan");
    assert_eq!(b["data"]["spot"], json!(25145.1));
    let ex = b["data"]["expiries"].as_array().unwrap();
    assert_eq!(ex.len(), 2);
    assert_eq!(ex[0]["expiry"], "2025-11-04");
    let rows = ex[0]["chain"].as_array().unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0]["strikePrice"], 25000);
    assert_eq!(
        rows[1]["ce"],
        json!({ "ltp": 134, "oi": 3786445, "oiChange": 3384225, "volume": 117567970, "iv": 9.789, "delta": 0.53154, "gamma": 0.00132, "theta": -15.1517, "vega": 12.18533, "bidPrice": 133.55, "askPrice": 134, "prevClose": 244.85, "change": -110.85, "pChange": -45.27, "bidQty": 1625, "askQty": 1365, "securityId": "42528" })
    );
    // The Dhan path failing: a recent saved Dhan copy stands in (marked), NSE covers the rest
    // (but never for BSE-only indices).
    p.mock.dhan_down.store(true, Ordering::SeqCst);
    let g = req(
        &p,
        "GET",
        "/api/x/chain-multi?symbol=NIFTY&expiries=2025-11-04",
        &h,
    )
    .await;
    let b = g.json();
    assert_eq!(b["meta"]["source"], "dhan");
    assert_eq!(b["meta"]["staleExpiries"], json!(["2025-11-04"]));
    assert_eq!(b["meta"]["reason"], "1 from a saved copy under 10 min old");
    let g = req(&p, "GET", "/api/x/chain-multi?symbol=BANKEX", &h).await;
    assert_eq!(g.status, 502);
    assert_eq!(g.json()["meta"]["reason"], "dhan HTTP 500: Bad gateway");
}

/// Ported from server/proxyChainMulti.test.mjs: one expiry fails upstream, the others come back
/// with `missing`; a cached far expiry is not fetched again. SENSEX is BSE-only (no NSE fallback).
#[tokio::test]
async fn chain_multi_keeps_partial_results() {
    let p = start().await;
    let h = dhan_headers(HDR_ID, "fake.future.token.not-a-secret-09");
    let g = req(
        &p,
        "GET",
        "/api/x/chain-multi?symbol=SENSEX&expiries=next3",
        &h,
    )
    .await;
    assert_eq!(g.status, 200, "{}", g.text);
    let b = g.json();
    let calls: Vec<String> = p
        .mock
        .dhan_calls("optionchain")
        .iter()
        .map(|(_, body)| body["Expiry"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(calls.len(), 3);
    let got: Vec<&str> = b["data"]["expiries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["expiry"].as_str().unwrap())
        .collect();
    assert_eq!(got, [calls[0].as_str(), calls[2].as_str()]);
    assert_eq!(b["data"]["missing"], json!([calls[1]]));
    assert_eq!(b["meta"]["missing"], json!([calls[1]]));
    assert!(b["meta"]["reason"]
        .as_str()
        .unwrap()
        .starts_with("1 of 3 expiries unavailable (dhan HTTP 500"));
    // Missing is not zero: no previous_oi → oiChange null; with it → oi − previous_oi.
    let row = &b["data"]["expiries"][0]["chain"][1];
    assert_eq!(row["ce"]["oiChange"], 3384225);
    assert_eq!(
        b["data"]["expiries"][0]["chain"][0]["pe"]["oiChange"],
        Value::Null
    );
    // Served again from the envelope cache: the extra meta is kept.
    let again = req(
        &p,
        "GET",
        "/api/x/chain-multi?symbol=SENSEX&expiries=next3",
        &h,
    )
    .await;
    assert_eq!(
        again.json()["meta"],
        json!({ "missing": [calls[1]], "source": "dhan", "asOf": b["meta"]["asOf"], "stale": false, "reason": b["meta"]["reason"] })
    );
    // The third expiry ranks 2 (60 s chain cache): asked for alone, Dhan is not called again.
    let g = req(
        &p,
        "GET",
        &format!("/api/x/chain-multi?symbol=SENSEX&expiries={}", calls[2]),
        &h,
    )
    .await;
    assert_eq!(g.status, 200);
    assert_eq!(g.json()["data"]["missing"], json!([]));
    assert_eq!(p.mock.dhan_calls("optionchain").len(), 3);
}

/// `?priority=` / `x-priority` pick the option-chain queue lane; x-priority is allowed by CORS.
#[tokio::test]
async fn option_chain_priority_lanes() {
    let p = start().await;
    let h = dhan_headers(HDR_ID, HDR_TOKEN);
    let g = req(
        &p,
        "GET",
        "/api/dhan-proxy?endpoint=option-chain&expiry=2025-10-28&priority=background",
        &h,
    )
    .await;
    assert_eq!(g.status, 200, "{}", g.text);
    let g = req(
        &p,
        "GET",
        "/api/dhan-proxy?endpoint=option-chain&expiry=2025-11-04",
        &[
            h[0],
            h[1],
            ("x-priority", "background"),
            ("Origin", "http://localhost:8080"),
        ],
    )
    .await;
    assert_eq!(g.status, 200);
    assert!(g
        .header("access-control-allow-headers")
        .unwrap()
        .ends_with(", x-priority"));
}

// ── /api/x/snapshots ──────────────────────────────────────────────────────────────────────────

fn temp_dir(tag: &str) -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!(
        "proxy-rs-it-{tag}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// 2025-10-21 10:00 IST.
const SNAP_TS: i64 = 1_761_021_000_000;

fn write_snapshot_fixture(dir: &std::path::Path) {
    let day = dir.join("NIFTY");
    std::fs::create_dir_all(&day).unwrap();
    let line = |ts: i64, exp: &str, spot: f64| {
        format!(
            r#"{{"v":1,"ts":{ts},"symbol":"NIFTY","expiry":"{exp}","spot":{spot},"source":"nse","rows":[[25000,0,120,1,0,10,0,0,null,null],[25000,1,60.5,2,3,12,60,61,75,150]]}}"#
        )
    };
    let text = [
        line(SNAP_TS, "2025-10-28", 25145.1),
        "not json".into(),
        line(SNAP_TS + 60_000, "2025-11-04", 25146.0),
        line(SNAP_TS + 120_000, "2025-10-28", 25150.5),
    ]
    .join("\n");
    std::fs::write(day.join("2025-10-21.ndjson"), format!("{text}\n")).unwrap();
}

#[tokio::test]
async fn snapshots_json_and_csv() {
    // No store configured: an empty answer, recorder off.
    let p = start().await;
    let g = get(
        &p,
        "/api/x/snapshots?symbol=NIFTY&from=2025-10-21&to=2025-10-21",
    )
    .await;
    assert_eq!(g.status, 200);
    let b = g.json();
    assert_eq!(b["data"]["snapshots"], json!([]));
    assert_eq!(b["data"]["expiry"], Value::Null);
    assert_eq!(
        b["meta"]["reason"],
        "Server recorder is off (set RECORD_SYMBOLS to enable); showing any files already on disk"
    );

    let dir = temp_dir("snap");
    write_snapshot_fixture(&dir);
    let d = dir.clone();
    let p = start_with(move |c| c.record_dir = Some(d)).await;
    let g = get(
        &p,
        "/api/x/snapshots?symbol=nifty&from=2025-10-21&to=2025-10-21&expiry=28-Oct-2025",
    )
    .await;
    assert_eq!(g.status, 200);
    assert_json_no_store(&g);
    let b = g.json();
    assert_eq!(b["data"]["symbol"], "NIFTY");
    assert_eq!(b["data"]["expiry"], "2025-10-28");
    assert_eq!(b["data"]["from"], json!(1_760_985_000_000i64));
    assert_eq!(b["data"]["to"], json!(1_761_071_399_999i64));
    assert_eq!(b["data"]["truncated"], false);
    assert_eq!(b["meta"]["asOf"], json!(SNAP_TS + 120_000));
    let snaps = b["data"]["snapshots"].as_array().unwrap();
    assert_eq!(snaps.len(), 2);
    assert_eq!(
        snaps[0],
        json!({ "id": format!("NIFTY|2025-10-28|{SNAP_TS}"), "symbol": "NIFTY", "expiry": "2025-10-28", "ts": SNAP_TS, "spot": 25145.1, "source": "nse", "rows": [
            { "strike": 25000, "side": "CE", "ltp": 120, "oi": 1, "vol": 0, "iv": 10, "bid": 0, "ask": 0 },
            { "strike": 25000, "side": "PE", "ltp": 60.5, "oi": 2, "vol": 3, "iv": 12, "bid": 60, "ask": 61, "bidQty": 75, "askQty": 150 }
        ] })
    );
    let b = get(
        &p,
        "/api/x/snapshots?symbol=NIFTY&from=2025-10-21&to=2025-10-21&limit=1&type=pe",
    )
    .await
    .json();
    assert_eq!(b["data"]["truncated"], true);
    assert_eq!(js_len(&b["data"]["snapshots"][0]["rows"]), 1);
    let g = get(
        &p,
        "/api/x/snapshots?symbol=NIFTY&from=2025-10-22&to=2025-10-21",
    )
    .await;
    assert_eq!(
        (g.status, g.json()["meta"]["reason"].as_str()),
        (400, Some("from must be before to"))
    );

    let g = req(
        &p,
        "GET",
        "/api/x/snapshots.csv?symbol=NIFTY&from=2025-10-21&to=2025-10-21&expiry=2025-10-28&limit=1",
        &[("Origin", "http://localhost:8080")],
    )
    .await;
    assert_eq!(g.status, 200);
    assert_eq!(g.header("content-type"), Some("text/csv; charset=utf-8"));
    assert_eq!(g.header("cache-control"), Some("no-store"));
    assert_eq!(
        g.header("content-disposition"),
        Some(r#"attachment; filename="NIFTY_2025-10-28_snapshots_2025-10-21.csv""#)
    );
    assert_eq!(g.header("x-truncated"), Some("1"));
    assert_eq!(
        g.header("access-control-allow-origin"),
        Some("http://localhost:8080")
    );
    assert_eq!(
        g.text,
        format!("time_ist,ts,symbol,expiry,spot,strike,side,ltp,oi,volume,iv,bid,ask,bid_qty,ask_qty\n2025-10-21 10:00:00,{SNAP_TS},NIFTY,2025-10-28,25145.1,25000,CE,120,1,0,10,0,0,,\n2025-10-21 10:00:00,{SNAP_TS},NIFTY,2025-10-28,25145.1,25000,PE,60.5,2,3,12,60,61,75,150\n")
    );
    let g = get(&p, "/api/x/snapshots.csv?symbol=NIFTY&type=XX").await;
    assert_eq!(g.status, 400);
    assert_json_no_store(&g);
    assert_eq!(g.json()["meta"]["reason"], "type must be CE or PE");
    let _ = std::fs::remove_dir_all(dir);
}

fn js_len(v: &Value) -> usize {
    v.as_array().map_or(0, Vec::len)
}

#[tokio::test]
async fn recorder_status_reports_its_state() {
    let dir = temp_dir("rec");
    let d = dir.clone();
    let p = start_with(move |c| {
        c.record_dir = Some(d);
        c.recorder =
            proxy_rs::RecorderConfig::from_env_values("nifty,bad sym", Some("90"), None, None);
    })
    .await;
    let s = get(&p, "/api/x/snapshots/status").await.json();
    assert_eq!(s["data"]["enabled"], true);
    assert_eq!(s["data"]["running"], true);
    assert_eq!(s["data"]["symbols"], json!(["NIFTY"]));
    assert_eq!(s["data"]["intervalSec"], 90);
    assert_eq!(s["data"]["lastRunAt"], Value::Null);
    // The first run starts 2 s after start-up.
    tokio::time::sleep(Duration::from_millis(2600)).await;
    let h = get(&p, "/health").await.json();
    assert!(h["recorder"]["lastRunAt"].is_number(), "{}", h["recorder"]);
    assert!(get(&p, "/api/x/snapshots?symbol=NIFTY").await.json()["meta"]["reason"].is_null());
    let _ = std::fs::remove_dir_all(dir);
}
