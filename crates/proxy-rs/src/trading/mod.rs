//! Trading on `/api/dhan-proxy` (ports SECTION 2b of proxy-server.mjs: `TRADE_POST_ENDPOINTS`,
//! `TRADE_GET_ENDPOINTS`, `TradeError`, `readJsonBody`, `assertTradingUnlocked`, `guardPrices`,
//! the panic wiring and `handleTradeEndpoint`, plus the admission rules of the request handler).
//!
//! Off unless `Config::trading` is set: the native build then answers the trading endpoints with
//! the same 503 as before. When on, the behaviour is Node's, rule for rule:
//! - POST-only endpoints need `Content-Type: application/json` (415), at most 64 KiB (413), a JSON
//!   object (400 `BAD_JSON`); a request without an Origin is accepted only from loopback, and the
//!   credential-less risk / lock controls only from a trusted peer (403).
//! - `place-order` and `basket-deploy` first check the trading lock (422 `TRADING_LOCKED`); cancel,
//!   modify and the panic controls never do.
//! - `place-order` runs the order guard (`guard.rs`; 422 with the guard's code) and sends the lot
//!   size resolved from the instrument master, never the client's.
//! - Refusals are `{ status: "error", error, message, code }`; bad input (order ids, symbols,
//!   malformed keys) is a 400; a broker failure is a 502 `UPSTREAM_ERROR` carrying Dhan's own text.
//!
//! The lock file and audit log live in `Config::trading_dir` (default: `cache_dir`).

pub mod audit;
pub mod basket;
pub mod broker;
pub mod guard;
pub mod instruments;
pub mod lock;
pub mod panic;
pub mod risk;

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::extract::Request;
use futures_util::future::{join_all, BoxFuture};
use indexmap::IndexMap;
use serde_json::{json, Map, Value};

use crate::dhan::{request_creds, Creds};
use crate::error::ProxyError;
use crate::js::{self, get, truthy};
use crate::security::is_loopback;
use crate::state::AppState;
use crate::time::now_ms;
use crate::validate::{to_iso, v_symbol};
use crate::{DhanCredentials, Query};

use audit::{AuditLog, SafeAudit};
use broker::Dhan;
use guard::{GuardCtx, GuardState};
use instruments::InstrumentIndex;
use lock::LockStore;
use panic::{Options, PanicGate};
use risk::RiskEngine;

