//! The request handler (ports the `http.createServer` callback, `send()` and the `upgrade`
//! handler of SECTION 5 in proxy-server.mjs).
//!
//! Order of checks, as in Node: Host allowlist → Origin allowlist → CORS headers → OPTIONS →
//! method → per-IP token bucket → route.

use std::net::SocketAddr;
use std::sync::Arc;

use axum::body::Body;
use axum::extract::ws::WebSocketUpgrade;
use axum::extract::{ConnectInfo, FromRequestParts, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use serde_json::{json, Value};

use crate::dhan::request_creds;
use crate::error::ProxyError;
use crate::js::{self, truncate};
use crate::security::is_trusted;
use crate::state::AppState;
use crate::time::now_ms;
use crate::x::outage;
use crate::x::snapshots::CsvExport;
use crate::Query;

/// The 404 body's route list (same as the Node proxy, so the frontend sees one API).
const ROUTES: [&str; 12] = [
    "/api/dhan-proxy",
    "/api/broker-proxy",
    "/api/broker-test-connection",
    "/api/broker-capabilities",
    "/api/broker-session-login",
    "/api/nse-proxy",
    "/api/yahoo-chart",
    "/api/x/*",
    "/api/x/snapshots.csv",
    "/api/test-connection",
    "/health",
    "/ws",
];

/// Legacy routes the Node proxy has and this build does not (yet): they answer 503.
/// `/api/x/engine/*` (server/engine in the Node proxy): not ported, see README "Not ported".
pub const ENGINE_PREFIX: &str = "/api/x/engine/";

/// The 501 answer for every engine route, GET or POST, in the /api/x envelope shape.
pub fn engine_not_ported(now: i64) -> Value {
    json!({
        "data": null,
        "code": "ENGINE_NOT_PORTED",
        "error": "Background alerts need the Node proxy",
        "meta": {
            "source": "engine",
            "asOf": now,
            "stale": true,
            "reason": "The background engine (alerts, paper stops and targets, Telegram) is not ported to the native proxy yet. Run the Node proxy (npm run proxy) to keep alerts working with no tab open."
        }
    })
}

/// Own IV history (`GET /api/x/iv-history`) and the recorder settings
/// (`GET`/`POST /api/x/recorder/config`): Node proxy only (server/lib/ivHistory.mjs,
/// server/lib/recorderConfig.mjs). See README "Known differences".
pub const IV_HISTORY_PATH: &str = "/api/x/iv-history";
pub const RECORDER_CONFIG_PATH: &str = "/api/x/recorder/config";

/// The 501 answer for the own IV history, in the /api/x envelope shape.
pub fn iv_history_not_ported(now: i64) -> Value {
    json!({
        "data": null,
        "code": "IV_HISTORY_NOT_PORTED",
        "error": "Own IV history needs the Node proxy",
        "meta": {
            "source": "cache",
            "asOf": now,
            "stale": true,
            "reason": "The end-of-day IV and skew history is not ported to the native proxy yet. Run the Node proxy (npm run proxy) to build and read it."
        }
    })
}

/// The 501 answer for the recorder settings, GET or POST, in the /api/x envelope shape.
pub fn recorder_config_not_ported(now: i64) -> Value {
    json!({
        "data": null,
        "code": "RECORDER_CONFIG_NOT_PORTED",
        "error": "Recorder settings need the Node proxy",
        "meta": {
            "source": "cache",
            "asOf": now,
            "stale": true,
            "reason": "Saving recorder settings is not ported to the native proxy yet. Use the RECORD_* environment variables, or run the Node proxy (npm run proxy)."
        }
    })
}

pub const NOT_PORTED: [&str; 4] = [
    "/api/broker-proxy",
    "/api/broker-test-connection",
    "/api/broker-capabilities",
    "/api/broker-session-login",
];

use crate::trading::{is_trade_endpoint, is_trade_post_endpoint};

/// `send(res, status, body, extraHeaders)`: JSON, `Cache-Control: no-store`.
fn send(status: u16, body: &Value, extra: &[(&'static str, &str)]) -> Response {
    let mut res = Response::new(Body::from(js::to_json(body)));
    *res.status_mut() = StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
    let h = res.headers_mut();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json; charset=utf-8"),
    );
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    for (k, v) in extra {
        if let Ok(v) = HeaderValue::from_str(v) {
            h.insert(*k, v);
        }
    }
    res
}

fn cors(h: &mut HeaderMap, origin: &str) {
    if let Ok(o) = HeaderValue::from_str(origin) {
        h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, o);
    }
    h.insert(header::VARY, HeaderValue::from_static("Origin"));
    h.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET, POST, OPTIONS"),
    );
    h.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static(
            "Content-Type, x-dhan-client-id, x-dhan-access-token, x-broker-credentials, x-priority",
        ),
    );
    h.insert(
        header::ACCESS_CONTROL_MAX_AGE,
        HeaderValue::from_static("600"),
    );
}

