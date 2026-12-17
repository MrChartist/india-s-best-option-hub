//! Integration tests: `serve()` on port 0 against a local mock of NSE and Yahoo (no network).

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

async fn start_with(f: impl FnOnce(&mut proxy_rs::Config)) -> Proxy {
    let (mock_base, mock) = start_mock().await;
    let mut cfg = proxy_rs::Config {
        port: 0,
        warm_nse_session: false,
        upstreams: proxy_rs::Upstreams {
            nse_base: format!("{mock_base}/nse"),
            nse_archives_base: format!("{mock_base}/arch"),
            yahoo_base: format!("{mock_base}/yahoo"),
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
        Some("Content-Type, x-dhan-client-id, x-dhan-access-token, x-broker-credentials")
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
    let mut limited = None;
    for _ in 0..120 {
        let g = get(&p, "/nope").await;
        if g.status == 429 {
            limited = Some(g);
            break;
        }
    }
    let g = limited.expect("token bucket never ran dry");
    assert_eq!(g.header("retry-after"), Some("1"));
    assert_eq!(
        g.json(),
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
        "/api/dhan-proxy?endpoint=option-chain",
        "/api/broker-proxy?broker=zerodha",
        "/api/test-connection",
        "/api/broker-capabilities",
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

    for path in [
        "/api/x/chain-multi?symbol=NIFTY",
        "/api/x/snapshots?symbol=NIFTY",
        "/api/x/snapshots.csv?symbol=NIFTY",
    ] {
        let g = get(&p, path).await;
        assert_eq!(g.status, 503, "{path}");
        let b = g.json();
        assert_eq!(b["data"], Value::Null);
        assert_eq!(b["meta"]["source"], "cache");
        assert_eq!(b["meta"]["stale"], true);
        assert_eq!(b["meta"]["reason"], "not yet available in the native build");
        assert!(b["meta"]["asOf"].is_number());
    }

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
async fn websocket_reports_feed_unavailable() {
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
    let Message::Text(t) = first else {
        panic!("expected text, got {first:?}")
    };
    let status: Value = serde_json::from_str(t.as_str()).unwrap();
    assert_eq!(status["type"], "status");
    assert_eq!(status["connected"], false);
    assert_eq!(status["dhanConnected"], false);
    assert_eq!(
        status["message"],
        "Live feed is not available in the native build yet"
    );
    assert_eq!(
        get(&p, "/health").await.json()["websocket"]["browserClients"],
        1
    );
    // Configure → the status is repeated; the socket stays open.
    ws.send(Message::Text(
        r#"{"type":"configure","clientId":"x","accessToken":"y"}"#.into(),
    ))
    .await
    .unwrap();
    let again = tokio::time::timeout(Duration::from_secs(5), ws.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    assert!(matches!(again, Message::Text(_)));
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