/// `TRADE_POST_ENDPOINTS`: state-changing, POST with a JSON body.
pub const TRADE_POST_ENDPOINTS: [&str; 9] = [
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

/// `TRADE_READ_POST_ENDPOINTS`: read-only, but POST with a JSON body (the legs). They change nothing
/// at the broker and never check the trading lock.
pub const TRADE_READ_POST_ENDPOINTS: [&str; 1] = ["margin-calc"];

/// What the native proxy answers for `margin-calc` (after the method, body and credential rules):
/// Dhan's margin calculator, its contract lookup, queue and 30 s cache live in Node only so far
/// (`server/lib/marginCalc.mjs`). The client treats this like any other refusal and keeps the estimate.
pub const MARGIN_CALC_NOT_PORTED: &str = "Exact margin (margin-calc) is not in the native proxy yet; run the Node proxy (npm run proxy) for Dhan's margin calculator. The app keeps showing the estimate.";

/// `TRADE_GET_ENDPOINTS`: read-only, GET, never cached.
pub const TRADE_GET_ENDPOINTS: [&str; 8] = [
    "orders",
    "order-status",
    "positions",
    "holdings",
    "funds",
    "trades",
    "risk-status",
    "panic-lock-state",
];

/// `TRADE_NO_CREDS`: endpoints that never touch the broker.
const TRADE_NO_CREDS: [&str; 5] = [
    "risk-status",
    "risk-arm",
    "risk-disarm",
    "panic-lock-state",
    "panic-set-lock",
];

const TRADE_BODY_LIMIT: usize = 64 * 1024;
const BASKET_CHAIN_EXPIRY_LOOKAHEAD: usize = 6;
const NO_CREDENTIALS: &str = "Dhan credentials not configured (Broker settings or .env)";

pub fn is_trade_endpoint(e: &str) -> bool {
    is_trade_post_endpoint(e) || TRADE_GET_ENDPOINTS.contains(&e)
}

/// Trading endpoints that are POST + JSON only (state-changing and read-only ones).
pub fn is_trade_post_endpoint(e: &str) -> bool {
    TRADE_POST_ENDPOINTS.contains(&e) || TRADE_READ_POST_ENDPOINTS.contains(&e)
}

/// A failed trading request: `TradeError(status, code, message)`, an `InputError` (400), or
/// anything else (502 `UPSTREAM_ERROR`).
#[derive(Debug, Clone, PartialEq)]
pub enum Fail {
    Trade(u16, String, String),
    Input(String),
    Other(String),
}

fn trade_err(status: u16, code: &str, msg: impl Into<String>) -> Fail {
    Fail::Trade(status, code.to_string(), msg.into())
}

impl From<ProxyError> for Fail {
    fn from(e: ProxyError) -> Self {
        match e {
            ProxyError::Input(m) => Fail::Input(m),
            other => Fail::Other(other.message().to_string()),
        }
    }
}

impl From<broker::BrokerErr> for Fail {
    fn from(e: broker::BrokerErr) -> Self {
        Fail::Other(e.0)
    }
}

type TResult<T> = Result<T, Fail>;

/// The trading state (Node's module-level state of orderGuard, riskEngine, panicGate, the lock
/// and audit paths).
pub struct Trading {
    pub enabled: bool,
    lock: Option<LockStore>,
    audit: Option<AuditLog>,
    guard: Mutex<GuardState>,
    instruments: InstrumentIndex,
    pub risk: RiskEngine,
    gate: PanicGate,
    http: reqwest::Client,
    dhan_base: String,
    clock: Option<i64>,
    /// Cancel All's gap between sweeps and the leg retry waits (shortened only by tests).
    panic_gap_ms: u64,
    panic_retry_ms: [u64; 2],
}

impl Trading {
    pub fn new(cfg: &crate::Config, images_http: reqwest::Client) -> anyhow::Result<Self> {
        let dir: Option<PathBuf> = cfg.trading_dir.clone().or_else(|| cfg.cache_dir.clone());
        if cfg.trading && dir.is_none() {
            anyhow::bail!(
                "Config::trading needs Config::trading_dir or Config::cache_dir (where the trading lock and audit log live)"
            );
        }
        let (lock, audit) = match (&dir, cfg.trading) {
            (Some(d), true) => (
                Some(LockStore::new(d.join("trading-lock.json"))),
                Some(AuditLog::new(d.join("audit"))),
            ),
            _ => (None, None),
        };
        let fast = cfg.trading_test_clock_ms.is_some();
        Ok(Self {
            enabled: cfg.trading,
            lock,
            audit,
            guard: Mutex::new(GuardState::default()),
            instruments: InstrumentIndex::new(&cfg.upstreams.dhan_images_base, images_http),
            risk: RiskEngine::default(),
            gate: PanicGate::default(),
            http: broker::client(&cfg.upstreams.dhan_base),
            dhan_base: cfg.upstreams.dhan_base.trim_end_matches('/').to_string(),
            clock: cfg.trading_test_clock_ms,
            panic_gap_ms: if fast { 0 } else { panic::CANCEL_SWEEP_GAP_MS },
            panic_retry_ms: if fast { [0, 0] } else { [400, 1200] },
        })
    }

    /// The clock the guard and the lock read (`Date.now()`; fixed in tests).
    fn now(&self) -> i64 {
        self.clock.unwrap_or_else(now_ms)
    }

    fn lock_store(&self) -> TResult<&LockStore> {
        self.lock
            .as_ref()
            .ok_or_else(|| Fail::Other("Trading is off".into()))
    }

    fn audit_log(&self) -> TResult<&AuditLog> {
        self.audit
            .as_ref()
            .ok_or_else(|| Fail::Other("Trading is off".into()))
    }

    fn dhan<'a>(&'a self, creds: &'a Creds) -> Dhan<'a> {
        Dhan {
            http: &self.http,
            base: &self.dhan_base,
            creds,
        }
    }

    /// `assertTradingUnlocked()`.
    fn assert_unlocked(&self) -> TResult<()> {
        let lock = self.lock_store()?.get(self.now());
        let state = lock["state"].as_str().unwrap_or("");
        if state != lock::UNLOCKED {
            return Err(trade_err(
                422,
                "TRADING_LOCKED",
                format!(
                    "Trading is locked ({state}). New orders are blocked; exits (F6 / F7) still work."
                ),
            ));
        }
        Ok(())
    }

    /// `appendAuditEvent` outside the panic paths: a failure is an error (as in Node).
    fn audit(&self, intent_id: &str, kind: &str, payload: Value) -> TResult<()> {
        self.audit_log()?
            .append(audit::event(intent_id, kind, payload), now_ms())
            .map_err(Fail::Other)
    }
}

/// A few base-36 characters of noise (`Math.random().toString(36).slice(2, 8)`).
fn random_suffix() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static SEQ: AtomicU64 = AtomicU64::new(0);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    let mut x = nanos ^ SEQ.fetch_add(0x9E37_79B9_7F4A_7C15, Ordering::Relaxed);
    x ^= x >> 33;
    x = x.wrapping_mul(0xff51_afd7_ed55_8ccd);
    x ^= x >> 33;
    let digits = b"0123456789abcdefghijklmnopqrstuvwxyz";
    (0..6)
        .map(|_| {
            let d = digits[(x % 36) as usize] as char;
            x /= 36;
            d
        })
        .collect()
}

/// `panicIntentId(body, prefix)`: the client's id when well-formed, else a fresh one.
fn intent_id(body: &Value, prefix: &str) -> String {
    if let Some(s) = get(Some(body), "intentId").and_then(Value::as_str) {
        let ok = (1..=80).contains(&s.len())
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b".:_-".contains(&b));
        if ok {
            return s.to_string();
        }
    }
    format!("{prefix}-{}-{}", now_ms(), random_suffix())
}