fn header_str<'a>(h: &'a HeaderMap, name: &str) -> Option<&'a str> {
    h.get(name).and_then(|v| v.to_str().ok())
}

/// A request header as Node sees it (repeated custom headers joined with ", "); "" when absent.
fn header_joined(h: &HeaderMap, name: &str) -> String {
    h.get_all(name)
        .iter()
        .map(|v| String::from_utf8_lossy(v.as_bytes()).into_owned())
        .collect::<Vec<_>>()
        .join(", ")
}

/// The CSV answer of `/api/x/snapshots.csv`.
fn send_csv(csv: CsvExport) -> Response {
    let mut res = Response::new(Body::from(csv.text));
    let h = res.headers_mut();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/csv; charset=utf-8"),
    );
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    if let Ok(v) = HeaderValue::from_str(&format!("attachment; filename=\"{}\"", csv.filename)) {
        h.insert(header::CONTENT_DISPOSITION, v);
    }
    h.insert(
        "x-truncated",
        HeaderValue::from_static(if csv.truncated { "1" } else { "0" }),
    );
    res
}

/// Node emits `upgrade` for requests carrying `Upgrade` with `Connection: upgrade`.
fn is_upgrade(h: &HeaderMap) -> bool {
    h.contains_key(header::UPGRADE)
        && header_str(h, "connection").is_some_and(|c| {
            c.to_ascii_lowercase()
                .split(',')
                .any(|t| t.trim() == "upgrade")
        })
}

/// `url.pathname.replace(/\/+$/, "") || "/"`.
fn route_path(path: &str) -> String {
    let p = path.trim_end_matches('/');
    if p.is_empty() {
        "/".into()
    } else {
        p.to_string()
    }
}

pub async fn handle(
    State(st): State<Arc<AppState>>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    req: Request,
) -> Response {
    if is_upgrade(req.headers()) {
        return upgrade(st, peer, req).await;
    }
    let h = req.headers();
    let origin = header_str(h, "origin")
        .filter(|o| !o.is_empty())
        .map(str::to_string);
    if !st.security.host_ok(header_str(h, "host")) {
        return send(
            403,
            &json!({ "error": "Host not allowed", "reason": "Add this host to PROXY_ALLOWED_HOSTS" }),
            &[],
        );
    }
    if !st.security.origin_ok(origin.as_deref()) {
        let o = origin.as_deref().unwrap_or("");
        return send(
            403,
            &json!({ "error": "Origin not allowed", "reason": format!("Add {} to PROXY_ALLOWED_ORIGINS", truncate(o, 80)) }),
            &[],
        );
    }
    let mut res = route(&st, peer, req).await;
    if let Some(o) = &origin {
        cors(res.headers_mut(), o);
    }
    res
}

