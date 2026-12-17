//! Close All / Cancel All (ports `server/lib/panicLayer.mjs`, `panicLegExecution.mjs` and the
//! queues of `panicGate.mjs`).
//!
//! Close All runs three waves with a hard barrier between them: A buys back every short option
//! (biggest unrealised loss first), B sells the long options (the hedges), C closes futures and
//! equity. An insufficient-margin rejection in B stops B, re-runs A's failures, then resumes B.
//! Success is a re-fetched, empty position book, never "every call returned 200". Cancel All
//! sweeps twice, 1.5 s apart, re-fetching in between, and succeeds only on an empty order book.
//! Executors and fetchers are injected, so this file has no Dhan knowledge.

use std::future::Future;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Mutex;

use futures_util::future::{join_all, BoxFuture};
use serde_json::{json, Map, Value};

use crate::js::{self, get, number_of};

pub const WAVE_CONCURRENCY: usize = 3;
pub const CANCEL_SWEEP_GAP_MS: u64 = 1500;
const NETWORK_RETRY_DELAYS_MS: [u64; 2] = [400, 1200];

/// Places one close order (resolves on success, fails with the broker's own words).
pub type Executor<'a> = dyn Fn(Value) -> BoxFuture<'a, Result<Value, String>> + Send + Sync + 'a;
/// Re-fetches the open book (orders or positions).
pub type Fetcher<'a> = dyn Fn() -> BoxFuture<'a, Result<Vec<Value>, String>> + Send + Sync + 'a;
pub type OnEvent<'a> = dyn Fn(Value) + Send + Sync + 'a;

pub struct Options<'a> {
    pub concurrency: usize,
    pub on_event: &'a OnEvent<'a>,
    /// The Cancel All gap (1500 ms).
    pub gap_ms: u64,
    /// Wait before the two network retries of a leg (400 ms, 1200 ms, ±20 % jitter).
    pub retry_delays_ms: [u64; 2],
    pub jitter: bool,
}

impl<'a> Options<'a> {
    pub fn new(on_event: &'a OnEvent<'a>) -> Self {
        Self {
            concurrency: WAVE_CONCURRENCY,
            on_event,
            gap_ms: CANCEL_SWEEP_GAP_MS,
            retry_delays_ms: NETWORK_RETRY_DELAYS_MS,
            jitter: true,
        }
    }
}

fn jittered(ms: u64) -> u64 {
    // ±20 %, from the clock's sub-second noise (no RNG crate needed for a back-off).
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.subsec_nanos())
        .unwrap_or(0);
    let r = f64::from(nanos % 1_000_000) / 1_000_000.0; // [0, 1)
    let delta = ms as f64 * 0.2 * (r * 2.0 - 1.0);
    js::round(ms as f64 + delta).max(0.0) as u64
}

async fn sleep(ms: u64) {
    if ms > 0 {
        tokio::time::sleep(std::time::Duration::from_millis(ms)).await;
    }
}

/// `classifyRejection(message)`: most specific first.
pub fn classify_rejection(message: &str) -> &'static str {
    let t = message.to_lowercase();
    let has_5xx = {
        let b = t.as_bytes();
        (0..b.len().saturating_sub(2)).any(|i| {
            b[i] == b'5'
                && b[i + 1].is_ascii_digit()
                && b[i + 2].is_ascii_digit()
                && (i == 0 || !is_word(b[i - 1]))
                && (i + 3 == b.len() || !is_word(b[i + 3]))
        })
    };
    let market_closed = regex_market_closed(&t);
    if t.contains("freeze") {
        "FREEZE_QTY"
    } else if t.contains("insufficient") || t.contains("margin") {
        "INSUFFICIENT_MARGIN"
    } else if market_closed || t.contains("circuit") {
        "MARKET_CLOSED_OR_CIRCUIT"
    } else if has_5xx
        || [
            "network",
            "timeout",
            "econnreset",
            "etimedout",
            "fetch failed",
            "socket hang up",
            "enotfound",
        ]
        .iter()
        .any(|n| t.contains(n))
    {
        "NETWORK"
    } else {
        "UNKNOWN"
    }
}