/// `vOrderId(v)`.
fn v_order_id(v: Option<&Value>) -> TResult<String> {
    let s = js::str_nullish(v);
    let ok =
        (1..=40).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
    if ok {
        Ok(s)
    } else {
        Err(Fail::Input("Invalid orderId".into()))
    }
}

/// `a ?? params.get(key)` as a JSON value.
fn body_or_param(body: &Value, key: &str, q: &Query) -> Option<Value> {
    js::nullish(get(Some(body), key), None)
        .cloned()
        .or_else(|| q.get(key).map(|s| Value::String(s.to_string())))
}

/// `readJsonBody(req)`: JSON content type, 64 KiB, a JSON object (empty body = `{}`).
async fn read_json_body(req: Request) -> TResult<Value> {
    let ctype = req
        .headers()
        .get_all("content-type")
        .iter()
        .map(|v| String::from_utf8_lossy(v.as_bytes()).into_owned())
        .collect::<Vec<_>>()
        .join(", ")
        .to_lowercase();
    if !ctype.starts_with("application/json") {
        return Err(trade_err(
            415,
            "UNSUPPORTED_MEDIA_TYPE",
            "Send a JSON body (Content-Type: application/json)",
        ));
    }
    let bytes = axum::body::to_bytes(req.into_body(), TRADE_BODY_LIMIT)
        .await
        .map_err(|_| trade_err(413, "BODY_TOO_LARGE", "Request body too large"))?;
    if bytes.is_empty() {
        return Ok(Value::Object(Map::new()));
    }
    let text = String::from_utf8_lossy(&bytes);
    match serde_json::from_str::<Value>(&text) {
        Ok(v @ Value::Object(_)) => Ok(v),
        _ => Err(trade_err(400, "BAD_JSON", "Invalid JSON body")),
    }
}

fn error_body(f: &Fail, endpoint: &str) -> (u16, Value) {
    match f {
        Fail::Trade(status, code, msg) => (
            *status,
            json!({ "status": "error", "error": msg, "message": msg, "code": code }),
        ),
        Fail::Input(msg) => (
            400,
            json!({ "status": "error", "error": "Bad request", "reason": js::truncate(msg, 200) }),
        ),
        Fail::Other(msg) => {
            eprintln!(
                "[proxy-rs] trade {}: {}",
                js::truncate(endpoint, 40),
                js::truncate(msg, 200)
            );
            let m = js::truncate(msg, 400);
            (
                502,
                json!({ "status": "error", "error": m, "message": m, "code": "UPSTREAM_ERROR" }),
            )
        }
    }
}

/// The trading branch of the request handler (after the method and rate-limit rules).
#[allow(clippy::too_many_arguments)]
pub async fn handle_request(
    st: &Arc<AppState>,
    peer: SocketAddr,
    has_origin: bool,
    endpoint: &str,
    q: &Query,
    req: Request,
    env_ok: bool,
    header_id: &str,
    header_token: &str,
    env: &DhanCredentials,
) -> (u16, Value) {
    if !has_origin && !is_loopback(peer.ip()) {
        return (
            403,
            json!({ "error": "Forbidden", "reason": "Trading endpoints accept non-browser clients only from loopback" }),
        );
    }
    if TRADE_NO_CREDS.contains(&endpoint) && !env_ok {
        return (
            403,
            json!({ "error": "Forbidden", "reason": "Risk and lock controls accept only trusted clients (loopback or PROXY_TRUSTED_NETS)" }),
        );
    }
    let result = async {
        let body = if is_trade_post_endpoint(endpoint) {
            Some(read_json_body(req).await?)
        } else {
            drop(req);
            None
        };
        let creds = request_creds(header_id, header_token, env_ok, env)?;
        handle_trade_endpoint(st, endpoint, q, creds, body.unwrap_or(Value::Null)).await
    }
    .await;
    match result {
        Ok(ok) => ok,
        Err(f) => error_body(&f, endpoint),
    }
}

