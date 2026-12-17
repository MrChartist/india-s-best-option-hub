//! The request handler (ports the `http.createServer` callback, `send()` and the `upgrade`
//! handler of SECTION 5 in proxy-server.mjs).
//!
//! Order of checks, as in Node: Host allowlist → Origin allowlist → CORS headers → OPTIONS →
//! method → per-IP token bucket → route.

use std::net::SocketAddr;
use std::sync::atomic::Ordering;
use std::sync::Arc;

use axum::body::Body;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, FromRequestParts, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use serde_json::{json, Value};

use crate::error::ProxyError;
use crate::health::FEED_UNAVAILABLE;
use crate::js::{self, truncate};
use crate::security::is_loopback;
use crate::state::AppState;
use crate::time::now_ms;
use crate::x::outage;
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
pub const NOT_PORTED: [&str; 6] = [
    "/api/dhan-proxy",
    "/api/broker-proxy",
    "/api/broker-test-connection",
    "/api/broker-capabilities",
    "/api/broker-session-login",
    "/api/test-connection",
];

/// `TRADE_POST_ENDPOINTS` of /api/dhan-proxy (used only for the method rules here).
const TRADE_POST_ENDPOINTS: [&str; 9] = [
    "place-order",
    "cancel-order",
    "modify-order",
    "basket-deploy",
    "risk-arm",
    "risk-disarm",
    "panic-close-all",
    "panic-cancel-all",
    "panic-set-lock",
];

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
            "Content-Type, x-dhan-client-id, x-dhan-access-token, x-broker-credentials",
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
    let q = Query::parse(req.uri().query());

    let trade_endpoint = if path == "/api/dhan-proxy" {
        q.get("endpoint")
    } else {
        None
    };
    let is_trade_post = trade_endpoint.is_some_and(|e| TRADE_POST_ENDPOINTS.contains(&e));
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

    let result: Result<(u16, Value), ProxyError> = if path == "/api/nse-proxy" {
        st.handle_nse_proxy(&q).await
    } else if path == "/api/yahoo-chart" {
        st.handle_yahoo_chart(&q).await
    } else if let Some(x) = path.strip_prefix("/api/x/") {
        match st.handle_x(x, &q).await {
            Some(r) => r,
            None => return send(404, &outage("cache", "Unknown /api/x route"), &[]),
        }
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

/// The `upgrade` handler: same gate as Node (path, Host, Origin, trusted socket address). The
/// live feed is not ported, so the socket is accepted, told why there are no ticks, and kept open:
/// the frontend's websocketClient then shows "proxy connected, feed down" with this message
/// instead of reconnecting in a loop.
async fn upgrade(st: Arc<AppState>, peer: SocketAddr, req: Request) -> Response {
    let origin = header_str(req.headers(), "origin").filter(|o| !o.is_empty());
    let ok = req.uri().path() == "/ws"
        && st.security.host_ok(header_str(req.headers(), "host"))
        && st.security.origin_ok(origin)
        && is_loopback(peer.ip());
    if !ok {
        return forbidden_upgrade();
    }
    let (mut parts, _body) = req.into_parts();
    match WebSocketUpgrade::from_request_parts(&mut parts, &st).await {
        Ok(ws) => ws
            .max_message_size(64 * 1024)
            .on_upgrade(move |socket| feed_socket(st, socket))
            .into_response(),
        Err(rejection) => rejection.into_response(),
    }
}

/// The status message `feedStatus()` would send with no feed connected.
pub fn feed_status() -> Value {
    json!({
        "type": "status",
        "connected": false,
        "dhanConnected": false,
        "zerodhaConnected": false,
        "zerodhaMessage": null,
        "disconnectCode": null,
        "message": FEED_UNAVAILABLE,
        "instrumentCount": 0,
    })
}

async fn feed_socket(st: Arc<AppState>, mut socket: WebSocket) {
    st.ws_clients.fetch_add(1, Ordering::Relaxed);
    let mut shutdown = st.shutdown.clone();
    let status = js::to_json(&feed_status());
    if socket
        .send(Message::Text(status.clone().into()))
        .await
        .is_ok()
    {
        loop {
            tokio::select! {
                _ = shutdown.changed() => break,
                msg = socket.recv() => match msg {
                    Some(Ok(Message::Text(t))) => {
                        // A (re)configure means the user expects a feed: repeat why there is none.
                        let v: Value = serde_json::from_str(t.as_str()).unwrap_or(Value::Null);
                        if v.get("type").and_then(Value::as_str) == Some("configure")
                            && socket.send(Message::Text(status.clone().into())).await.is_err()
                        {
                            break;
                        }
                    }
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                    Some(Ok(_)) => {}
                },
            }
        }
    }
    let _ = socket.send(Message::Close(None)).await;
    st.ws_clients.fetch_sub(1, Ordering::Relaxed);
}