async fn route(st: &Arc<AppState>, peer: SocketAddr, req: Request) -> Response {
    let method = req.method().clone();
    if method == Method::OPTIONS {
        let mut r = Response::new(Body::empty());
        *r.status_mut() = StatusCode::NO_CONTENT;
        return r;
    }
    if method != Method::GET && method != Method::POST {
        return send(405, &json!({ "error": "Method not allowed" }), &[]);
    }
    if !st.buckets.take(peer.ip(), now_ms()) {
        return send(
            429,
            &json!({ "error": "Too many requests", "reason": "Slow down: per-IP rate limit" }),
            &[("retry-after", "1")],
        );
    }
    let path = route_path(req.uri().path());
    let mut q = Query::parse(req.uri().query());
    // Queue lane for the Dhan option chain: ?priority= wins, else the x-priority header.
    if path == "/api/dhan-proxy"
        && q.get("priority").is_none()
        && req.headers().contains_key("x-priority")
    {
        q.push("priority", &header_joined(req.headers(), "x-priority"));
    }

    // The background engine (alerts, paper stops/targets, Telegram) lives in the Node proxy only.
    if path.starts_with(ENGINE_PREFIX) {
        return send(501, &engine_not_ported(now_ms()), &[]);
    }
    // Own IV history and recorder settings: Node proxy only (checked before the POST rule, so a
    // POST to the settings gets the same clear 501).
    if path == RECORDER_CONFIG_PATH {
        return send(501, &recorder_config_not_ported(now_ms()), &[]);
    }
    if path == IV_HISTORY_PATH {
        return send(501, &iv_history_not_ported(now_ms()), &[]);
    }

    let trade_endpoint = if path == "/api/dhan-proxy" {
        q.get("endpoint")
    } else {
        None
    };
    let is_trade_post = trade_endpoint.is_some_and(is_trade_post_endpoint);
    let is_session_login = path == "/api/broker-session-login";
    if is_session_login && method != Method::POST {
        return send(
            405,
            &json!({ "error": "Method not allowed", "reason": "Use POST with a JSON body" }),
            &[("allow", "POST")],
        );
    }
    if method == Method::POST && !is_trade_post && !is_session_login {
        return send(405, &json!({ "error": "Method not allowed" }), &[]);
    }
    if method == Method::GET && is_trade_post {
        return send(
            405,
            &json!({ "error": "Method not allowed", "reason": "Use POST with a JSON body" }),
            &[("allow", "POST")],
        );
    }

    // `creds()`: header keys, or the env keys for trusted peers only (`mayUseEnvCreds`).
    let env_ok = is_trusted(peer.ip(), &st.trusted_nets);
    let header_id = header_joined(req.headers(), "x-dhan-client-id");
    let header_token = header_joined(req.headers(), "x-dhan-access-token");
    let is_trade = trade_endpoint.is_some_and(is_trade_endpoint);
    if is_trade && st.trading.enabled {
        let has_origin = header_str(req.headers(), "origin").is_some_and(|o| !o.is_empty());
        let (status, body) = crate::trading::handle_request(
            st,
            peer,
            has_origin,
            trade_endpoint.unwrap_or(""),
            &q,
            req,
            env_ok,
            &header_id,
            &header_token,
            &st.dhan_env,
        )
        .await;
        return send(status, &body, &[]);
    }
    drop(req);
    let creds = || request_creds(&header_id, &header_token, env_ok, &st.dhan_env);

    let result: Result<(u16, Value), ProxyError> = if is_trade {
        Ok((
            503,
            json!({ "error": "Not available in the native build yet", "reason": format!("Trading (/api/dhan-proxy?endpoint={}) is turned off in the native proxy (not ported to this build's defaults); enable it with Config::trading / PROXY_TRADING=1, or run the Node proxy (npm run proxy)", truncate(trade_endpoint.unwrap_or(""), 40)) }),
        ))
    } else if path == "/api/dhan-proxy" {
        match creds() {
            Ok(c) => st.handle_dhan_proxy(&q, c).await,
            Err(e) => Err(e),
        }
    } else if path == "/api/nse-proxy" {
        st.handle_nse_proxy(&q).await
    } else if path == "/api/yahoo-chart" {
        st.handle_yahoo_chart(&q).await
    } else if path == "/api/x/snapshots.csv" {
        match st.snapshots_csv(&q).await {
            Ok(csv) => return send_csv(csv),
            Err(e) => Err(e),
        }
    } else if let Some(x) = path.strip_prefix("/api/x/") {
        match st.handle_x(x, &q, creds()).await {
            Some(r) => r,
            None => return send(404, &outage("cache", "Unknown /api/x route"), &[]),
        }
    } else if path == "/api/test-connection" {
        Ok((200, st.test_connection(creds()).await))
    } else if path == "/health" {
        Ok((200, st.health_payload()))
    } else if NOT_PORTED.contains(&path.as_str()) {
        Ok((
            503,
            json!({ "error": "Not available in the native build yet", "reason": format!("{path} is not ported to the native proxy yet; run the Node proxy (npm run proxy) for it") }),
        ))
    } else {
        Ok((404, json!({ "error": "Not found", "routes": ROUTES })))
    };
    match result {
        Ok((status, body)) => send(status, &body, &[]),
        Err(ProxyError::Input(msg)) if path.starts_with("/api/x/") => {
            send(400, &outage("cache", &truncate(&msg, 200)), &[])
        }
        Err(ProxyError::Input(msg)) => send(
            400,
            &json!({ "status": "error", "error": "Bad request", "reason": truncate(&msg, 200) }),
            &[],
        ),
        Err(e) => {
            eprintln!("[proxy-rs] {path}: {}", truncate(e.message(), 200));
            send(
                500,
                &json!({ "status": "error", "error": "Proxy error", "reason": truncate(e.message(), 200) }),
                &[],
            )
        }
    }
}

// ── /ws ───────────────────────────────────────────────────────────────────────────────────────

fn forbidden_upgrade() -> Response {
    let mut r = Response::new(Body::empty());
    *r.status_mut() = StatusCode::FORBIDDEN;
    r.headers_mut()
        .insert(header::CONNECTION, HeaderValue::from_static("close"));
    r
}

/// The `upgrade` handler: same gate as Node (path, Host, Origin, trusted socket address:
/// loopback or `PROXY_TRUSTED_NETS`): the feed is shared and may run on the owner's `.env` token,
/// so a forged Origin header is not enough. Accepted sockets go to the live feed relay.
async fn upgrade(st: Arc<AppState>, peer: SocketAddr, req: Request) -> Response {
    let origin = header_str(req.headers(), "origin").filter(|o| !o.is_empty());
    let ok = req.uri().path() == "/ws"
        && st.security.host_ok(header_str(req.headers(), "host"))
        && st.security.origin_ok(origin)
        && is_trusted(peer.ip(), &st.trusted_nets);
    if !ok {
        return forbidden_upgrade();
    }
    let (mut parts, _body) = req.into_parts();
    match WebSocketUpgrade::from_request_parts(&mut parts, &st).await {
        Ok(ws) => ws
            .max_message_size(64 * 1024)
            .on_upgrade(move |socket| crate::feed::browser_socket(st, socket))
            .into_response(),
        Err(rejection) => rejection.into_response(),
    }
}