/// `handleTradeEndpoint(endpoint, params, creds, body)`. `body` is `null` for GET.
pub async fn handle_trade_endpoint(
    st: &Arc<AppState>,
    endpoint: &str,
    q: &Query,
    creds: Option<Creds>,
    body: Value,
) -> TResult<(u16, Value)> {
    let t = &st.trading;
    if !TRADE_NO_CREDS.contains(&endpoint) && creds.is_none() {
        return Err(trade_err(401, "NO_CREDENTIALS", NO_CREDENTIALS));
    }
    let by = creds
        .as_ref()
        .map(|c| c.client_id.clone())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "unknown".into());
    let need = || {
        creds
            .as_ref()
            .ok_or_else(|| trade_err(401, "NO_CREDENTIALS", NO_CREDENTIALS))
    };
    let dhan = |c| t.dhan(c);
    let ok = |v: Value| Ok((200, v));
    match endpoint {
        "place-order" => {
            let c = need()?;
            t.assert_unlocked()?;
            place_order(st, &dhan(c), &body, &by).await.and_then(ok)
        }
        "orders" => ok(dhan(need()?).get_orders().await?),
        "order-status" => {
            let id = v_order_id(q.get("orderId").map(|s| json!(s)).as_ref())?;
            ok(dhan(need()?).get_order_status(&id).await?)
        }
        "cancel-order" => {
            let id = v_order_id(body_or_param(&body, "orderId", q).as_ref())?;
            ok(dhan(need()?).cancel_order(Some(&json!(id))).await?)
        }
        "margin-calc" => {
            need()?;
            Err(trade_err(501, "NOT_IMPLEMENTED", MARGIN_CALC_NOT_PORTED))
        }
        "positions" => ok(dhan(need()?).get_positions().await?),
        "holdings" => ok(dhan(need()?).get_holdings().await?),
        "funds" => ok(dhan(need()?).get_funds().await?),
        "trades" => {
            let id = match q.get("orderId").filter(|s| !s.is_empty()) {
                Some(s) => Some(v_order_id(Some(&json!(s)))?),
                None => None,
            };
            ok(dhan(need()?).get_trades(id.as_deref()).await?)
        }
        "modify-order" => {
            let id = v_order_id(body_or_param(&body, "orderId", q).as_ref())?;
            let mut changes = js::spread(&body);
            changes.shift_remove("orderId");
            changes.shift_remove("dhanClientId");
            ok(dhan(need()?)
                .modify_order(&id, &Value::Object(changes))
                .await?)
        }
        "basket-deploy" => {
            let c = need()?;
            t.assert_unlocked()?;
            basket_deploy(st, q, c, &body).await.and_then(ok)
        }
        "risk-status" => {
            let s = t.risk.status(now_ms());
            ok(json!({
                "alive": s["alive"], "lastTickAgeMs": s["lastTickAgeMs"], "armedCount": s["armedCount"],
                "dhanConnected": st.feed.dhan_connected(),
            }))
        }
        "risk-arm" => match t.risk.arm(&body) {
            Ok(v) => ok(v),
            Err(r) => Err(trade_err(422, "RISK_ARM_REJECTED", r)),
        },
        "risk-disarm" => match t.risk.disarm(body_or_param(&body, "id", q).as_ref()) {
            Ok(v) => ok(v),
            Err(r) => Err(trade_err(422, "RISK_DISARM_REJECTED", r)),
        },
        "panic-close-all" => {
            let c = need()?;
            panic_close_all(t, &dhan(c), &body).await.and_then(ok)
        }
        "panic-cancel-all" => {
            let c = need()?;
            panic_cancel_all(t, &dhan(c), &body).await.and_then(ok)
        }
        "panic-lock-state" => ok(t.lock_store()?.get(t.now())),
        "panic-set-lock" => set_lock(t, &body, &by).map(|v| (200, v)),
        _ => Err(Fail::Input("Unknown trading endpoint".into())),
    }
}

async fn place_order(st: &Arc<AppState>, d: &Dhan<'_>, order: &Value, by: &str) -> TResult<Value> {
    let t = &st.trading;
    let o = Some(order);
    let seg = guard::segment_of(order);
    let id = js::to_string(get(o, "securityId"));
    let key = format!("{seg}:{id}");
    let (ltp, stale_ltp) = st.feed.guard_prices(&key, now_ms());
    let limits = get(o, "limits").filter(|l| truthy(Some(l)));
    let ctx = GuardCtx {
        client_id: by,
        live_armed: get(o, "liveArmed") == Some(&Value::Bool(true)),
        ltp,
        stale_ltp,
        limits,
        now: t.now(),
    };
    let blocked = |b: guard::Block| {
        eprintln!(
            "  proxy-rs: order blocked [{}]: {}",
            b.code,
            js::truncate(&b.message, 160)
        );
        trade_err(422, b.code, b.message)
    };
    let lots = guard::precheck(order, &ctx).map_err(blocked)?;
    let index = t.instruments.get().await;
    let lookup = match &index {
        Ok(idx) => Ok(idx.get(&key)),
        Err(e) => Err(e.clone()),
    };
    let (lot_size, instrument) = guard::resolve_lot_size(order, lookup).map_err(blocked)?;
    let verdict = {
        let mut g = t.guard.lock().unwrap_or_else(|p| p.into_inner());
        guard::finish(&mut g, order, &ctx, lots, lot_size, instrument.as_ref())
    }
    .map_err(blocked)?;
    let result = d.place_order(order, verdict.lot_size).await?;
    let mut out = js::spread(&result);
    out.insert("resolvedLotSize".into(), js::num(verdict.lot_size));
    out.insert("quantity".into(), js::num(verdict.quantity));
    out.insert("warnings".into(), guard::warnings_json(&verdict.warnings));
    Ok(Value::Object(out))
}