fn is_word(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

/// `/market\s*(is\s*)?closed/i` on lower-cased text.
fn regex_market_closed(t: &str) -> bool {
    let skip_ws = |s: &str| {
        s.trim_start_matches(|c: char| js::is_js_space(c))
            .to_string()
    };
    let mut rest = t;
    while let Some(i) = rest.find("market") {
        let after = skip_ws(&rest[i + 6..]);
        if after.starts_with("closed") {
            return true;
        }
        if let Some(a) = after.strip_prefix("is") {
            if skip_ws(a).starts_with("closed") {
                return true;
            }
        }
        rest = &rest[i + 6..];
    }
    false
}

/// `buildCloseIntent(position, wave)`: the MARKET/IOC order that closes one position.
pub fn build_close_intent(p: &Value, wave: u8) -> Map<String, Value> {
    let pos = Some(p);
    let fin = |k: &str| {
        get(pos, k)
            .and_then(Value::as_f64)
            .filter(|f| f.is_finite())
    };
    let lot_size = fin("lotSize").filter(|l| *l > 0.0).unwrap_or(1.0);
    let net = number_of(get(pos, "netQty"));
    let lots = fin("lots").filter(|l| *l > 0.0).unwrap_or_else(|| {
        let n = if net.is_nan() { 0.0 } else { net };
        js::round(n.abs() / lot_size).max(1.0)
    });
    let mut m = Map::new();
    js::set_opt(&mut m, "positionId", get(pos, "id").cloned());
    js::set_opt(&mut m, "securityId", get(pos, "securityId").cloned());
    js::set_opt(
        &mut m,
        "exchangeSegment",
        get(pos, "exchangeSegment").cloned(),
    );
    js::set_opt(&mut m, "productType", get(pos, "productType").cloned());
    m.insert(
        "transactionType".into(),
        json!(if net < 0.0 { "BUY" } else { "SELL" }),
    );
    m.insert("lots".into(), js::num(lots));
    m.insert("lotSize".into(), js::num(lot_size));
    m.insert("quantity".into(), js::num(lots * lot_size));
    m.insert("orderType".into(), json!("MARKET"));
    m.insert("validity".into(), json!("IOC"));
    m.insert("wave".into(), json!(wave));
    m
}

/// `runPool(items, concurrency, handler, shouldStop)`: input order kept; `None` = never dispatched.
pub async fn run_pool<R, F, Fut>(
    n: usize,
    concurrency: usize,
    handler: F,
    should_stop: &(dyn Fn() -> bool + Sync),
) -> Vec<Option<R>>
where
    F: Fn(usize) -> Fut,
    Fut: Future<Output = R>,
{
    let cursor = AtomicUsize::new(0);
    let results: Mutex<Vec<Option<R>>> = Mutex::new((0..n).map(|_| None).collect());
    let worker = || async {
        while cursor.load(Ordering::SeqCst) < n {
            if should_stop() {
                return;
            }
            let i = cursor.fetch_add(1, Ordering::SeqCst);
            if i >= n {
                return;
            }
            // Like JS, where every worker reaches its first `await` before any item settles: let
            // the other workers pull their first item before this one can finish.
            tokio::task::yield_now().await;
            let r = handler(i).await;
            results.lock().unwrap_or_else(|p| p.into_inner())[i] = Some(r);
        }
    };
    join_all((0..concurrency.min(n)).map(|_| worker())).await;
    results.into_inner().unwrap_or_else(|p| p.into_inner())
}

fn msg_or_undefined(m: &mut Map<String, Value>, message: &str) {
    m.insert("message".into(), Value::String(message.to_string()));
}

/// `submitLegWithFreezeSlicing(closeIntent, orderExecutor, onEvent)`: freeze-quantity halving and
/// two network retries, no other retries.
pub async fn submit_leg(
    intent: &Map<String, Value>,
    exec: &Executor<'_>,
    opts: &Options<'_>,
) -> Map<String, Value> {
    let total = intent.get("lots").and_then(Value::as_f64).unwrap_or(0.0);
    let lot_size = intent.get("lotSize").and_then(Value::as_f64).unwrap_or(1.0);
    let wave = intent.get("wave").cloned().unwrap_or(Value::Null);
    let pid = intent.get("positionId").cloned();
    let mut remaining = total;
    let mut slice = remaining;
    let mut retries = 0usize;
    let mut slices: Vec<Value> = Vec::new();
    let ev = |kind: &str, lots: f64, extra: &[(&str, Value)]| {
        let mut m = Map::new();
        m.insert("type".into(), json!(kind));
        m.insert("wave".into(), wave.clone());
        js::set_opt(&mut m, "positionId", pid.clone());
        m.insert("lots".into(), js::num(lots));
        for (k, v) in extra {
            m.insert((*k).into(), v.clone());
        }
        (opts.on_event)(Value::Object(m));
    };
    while remaining > 0.0 {
        let mut one = intent.clone();
        one.insert("lots".into(), js::num(slice));
        one.insert("quantity".into(), js::num(slice * lot_size));
        ev("ORDER_SUBMIT", slice, &[]);
        match exec(Value::Object(one)).await {
            Ok(result) => {
                let status = match get(Some(&result), "status") {
                    None | Some(Value::Null) => json!("TRADED"),
                    Some(s) => s.clone(),
                };
                slices.push(json!({ "ok": true, "lots": js::num(slice), "result": result }));
                ev("ORDER_TERMINAL", slice, &[("status", status)]);
                remaining -= slice;
                retries = 0;
                let next = slice.min(remaining);
                slice = if next == 0.0 || next.is_nan() {
                    remaining
                } else {
                    next
                };
            }
            Err(message) => {
                let class = classify_rejection(&message);
                ev(
                    "ORDER_REJECTED",
                    slice,
                    &[
                        ("classification", json!(class)),
                        ("message", json!(message)),
                    ],
                );
                if class == "FREEZE_QTY" && slice > 1.0 {
                    slice = (slice / 2.0).floor().max(1.0);
                    continue;
                }
                if class == "NETWORK" && retries < opts.retry_delays_ms.len() {
                    let d = opts.retry_delays_ms[retries];
                    sleep(if opts.jitter { jittered(d) } else { d }).await;
                    retries += 1;
                    continue;
                }
                let mut s = Map::new();
                s.insert("ok".into(), json!(false));
                s.insert("lots".into(), js::num(slice));
                s.insert("classification".into(), json!(class));
                msg_or_undefined(&mut s, &message);
                slices.push(Value::Object(s));
                let mut out = Map::new();
                out.insert("ok".into(), json!(false));
                js::set_opt(&mut out, "positionId", pid.clone());
                out.insert("filledLots".into(), js::num(total - remaining));
                out.insert("remainingLots".into(), js::num(remaining));
                out.insert("classification".into(), json!(class));
                msg_or_undefined(&mut out, &message);
                out.insert("sliceOutcomes".into(), Value::Array(slices));
                return out;
            }
        }
    }
    let mut out = Map::new();
    out.insert("ok".into(), json!(true));
    js::set_opt(&mut out, "positionId", pid);
    out.insert("filledLots".into(), js::num(total));
    out.insert("remainingLots".into(), json!(0));
    out.insert("sliceOutcomes".into(), Value::Array(slices));
    out
}

fn is_option(p: &Value) -> bool {
    get(Some(p), "assetClass").and_then(Value::as_str) == Some("OPTION")
}
fn is_short_option(p: &Value) -> bool {
    is_option(p) && number_of(get(Some(p), "netQty")) < 0.0
}
fn is_long_option(p: &Value) -> bool {
    is_option(p) && number_of(get(Some(p), "netQty")) > 0.0
}
fn loss_magnitude(p: &Value) -> f64 {
    let pnl = number_of(get(Some(p), "unrealisedPnl"));
    if pnl.is_finite() && pnl < 0.0 {
        -pnl
    } else {
        0.0
    }
}

/// One wave's result: `{ wave, results, notAttempted, marginStop[, resumed] }`.
pub struct Wave {
    pub wave: u8,
    pub results: Vec<Map<String, Value>>,
    pub not_attempted: Vec<Value>,
    pub margin_stop: bool,
    pub resumed: Option<Box<Wave>>,
}

impl Wave {
    pub fn to_json(&self) -> Value {
        let mut m = Map::new();
        m.insert("wave".into(), json!(self.wave));
        m.insert(
            "results".into(),
            Value::Array(self.results.iter().cloned().map(Value::Object).collect()),
        );
        m.insert(
            "notAttempted".into(),
            Value::Array(self.not_attempted.clone()),
        );
        m.insert("marginStop".into(), json!(self.margin_stop));
        if let Some(r) = &self.resumed {
            m.insert("resumed".into(), r.to_json());
        }
        Value::Object(m)
    }
}

fn result_ok(r: &Map<String, Value>) -> bool {
    r.get("ok") == Some(&Value::Bool(true))
}

/// `runWave(positions, waveNumber, orderExecutor, ctx)`.
async fn run_wave(
    positions: Vec<Value>,
    wave: u8,
    exec: &Executor<'_>,
    opts: &Options<'_>,
) -> Wave {
    (opts.on_event)(json!({ "type": "WAVE_OPEN", "wave": wave, "count": positions.len() }));
    let margin_stop = AtomicBool::new(false);
    let stop = || margin_stop.load(Ordering::SeqCst);
    let outcomes = run_pool(
        positions.len(),
        opts.concurrency,
        |i| {
            let pos = &positions[i];
            let margin_stop = &margin_stop;
            async move {
                let outcome = submit_leg(&build_close_intent(pos, wave), exec, opts).await;
                if wave == 2
                    && !result_ok(&outcome)
                    && outcome.get("classification").and_then(Value::as_str)
                        == Some("INSUFFICIENT_MARGIN")
                {
                    margin_stop.store(true, Ordering::SeqCst);
                }
                let mut r = Map::new();
                r.insert("position".into(), pos.clone());
                for (k, v) in outcome {
                    r.insert(k, v);
                }
                r
            }
        },
        &stop,
    )
    .await;
    let mut results = Vec::new();
    let mut not_attempted = Vec::new();
    for (i, o) in outcomes.into_iter().enumerate() {
        match o {
            Some(r) => results.push(r),
            None => not_attempted.push(positions[i].clone()),
        }
    }
    let ms = margin_stop.load(Ordering::SeqCst);
    let closed = results.iter().filter(|r| result_ok(r)).count();
    (opts.on_event)(json!({
        "type": "WAVE_CLOSE",
        "wave": wave,
        "closed": closed,
        "failed": results.len() - closed,
        "notAttempted": not_attempted.len(),
        "marginStop": ms,
    }));
    Wave {
        wave,
        results,
        not_attempted,
        margin_stop: ms,
        resumed: None,
    }
}

/// `closeAll(openPositions, orderExecutor, fetchOpenPositions, options)`.
pub async fn close_all(
    open_positions: Vec<Value>,
    exec: &Executor<'_>,
    fetch_open_positions: &Fetcher<'_>,
    opts: &Options<'_>,
) -> Result<Value, String> {
    let mut shorts: Vec<Value> = open_positions
        .iter()
        .filter(|p| is_short_option(p))
        .cloned()
        .collect();
    // Stable sort, biggest loss first (ties keep input order).
    shorts.sort_by(|a, b| {
        loss_magnitude(b)
            .partial_cmp(&loss_magnitude(a))
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    let longs: Vec<Value> = open_positions
        .iter()
        .filter(|p| is_long_option(p))
        .cloned()
        .collect();
    let others: Vec<Value> = open_positions
        .iter()
        .filter(|p| !is_short_option(p) && !is_long_option(p))
        .cloned()
        .collect();

    let mut wave_a = run_wave(shorts, 1, exec, opts).await;
    let mut wave_b = run_wave(longs, 2, exec, opts).await;
    if wave_b.margin_stop {
        let unresolved_a: Vec<Value> = wave_a
            .results
            .iter()
            .filter(|r| !result_ok(r))
            .filter_map(|r| r.get("position").cloned())
            .collect();
        (opts.on_event)(
            json!({ "type": "WAVE_RESUME", "wave": 1, "count": unresolved_a.len(), "reason": "INSUFFICIENT_MARGIN_IN_WAVE_B" }),
        );
        let resumed_a = run_wave(unresolved_a, 1, exec, opts).await;
        let mut remaining_b = wave_b.not_attempted.clone();
        remaining_b.extend(
            wave_b
                .results
                .iter()
                .filter(|r| {
                    !result_ok(r)
                        && r.get("classification").and_then(Value::as_str)
                            == Some("INSUFFICIENT_MARGIN")
                })
                .filter_map(|r| r.get("position").cloned()),
        );
        (opts.on_event)(
            json!({ "type": "WAVE_RESUME", "wave": 2, "count": remaining_b.len(), "reason": "AFTER_WAVE_A_RESUME" }),
        );
        let resumed_b = run_wave(remaining_b, 2, exec, opts).await;
        wave_b.resumed = Some(Box::new(resumed_b));
        wave_a.resumed = Some(Box::new(resumed_a));
    }
    let wave_c = run_wave(others, 3, exec, opts).await;

    let remaining = fetch_open_positions().await?;
    let success = remaining.is_empty();
    (opts.on_event)(json!({
        "type": if success { "CLOSE_ALL_SUCCESS" } else { "CLOSE_ALL_INCOMPLETE" },
        "remaining": remaining.len(),
    }));
    Ok(json!({
        "success": success,
        "remainingPositions": remaining,
        "waves": { "a": wave_a.to_json(), "b": wave_b.to_json(), "c": wave_c.to_json() },
    }))
}

/// `order?.orderId ?? order?.id`.
pub fn order_id_of(order: &Value) -> Option<Value> {
    js::nullish(get(Some(order), "orderId"), get(Some(order), "id")).cloned()
}

async fn cancel_sweep(
    orders: &[Value],
    cancel: &Executor<'_>,
    opts: &Options<'_>,
    pass: u8,
) -> Value {
    (opts.on_event)(json!({ "type": "CANCEL_SWEEP_START", "pass": pass, "count": orders.len() }));
    let never = || false;
    let outcomes = run_pool(
        orders.len(),
        opts.concurrency,
        |i| {
            let order = &orders[i];
            async move {
                let id = order_id_of(order);
                let ev = |kind: &str, message: Option<&str>| {
                    let mut m = Map::new();
                    m.insert("type".into(), json!(kind));
                    m.insert("pass".into(), json!(pass));
                    js::set_opt(&mut m, "orderId", id.clone());
                    if let Some(msg) = message {
                        m.insert("message".into(), json!(msg));
                    }
                    (opts.on_event)(Value::Object(m));
                };
                match cancel(order.clone()).await {
                    Ok(result) => {
                        ev("ORDER_CANCELLED", None);
                        json!({ "ok": true, "order": order, "result": result })
                    }
                    Err(message) => {
                        ev("CANCEL_FAILED", Some(&message));
                        json!({ "ok": false, "order": order, "message": message })
                    }
                }
            }
        },
        &never,
    )
    .await;
    let results: Vec<Value> = outcomes
        .into_iter()
        .map(|o| o.unwrap_or(Value::Null))
        .collect();
    let ok = results.iter().filter(|r| r["ok"] == true).count();
    let failed = results.iter().filter(|r| r["ok"] == false).count();
    (opts.on_event)(
        json!({ "type": "CANCEL_SWEEP_END", "pass": pass, "ok": ok, "failed": failed }),
    );
    json!({ "results": results })
}

/// `cancelAll(openOrders, cancelExecutor, fetchOpenOrders, options)`.
pub async fn cancel_all(
    open_orders: Vec<Value>,
    cancel: &Executor<'_>,
    fetch_open_orders: &Fetcher<'_>,
    opts: &Options<'_>,
) -> Result<Value, String> {
    let first = cancel_sweep(&open_orders, cancel, opts, 1).await;
    sleep(opts.gap_ms).await;
    let refetched = fetch_open_orders().await?;
    let second = cancel_sweep(&refetched, cancel, opts, 2).await;
    let still_open = fetch_open_orders().await?;
    let success = still_open.is_empty();
    (opts.on_event)(json!({
        "type": if success { "CANCEL_ALL_SUCCESS" } else { "CANCEL_ALL_INCOMPLETE" },
        "remaining": still_open.len(),
    }));
    Ok(json!({ "success": success, "passes": [first, second], "remainingOrders": still_open }))
}

/// `panicGate`'s stale-fill queues. Nothing in the proxy fills them yet (as in Node); Close All
/// and Cancel All drain them.
#[derive(Default)]
pub struct PanicGate {
    cancel: Mutex<Vec<Value>>,
    close: Mutex<Vec<Value>>,
}

impl PanicGate {
    /// `recordStaleFill(order)`: TRADED → close queue, anything else → cancel queue. (No order
    /// path calls it yet, in Node either.)
    #[allow(dead_code)]
    pub fn record_stale_fill(&self, order: &Value) {
        if !order.is_object() {
            return;
        }
        let q = if get(Some(order), "status").and_then(Value::as_str) == Some("TRADED") {
            &self.close
        } else {
            &self.cancel
        };
        q.lock()
            .unwrap_or_else(|p| p.into_inner())
            .push(order.clone());
    }

    pub fn drain_cancel(&self) -> Vec<Value> {
        std::mem::take(&mut *self.cancel.lock().unwrap_or_else(|p| p.into_inner()))
    }

    pub fn drain_close(&self) -> Vec<Value> {
        std::mem::take(&mut *self.close.lock().unwrap_or_else(|p| p.into_inner()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn pos(id: &str, class: &str, net: f64, pnl: f64) -> Value {
        json!({ "id": id, "securityId": id, "exchangeSegment": "NSE_FNO", "productType": "INTRADAY", "assetClass": class, "netQty": net, "lotSize": 75, "lots": (net.abs() / 75.0).round().max(1.0), "unrealisedPnl": pnl })
    }

    struct Rec {
        events: Mutex<Vec<Value>>,
        calls: Mutex<Vec<Value>>,
    }

    fn rec() -> Rec {
        Rec {
            events: Mutex::new(Vec::new()),
            calls: Mutex::new(Vec::new()),
        }
    }

    fn quick<'a>(on: &'a OnEvent<'a>) -> Options<'a> {
        Options {
            concurrency: WAVE_CONCURRENCY,
            on_event: on,
            gap_ms: 0,
            retry_delays_ms: [0, 0],
            jitter: false,
        }
    }

    #[test]
    fn classification() {
        assert_eq!(
            classify_rejection("Dhan API error [400]: Freeze quantity exceeded"),
            "FREEZE_QTY"
        );
        assert_eq!(
            classify_rejection("RMS: Margin shortfall"),
            "INSUFFICIENT_MARGIN"
        );
        assert_eq!(
            classify_rejection("Market is  closed"),
            "MARKET_CLOSED_OR_CIRCUIT"
        );
        assert_eq!(
            classify_rejection("marketclosed"),
            "MARKET_CLOSED_OR_CIRCUIT"
        );
        assert_eq!(
            classify_rejection("upper CIRCUIT hit"),
            "MARKET_CLOSED_OR_CIRCUIT"
        );
        assert_eq!(
            classify_rejection("Dhan API error [502]: bad gateway"),
            "NETWORK"
        );
        assert_eq!(classify_rejection("fetch failed"), "NETWORK");
        assert_eq!(classify_rejection("code 5000"), "UNKNOWN");
        assert_eq!(classify_rejection("x500y"), "UNKNOWN");
        assert_eq!(classify_rejection("market open"), "UNKNOWN");
        assert_eq!(classify_rejection(""), "UNKNOWN");
    }

    #[test]
    fn close_intent_shape() {
        let p = json!({ "id": "NSE_FNO:1", "securityId": "1", "exchangeSegment": "NSE_FNO", "netQty": -150, "lotSize": 75 });
        assert_eq!(
            js::to_json(&Value::Object(build_close_intent(&p, 1))),
            r#"{"positionId":"NSE_FNO:1","securityId":"1","exchangeSegment":"NSE_FNO","transactionType":"BUY","lots":2,"lotSize":75,"quantity":150,"orderType":"MARKET","validity":"IOC","wave":1}"#
        );
    }

    #[tokio::test]
    async fn waves_order_freeze_slicing_and_margin_resume() {
        let r = rec();
        let on = |e: Value| r.events.lock().unwrap().push(e);
        let opts = quick(&on);
        // Scripted broker: freeze on >2 lots for S1; first long fails on margin; S2 fails once on
        // margin, then succeeds on the resume.
        let tries: Mutex<HashMap<String, usize>> = Mutex::new(HashMap::new());
        let exec = |intent: Value| -> BoxFuture<'_, Result<Value, String>> {
            r.calls.lock().unwrap().push(intent.clone());
            let id = intent["positionId"].as_str().unwrap().to_string();
            let n = {
                let mut t = tries.lock().unwrap();
                let e = t.entry(id.clone()).or_default();
                *e += 1;
                *e
            };
            Box::pin(async move {
                match id.as_str() {
                    "S1" if intent["lots"].as_f64().unwrap() > 2.0 => {
                        Err("Dhan API error [400]: Freeze limit".into())
                    }
                    "S2" if n == 1 => Err("Insufficient funds".into()),
                    "L1" if n == 1 => Err("Dhan API error [400]: margin".into()),
                    _ => Ok(json!({ "orderId": format!("{id}-{n}"), "orderStatus": "TRANSIT" })),
                }
            })
        };
        let fetch =
            || -> BoxFuture<'_, Result<Vec<Value>, String>> { Box::pin(async { Ok(vec![]) }) };
        let positions = vec![
            pos("F1", "FUTURE", 75.0, -10.0),
            pos("L1", "OPTION", 75.0, 5.0),
            pos("S2", "OPTION", -75.0, -100.0),
            pos("S1", "OPTION", -375.0, -500.0),
            pos("L2", "OPTION", 150.0, 0.0),
        ];
        let out = close_all(positions, &exec, &fetch, &opts).await.unwrap();
        assert_eq!(out["success"], true);
        let calls: Vec<String> = r
            .calls
            .lock()
            .unwrap()
            .iter()
            .map(|c| {
                format!(
                    "{}:{}:{}",
                    c["positionId"].as_str().unwrap(),
                    c["transactionType"].as_str().unwrap(),
                    js::to_json(&c["lots"])
                )
            })
            .collect();
        // S1 (biggest loss) first: 5 lots freeze → 2, 2, then 1.
        assert_eq!(calls[0], "S1:BUY:5");
        assert!(calls.contains(&"S1:BUY:2".to_string()));
        assert!(calls.contains(&"S1:BUY:1".to_string()));
        // Wave C (futures) goes last.
        assert_eq!(calls.last().unwrap(), "F1:SELL:1");
        let a = &out["waves"]["a"];
        assert_eq!(a["results"][0]["position"]["id"], "S1");
        assert_eq!(a["results"][0]["ok"], true);
        assert_eq!(a["results"][0]["filledLots"].as_f64(), Some(5.0));
        assert_eq!(a["results"][1]["ok"], false);
        assert_eq!(a["results"][1]["classification"], "INSUFFICIENT_MARGIN");
        // Margin stop in B: S2 retried in A's resume, then L1 in B's resume.
        let b = &out["waves"]["b"];
        assert_eq!(b["marginStop"], true);
        assert_eq!(a["resumed"]["results"][0]["position"]["id"], "S2");
        assert_eq!(a["resumed"]["results"][0]["ok"], true);
        assert_eq!(b["resumed"]["results"][0]["position"]["id"], "L1");
        assert_eq!(b["resumed"]["results"][0]["ok"], true);
        let kinds: Vec<String> = r
            .events
            .lock()
            .unwrap()
            .iter()
            .filter(|e| {
                e["type"].as_str().unwrap().starts_with("WAVE_") || e["type"] == "CLOSE_ALL_SUCCESS"
            })
            .map(|e| format!("{}{}", e["type"].as_str().unwrap(), e["wave"]))
            .collect();
        assert_eq!(
            kinds,
            [
                "WAVE_OPEN1",
                "WAVE_CLOSE1",
                "WAVE_OPEN2",
                "WAVE_CLOSE2",
                "WAVE_RESUME1",
                "WAVE_OPEN1",
                "WAVE_CLOSE1",
                "WAVE_RESUME2",
                "WAVE_OPEN2",
                "WAVE_CLOSE2",
                "WAVE_OPEN3",
                "WAVE_CLOSE3",
                "CLOSE_ALL_SUCCESSnull"
            ]
        );
    }

    #[tokio::test]
    async fn network_retries_twice_then_fails_and_book_not_empty() {
        let r = rec();
        let on = |e: Value| r.events.lock().unwrap().push(e);
        let opts = quick(&on);
        let exec = |intent: Value| -> BoxFuture<'_, Result<Value, String>> {
            r.calls.lock().unwrap().push(intent);
            Box::pin(async { Err("fetch failed".to_string()) })
        };
        let left = pos("E1", "EQUITY", 10.0, 0.0);
        let fetch = || -> BoxFuture<'_, Result<Vec<Value>, String>> {
            let l = left.clone();
            Box::pin(async move { Ok(vec![l]) })
        };
        let out = close_all(vec![left.clone()], &exec, &fetch, &opts)
            .await
            .unwrap();
        assert_eq!(r.calls.lock().unwrap().len(), 3, "first try + 2 retries");
        assert_eq!(out["success"], false);
        let c = &out["waves"]["c"]["results"][0];
        assert_eq!(c["classification"], "NETWORK");
        assert_eq!(c["remainingLots"].as_f64(), Some(1.0));
        assert_eq!(c["message"], "fetch failed");
        assert_eq!(out["remainingPositions"][0]["id"], "E1");
    }

    #[tokio::test]
    async fn cancel_all_two_passes() {
        let r = rec();
        let on = |e: Value| r.events.lock().unwrap().push(e);
        let opts = quick(&on);
        let cancel = |o: Value| -> BoxFuture<'_, Result<Value, String>> {
            r.calls.lock().unwrap().push(o.clone());
            Box::pin(async move {
                if o["orderId"] == "bad" {
                    Err("Dhan API error [400]: already traded".into())
                } else {
                    Ok(json!({ "orderId": o["orderId"], "orderStatus": "CANCELLED" }))
                }
            })
        };
        let fetches = AtomicUsize::new(0);
        let fetch = || -> BoxFuture<'_, Result<Vec<Value>, String>> {
            let n = fetches.fetch_add(1, Ordering::SeqCst);
            Box::pin(async move {
                Ok(if n == 0 {
                    vec![json!({ "orderId": "late" })]
                } else {
                    vec![]
                })
            })
        };
        let out = cancel_all(
            vec![
                json!({ "orderId": "a" }),
                json!({ "id": "b" }),
                json!({ "orderId": "bad" }),
            ],
            &cancel,
            &fetch,
            &opts,
        )
        .await
        .unwrap();
        assert_eq!(out["success"], true);
        assert_eq!(out["passes"][0]["results"].as_array().unwrap().len(), 3);
        assert_eq!(out["passes"][0]["results"][2]["ok"], false);
        assert_eq!(out["passes"][1]["results"][0]["order"]["orderId"], "late");
        let ends: Vec<Value> = r
            .events
            .lock()
            .unwrap()
            .iter()
            .filter(|e| e["type"] == "CANCEL_SWEEP_END")
            .cloned()
            .collect();
        assert_eq!(
            js::to_json(&ends[0]),
            r#"{"type":"CANCEL_SWEEP_END","pass":1,"ok":2,"failed":1}"#
        );
        let gate = PanicGate::default();
        gate.record_stale_fill(&json!({ "orderId": "x", "status": "TRADED" }));
        gate.record_stale_fill(&json!({ "orderId": "y" }));
        gate.record_stale_fill(&json!(5));
        assert_eq!(gate.drain_close().len(), 1);
        assert_eq!(gate.drain_cancel().len(), 1);
        assert!(gate.drain_cancel().is_empty());
    }
}