/// `panic-set-lock`: only `locked-by-user` and `unlocked` from a client; loss locks need the
/// cooling-off + typed-figure ritual; an engine-fault lock needs a person to fix the file.
fn set_lock(t: &Trading, body: &Value, by: &str) -> TResult<Value> {
    let store = t.lock_store()?;
    let _g = store.guard();
    let now = t.now();
    let desired = get(Some(body), "state").and_then(Value::as_str);
    let current = store.get_locked(now);
    let intent = intent_id(body, "lock");
    let meta = json!({ "by": by });
    match desired {
        Some(lock::LOCKED_BY_USER) => {
            let record = store
                .set_locked(lock::LOCKED_BY_USER, meta, now)
                .map_err(|e| Fail::Other(e.to_string()))?;
            t.audit(&intent, "TRADING_LOCK_SET", record.clone())?;
            Ok(record)
        }
        Some(lock::UNLOCKED) => {
            let state = current["state"].as_str().unwrap_or("");
            if state == lock::LOCKED_BY_ENGINE_FAULT {
                return Err(trade_err(
                    422,
                    "UNLOCK_REJECTED",
                    "The trading lock record is unreadable or corrupt. Check .cache/trading-lock.json (delete it to reset to unlocked), then reload.",
                ));
            }
            if state == lock::LOCKED_BY_MTM_LOSS || state == lock::LOCKED_BY_DAILY_LOSS_LIMIT {
                let elapsed = current["since"]
                    .as_f64()
                    .filter(|f| f.is_finite())
                    .map_or(0.0, |s| now as f64 - s);
                lock::request_unlock(
                    state,
                    get(Some(body), "typedFigure"),
                    get(get(Some(&current), "meta"), "realisedLoss"),
                    elapsed,
                    lock::COOLING_PERIOD_MS,
                )
                .map_err(|r| trade_err(422, "UNLOCK_REJECTED", r))?;
            }
            let record = store
                .set_locked(lock::UNLOCKED, meta, now)
                .map_err(|e| Fail::Other(e.to_string()))?;
            t.audit(&intent, "TRADING_LOCK_CLEARED", record.clone())?;
            Ok(record)
        }
        _ => Err(trade_err(
            422,
            "BAD_LOCK_STATE",
            format!(
                "panic-set-lock only accepts \"{}\" or \"{}\" from a client; the other states are engine-set.",
                lock::LOCKED_BY_USER,
                lock::UNLOCKED
            ),
        )),
    }
}

// ── Panic wiring (Dhan book → panicLayer shapes) ──

const DHAN_OPEN_ORDER_STATUSES: [&str; 3] = ["TRANSIT", "PENDING", "PART_TRADED"];

/// `fetchDhanOpenOrders(creds)`: the orders still resting.
async fn fetch_open_orders(d: &Dhan<'_>) -> Result<Vec<Value>, String> {
    let orders = d.get_orders().await.map_err(|e| e.0)?;
    Ok(match orders {
        Value::Array(a) => a
            .into_iter()
            .filter(|o| {
                get(Some(o), "orderStatus")
                    .and_then(Value::as_str)
                    .is_some_and(|s| DHAN_OPEN_ORDER_STATUSES.contains(&s))
            })
            .collect(),
        _ => Vec::new(),
    })
}

/// `mapDhanPositionToOpenPosition(p)`.
pub fn map_position(p: &Value) -> Value {
    let o = Some(p);
    let num_or0 = |k: &str| {
        let n = js::number_of(get(o, k));
        if n.is_nan() {
            0.0
        } else {
            n
        }
    };
    let net = num_or0("netQty");
    let mult = js::number_of(get(o, "multiplier"));
    let lot_size = if mult > 0.0 { mult } else { 1.0 };
    let opt = get(o, "drvOptionType").and_then(Value::as_str);
    let class = if matches!(opt, Some("CALL" | "PUT")) {
        "OPTION"
    } else if js::str_or_empty(get(o, "exchangeSegment")).contains("FNO") {
        "FUTURE"
    } else {
        "EQUITY"
    };
    let mut m = Map::new();
    m.insert(
        "id".into(),
        json!(format!(
            "{}:{}",
            js::to_string(get(o, "exchangeSegment")),
            js::to_string(get(o, "securityId"))
        )),
    );
    js::set_opt(&mut m, "securityId", get(o, "securityId").cloned());
    js::set_opt(
        &mut m,
        "exchangeSegment",
        get(o, "exchangeSegment").cloned(),
    );
    js::set_opt(&mut m, "productType", get(o, "productType").cloned());
    m.insert("assetClass".into(), json!(class));
    m.insert("netQty".into(), js::num(net));
    m.insert("lotSize".into(), js::num(lot_size));
    m.insert(
        "lots".into(),
        js::num(js::round(net.abs() / lot_size).max(1.0)),
    );
    m.insert("unrealisedPnl".into(), js::num(num_or0("unrealizedProfit")));
    Value::Object(m)
}

/// `fetchDhanOpenPositions(creds)`: every non-flat, non-CLOSED position.
async fn fetch_open_positions(d: &Dhan<'_>) -> Result<Vec<Value>, String> {
    let raw = d.get_positions().await.map_err(|e| e.0)?;
    let list = match &raw {
        Value::Array(a) => a.clone(),
        _ => match get(Some(&raw), "data") {
            Some(Value::Array(a)) => a.clone(),
            _ => Vec::new(),
        },
    };
    let mut out = Vec::new();
    for p in list
        .iter()
        .filter(|p| get(Some(p), "positionType").and_then(Value::as_str) != Some("CLOSED"))
        .filter(|p| js::number_of(get(Some(p), "netQty")) != 0.0)
    {
        if p.is_null() {
            return Err("Cannot read properties of null (reading 'netQty')".into());
        }
        out.push(map_position(p));
    }
    Ok(out)
}

/// `makeDhanCloseExecutor(creds)`: a MARKET/IOC close through the same path as `place-order`.
async fn close_executor(d: &Dhan<'_>, intent: Value) -> Result<Value, String> {
    let i = Some(&intent);
    let product = get(i, "productType")
        .filter(|v| truthy(Some(v)))
        .cloned()
        .unwrap_or_else(|| json!("INTRADAY"));
    let corr = format!(
        "panic-{}-w{}",
        js::to_string(get(i, "positionId")),
        js::to_string(get(i, "wave"))
    );
    let corr: String = {
        let mut used = 0;
        corr.chars()
            .take_while(|c| {
                used += c.len_utf16();
                used <= 40
            })
            .collect()
    };
    let mut order = Map::new();
    js::set_opt(
        &mut order,
        "transactionType",
        get(i, "transactionType").cloned(),
    );
    js::set_opt(
        &mut order,
        "exchangeSegment",
        get(i, "exchangeSegment").cloned(),
    );
    order.insert("productType".into(), product);
    order.insert("orderType".into(), json!("MARKET"));
    order.insert("validity".into(), json!("IOC"));
    js::set_opt(&mut order, "securityId", get(i, "securityId").cloned());
    js::set_opt(&mut order, "lots", get(i, "lots").cloned());
    order.insert("correlationId".into(), json!(corr));
    let lot = get(i, "lotSize")
        .and_then(Value::as_f64)
        .unwrap_or(f64::NAN);
    d.place_order(&Value::Object(order), lot)
        .await
        .map_err(|e| e.0)
}

fn source_of(body: &Value, default: &str) -> String {
    let s = js::str_or_empty(get(Some(body), "source"));
    let s = if s.is_empty() { default.to_string() } else { s };
    let mut used = 0;
    s.chars()
        .take_while(|c| {
            used += c.len_utf16();
            used <= 40
        })
        .collect()
}

fn panic_opts<'a>(t: &Trading, on: &'a panic::OnEvent<'a>) -> Options<'a> {
    let mut o = Options::new(on);
    o.gap_ms = t.panic_gap_ms;
    o.retry_delays_ms = t.panic_retry_ms;
    o.jitter = t.panic_gap_ms > 0;
    o
}

/// F6: cancel every resting order first, then close every position (in that order, here).
async fn panic_close_all(t: &Trading, d: &Dhan<'_>, body: &Value) -> TResult<Value> {
    let intent = intent_id(body, "panic-close");
    let audit = SafeAudit::new(t.audit_log()?, now_ms);
    let on = |evt: Value| {
        let kind = format!("PANIC_{}", js::to_string(get(Some(&evt), "type")));
        audit.write(&intent, &kind, evt);
    };
    audit.write(
        &intent,
        "PANIC_CLOSE_ALL_REQUESTED",
        json!({ "source": source_of(body, "F6") }),
    );
    let stray_cancels: Vec<Value> = t
        .gate
        .drain_cancel()
        .into_iter()
        .filter(|o| {
            truthy(Some(o)) && (truthy(get(Some(o), "orderId")) || truthy(get(Some(o), "id")))
        })
        .collect();
    let stray_closes = t.gate.drain_close();
    if !stray_cancels.is_empty() || !stray_closes.is_empty() {
        audit.write(
            &intent,
            "PANIC_STRAY_FILLS_DETECTED",
            json!({ "strayCancels": stray_cancels, "strayCloses": stray_closes }),
        );
    }
    let opts = panic_opts(t, &on);
    let mut orders = fetch_open_orders(d).await.map_err(Fail::Other)?;
    orders.extend(stray_cancels);
    let cancel = |o: Value| -> BoxFuture<'_, Result<Value, String>> {
        Box::pin(async move {
            d.cancel_order(panic::order_id_of(&o).as_ref())
                .await
                .map_err(|e| e.0)
        })
    };
    let refetch_orders =
        || -> BoxFuture<'_, Result<Vec<Value>, String>> { Box::pin(fetch_open_orders(d)) };
    let cancel_result = panic::cancel_all(orders, &cancel, &refetch_orders, &opts)
        .await
        .map_err(Fail::Other)?;
    let positions = fetch_open_positions(d).await.map_err(Fail::Other)?;
    let close =
        |i: Value| -> BoxFuture<'_, Result<Value, String>> { Box::pin(close_executor(d, i)) };
    let refetch_positions =
        || -> BoxFuture<'_, Result<Vec<Value>, String>> { Box::pin(fetch_open_positions(d)) };
    let close_result = panic::close_all(positions, &close, &refetch_positions, &opts)
        .await
        .map_err(Fail::Other)?;
    audit.write(
        &intent,
        "PANIC_CLOSE_ALL_COMPLETE",
        json!({ "cancelSuccess": cancel_result["success"], "closeSuccess": close_result["success"] }),
    );
    let mut out = Map::new();
    out.insert("cancelAll".into(), cancel_result);
    out.insert("closeAll".into(), close_result);
    let failures = audit.failures();
    if !failures.is_empty() {
        out.insert("auditFailures".into(), Value::Array(failures));
    }
    Ok(Value::Object(out))
}

/// F7: cancel resting orders only.
async fn panic_cancel_all(t: &Trading, d: &Dhan<'_>, body: &Value) -> TResult<Value> {
    let intent = intent_id(body, "panic-cancel");
    let audit = SafeAudit::new(t.audit_log()?, now_ms);
    let on = |evt: Value| {
        let kind = format!("PANIC_{}", js::to_string(get(Some(&evt), "type")));
        audit.write(&intent, &kind, evt);
    };
    audit.write(
        &intent,
        "PANIC_CANCEL_ALL_REQUESTED",
        json!({ "source": source_of(body, "F7") }),
    );
    let stray: Vec<Value> = t
        .gate
        .drain_cancel()
        .into_iter()
        .filter(|o| {
            truthy(Some(o)) && (truthy(get(Some(o), "orderId")) || truthy(get(Some(o), "id")))
        })
        .collect();
    let opts = panic_opts(t, &on);
    let mut orders = fetch_open_orders(d).await.map_err(Fail::Other)?;
    orders.extend(stray);
    let cancel = |o: Value| -> BoxFuture<'_, Result<Value, String>> {
        Box::pin(async move {
            d.cancel_order(panic::order_id_of(&o).as_ref())
                .await
                .map_err(|e| e.0)
        })
    };
    let refetch =
        || -> BoxFuture<'_, Result<Vec<Value>, String>> { Box::pin(fetch_open_orders(d)) };
    let result = panic::cancel_all(orders, &cancel, &refetch, &opts)
        .await
        .map_err(Fail::Other)?;
    audit.write(
        &intent,
        "PANIC_CANCEL_ALL_COMPLETE",
        json!({ "success": result["success"] }),
    );
    let failures = audit.failures();
    if failures.is_empty() {
        return Ok(result);
    }
    let mut out = js::spread(&result);
    out.insert("auditFailures".into(), Value::Array(failures));
    Ok(Value::Object(out))
}

// ── basket-deploy: resolve and report only, never places an order ──

async fn basket_deploy(
    st: &Arc<AppState>,
    q: &Query,
    creds: &Creds,
    body: &Value,
) -> TResult<Value> {
    let basket = get(Some(body), "basket");
    let legs_ok = match get(basket, "legs") {
        Some(Value::Array(a)) => !a.is_empty() && a.len() <= 20,
        _ => false,
    };
    if !truthy(basket) || !legs_ok {
        return Err(trade_err(
            422,
            "BASKET_INVALID",
            "basket.legs must hold 1-20 legs",
        ));
    }
    let basket = basket.unwrap_or(&Value::Null);
    let symbol = v_symbol(q.get("symbol"), Some("NIFTY"))?;
    let intent = intent_id(body, "basket-resolve");
    let list = st.dhan_expiry_list(&symbol, creds).await?;
    let all: Vec<String> = match get(Some(&list), "data") {
        Some(Value::Array(a)) => a.iter().map(|v| js::to_string(Some(v))).collect(),
        _ => Vec::new(),
    };
    let mut lookahead: Vec<String> = all
        .iter()
        .take(BASKET_CHAIN_EXPIRY_LOOKAHEAD)
        .cloned()
        .collect();
    if let Some(Value::Array(legs)) = get(Some(basket), "legs") {
        for leg in legs {
            let spec = get(Some(leg), "expirySpec");
            if get(spec, "kind").and_then(Value::as_str) == Some("absolute") {
                let d = to_iso(&js::str_or_empty(get(spec, "date")));
                if !d.is_empty() && all.contains(&d) && !lookahead.contains(&d) {
                    lookahead.push(d);
                }
            }
        }
    }
    let spot: Mutex<Option<f64>> = Mutex::new(None);
    let fetched = join_all(lookahead.iter().map(|exp| {
        let spot = &spot;
        let symbol = &symbol;
        async move {
            match st.dhan_option_chain(symbol, exp, creds).await {
                Ok(oc) => {
                    let data = get(Some(&oc), "data");
                    let rows = basket::oc_to_rows(get(data, "oc"));
                    let lp = get(data, "last_price")
                        .and_then(Value::as_f64)
                        .filter(|f| f.is_finite());
                    let mut s = spot.lock().unwrap_or_else(|p| p.into_inner());
                    if s.is_none() {
                        *s = lp;
                    }
                    (exp.clone(), rows)
                }
                Err(e) => {
                    eprintln!(
                        "  proxy-rs: basket-deploy: chain fetch failed for {symbol} {exp}: {}",
                        js::truncate(e.message(), 120)
                    );
                    (exp.clone(), Vec::new())
                }
            }
        }
    }))
    .await;
    let by_expiry: IndexMap<String, Vec<basket::Row>> = fetched.into_iter().collect();
    let spot = spot.into_inner().unwrap_or_else(|p| p.into_inner());
    let step = get(Some(body), "stepSize")
        .and_then(Value::as_f64)
        .filter(|s| s.is_finite() && *s > 0.0)
        .or_else(|| basket::infer_step_size(lookahead.first().and_then(|e| by_expiry.get(e))))
        .unwrap_or(50.0);
    let chain = basket::Chain {
        expiries: all,
        by_expiry,
    };
    let resolved = basket::resolve_basket(basket, &chain, spot, step).map_err(Fail::Other)?;
    let spot_v = spot.map_or(Value::Null, js::num);
    st.trading.audit(
        &intent,
        "BASKET_RESOLVE",
        json!({
            "symbol": symbol, "spot": spot_v, "stepSize": js::num(step),
            "blockedForLive": resolved["blockedForLive"], "blockedLegIds": resolved["blockedLegIds"],
        }),
    )?;
    let mut out = resolved;
    out.insert("spot".into(), spot_v);
    out.insert("stepSize".into(), js::num(step));
    out.insert("symbol".into(), json!(symbol));
    Ok(Value::Object(out))
}

/// Start the risk engine: the 1 s dead-man's-switch heartbeat and the tick consumer on the
/// in-process Dhan tick channel (Node's `startRiskEngine()` + `tickBus.subscribe(handleTick)`).
/// Runs whether or not trading is on (paper only), so `/health` reports it truthfully.
pub fn start_risk_engine(st: &Arc<AppState>) {
    let hb = st.clone();
    let mut stop = st.shutdown.clone();
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_millis(risk::HEARTBEAT_MS));
        loop {
            tokio::select! {
                _ = crate::feed::until_shutdown(&mut stop) => break,
                _ = tick.tick() => hb.trading.risk.beat(now_ms()),
            }
        }
    });
    let eng = st.clone();
    let mut rx = st.feed.tick_sender().subscribe();
    let mut stop = st.shutdown.clone();
    tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = crate::feed::until_shutdown(&mut stop) => break,
                r = rx.recv() => match r {
                    Ok(t) => eng.trading.risk.handle_tick(&t),
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(_) => break,
                },
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn order_ids_and_intent_ids() {
        assert_eq!(v_order_id(Some(&json!("ABC-123"))).unwrap(), "ABC-123");
        assert_eq!(v_order_id(Some(&json!(42))).unwrap(), "42");
        assert_eq!(
            v_order_id(None).unwrap_err(),
            Fail::Input("Invalid orderId".into())
        );
        assert!(v_order_id(Some(&json!("a/b"))).is_err());
        assert!(v_order_id(Some(&json!("x".repeat(41)))).is_err());
        assert!(v_order_id(Some(&json!({}))).is_err());
        assert_eq!(
            intent_id(&json!({ "intentId": "k-1.2:3_x" }), "p"),
            "k-1.2:3_x"
        );
        let gen = intent_id(&json!({ "intentId": "bad id" }), "panic-close");
        assert!(gen.starts_with("panic-close-1"), "{gen}");
        assert_eq!(gen.rsplit('-').next().unwrap().len(), 6);
    }

    #[test]
    fn dhan_positions_map_to_panic_shapes() {
        let p = json!({ "exchangeSegment": "NSE_FNO", "securityId": "35001", "productType": "INTRADAY", "drvOptionType": "CALL", "netQty": -150, "multiplier": 75, "unrealizedProfit": "-1200.5", "positionType": "SHORT" });
        assert_eq!(
            js::to_json(&map_position(&p)),
            r#"{"id":"NSE_FNO:35001","securityId":"35001","exchangeSegment":"NSE_FNO","productType":"INTRADAY","assetClass":"OPTION","netQty":-150,"lotSize":75,"lots":2,"unrealisedPnl":-1200.5}"#
        );
        let f =
            map_position(&json!({ "exchangeSegment": "NSE_FNO", "securityId": 5, "netQty": "x" }));
        assert_eq!(f["assetClass"], "FUTURE");
        assert_eq!(js::to_json(&f["lots"]), "1");
        assert_eq!(js::to_json(&f["netQty"]), "0");
        let e = map_position(&json!({ "netQty": 10, "multiplier": 0 }));
        assert_eq!(e["id"], "undefined:undefined");
        assert_eq!(e["assetClass"], "EQUITY");
        assert_eq!(js::to_json(&e["lots"]), "10");
    }

    #[test]
    fn error_bodies() {
        assert_eq!(
            error_body(&trade_err(422, "X", "m"), "e"),
            (
                422,
                json!({ "status": "error", "error": "m", "message": "m", "code": "X" })
            )
        );
        assert_eq!(error_body(&Fail::Input("bad".into()), "e").0, 400);
        let (s, b) = error_body(&Fail::Other("y".repeat(500)), "e");
        assert_eq!(s, 502);
        assert_eq!(js::utf16_len(b["error"].as_str().unwrap()), 401);
        assert_eq!(b["code"], "UPSTREAM_ERROR");
    }
}
