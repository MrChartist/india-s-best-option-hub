//! The server-side order guard (ports `server/lib/orderGuard.mjs` and the session clock of
//! `server/lib/marketHours.mjs`): the ladder every `place-order` runs before Dhan is called.
//! First failure wins; the lot size comes from the exchange instrument master, never the client.

use std::collections::HashMap;

use serde_json::{json, Value};

use crate::js::{self, get, number_of, truthy};
use crate::time::ist_now_at;

use super::instruments::Instrument;

/// `DEFAULT_LIMITS` (key order matters: `effectiveLimits` walks it).
pub const DEFAULT_LIMITS: [(&str, f64); 7] = [
    ("maxLotsPerOrder", 10.0),
    ("maxNotionalPerOrder", 200_000.0),
    ("maxOrdersPerMinute", 15.0),
    ("maxOpenOrdersPerDay", 200.0),
    ("priceBandPct", 3.0),
    ("priceBandFloor", 2.0),
    ("expiryDayCutoffMinutesToClose", 10.0),
];

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Limits {
    pub max_lots_per_order: f64,
    pub max_notional_per_order: f64,
    pub max_orders_per_minute: f64,
    pub price_band_pct: f64,
    pub price_band_floor: f64,
    pub expiry_day_cutoff_minutes_to_close: f64,
}

/// `effectiveLimits(userLimits)`: each limit may only be lowered.
pub fn effective_limits(user: Option<&Value>) -> Limits {
    let pick = |key: &str, default: f64| {
        if !truthy(user) {
            return default;
        }
        let v = number_of(get(user, key));
        if v.is_finite() && v > 0.0 {
            default.min(v)
        } else {
            default
        }
    };
    let d = |k: &str| {
        DEFAULT_LIMITS
            .iter()
            .find(|(n, _)| *n == k)
            .map_or(0.0, |(_, v)| *v)
    };
    Limits {
        max_lots_per_order: pick("maxLotsPerOrder", d("maxLotsPerOrder")),
        max_notional_per_order: pick("maxNotionalPerOrder", d("maxNotionalPerOrder")),
        max_orders_per_minute: pick("maxOrdersPerMinute", d("maxOrdersPerMinute")),
        price_band_pct: pick("priceBandPct", d("priceBandPct")),
        price_band_floor: pick("priceBandFloor", d("priceBandFloor")),
        expiry_day_cutoff_minutes_to_close: pick(
            "expiryDayCutoffMinutesToClose",
            d("expiryDayCutoffMinutesToClose"),
        ),
    }
}

// ── Market session (marketHours.mjs; no special sessions are configured by the proxy) ──

const PRE_OPEN_START: i64 = 9 * 60;
const REGULAR_START: i64 = 9 * 60 + 15;
const REGULAR_END: i64 = 15 * 60 + 30;

#[derive(Debug, PartialEq, Eq)]
pub enum Session {
    Closed(&'static str),
    PreOpen,
    Open,
}

/// `marketSession(new Date(now))`.
pub fn market_session(now_ms: i64) -> Session {
    let t = ist_now_at(now_ms);
    if t.weekday == 0 || t.weekday == 6 {
        return Session::Closed("Weekend");
    }
    let m = t.hh * 60 + t.mm;
    if (REGULAR_START..REGULAR_END).contains(&m) {
        Session::Open
    } else if (PRE_OPEN_START..REGULAR_START).contains(&m) {
        Session::PreOpen
    } else {
        Session::Closed("Market closed (09:15–15:30 IST)")
    }
}

/// `minutesToClose(new Date(now))`.
pub fn minutes_to_close(now_ms: i64) -> i64 {
    let t = ist_now_at(now_ms);
    REGULAR_END - (t.hh * 60 + t.mm)
}

// ── Number formatting used in the messages ──

/// `x.toFixed(digits)` for |x| < 1e21 (exact decimal value, ties away from zero like V8).
pub fn to_fixed(x: f64, digits: usize) -> String {
    if !x.is_finite() {
        return js::number_to_string(x);
    }
    if x.abs() >= 1e21 {
        return js::number_to_string(x);
    }
    // 1100 fractional digits hold every double's exact expansion.
    let exact = format!("{:.1100}", x.abs());
    let (int, frac) = exact.split_once('.').unwrap_or((&exact, ""));
    let mut digits_v: Vec<u8> = int
        .bytes()
        .chain(frac.bytes().take(digits))
        .map(|b| b - b'0')
        .collect();
    let round_up = frac.as_bytes().get(digits).is_some_and(|b| *b >= b'5');
    if round_up {
        let mut i = digits_v.len();
        loop {
            if i == 0 {
                digits_v.insert(0, 1);
                break;
            }
            i -= 1;
            if digits_v[i] == 9 {
                digits_v[i] = 0;
            } else {
                digits_v[i] += 1;
                break;
            }
        }
    }
    let s: String = digits_v.iter().map(|d| char::from(b'0' + d)).collect();
    let int_len = s.len() - digits;
    let body = if digits == 0 {
        s
    } else {
        format!("{}.{}", &s[..int_len], &s[int_len..])
    };
    if x < 0.0 {
        format!("-{body}")
    } else {
        body
    }
}

/// `x.toLocaleString("en-IN")`: Indian digit grouping (12,34,567), at most 3 decimals.
pub fn to_locale_en_in(x: f64) -> String {
    if x.is_nan() {
        return "NaN".into();
    }
    if x.is_infinite() {
        return if x > 0.0 { "∞" } else { "-∞" }.into();
    }
    let fixed = to_fixed(x.abs(), 3);
    let (int, frac) = fixed.split_once('.').unwrap_or((&fixed, ""));
    let frac = frac.trim_end_matches('0');
    let mut grouped = String::new();
    let n = int.len();
    for (i, c) in int.chars().enumerate() {
        let left = n - i;
        if i > 0 && (left == 3 || (left > 3 && (left - 3) % 2 == 0)) {
            grouped.push(',');
        }
        grouped.push(c);
    }
    let neg = x < 0.0 && (int != "0" || !frac.is_empty());
    format!(
        "{}{grouped}{}{frac}",
        if neg { "-" } else { "" },
        if frac.is_empty() { "" } else { "." }
    )
}

// ── Rate limiting + duplicate detection (per client id) ──

const DUPLICATE_WINDOW_MS: i64 = 2000;

#[derive(Default)]
pub struct GuardState {
    /// clientId → accepted-order timestamps (last minute).
    order_timestamps: HashMap<String, Vec<i64>>,
    /// clientId → fingerprint → last accepted at (insertion-ordered, like a JS Map).
    recent_intents: HashMap<String, indexmap::IndexMap<String, i64>>,
}

/// `[seg, secId, side, lots, type].join("|")` (undefined / null join as "").
fn fingerprint_of(order: &Value) -> String {
    [
        "exchangeSegment",
        "securityId",
        "transactionType",
        "lots",
        "orderType",
    ]
    .iter()
    .map(|k| match get(Some(order), k) {
        None | Some(Value::Null) => String::new(),
        v => js::to_string(v),
    })
    .collect::<Vec<_>>()
    .join("|")
}

fn prune(list: &mut Vec<i64>, now: i64, window: i64) {
    while list.first().is_some_and(|t| now - t > window) {
        list.remove(0);
    }
}

impl GuardState {
    /// `recordOrder(clientId, order, now)`.
    pub fn record_order(&mut self, client_id: &str, order: &Value, now: i64) {
        let stamps = self
            .order_timestamps
            .entry(client_id.to_string())
            .or_default();
        stamps.push(now);
        prune(stamps, now, 60_000);
        let seen = self
            .recent_intents
            .entry(client_id.to_string())
            .or_default();
        seen.insert(fingerprint_of(order), now);
        seen.retain(|_, ts| now - *ts <= DUPLICATE_WINDOW_MS);
    }
}

/// A guard rejection: `{ ok: false, code, message }`.
#[derive(Debug, Clone, PartialEq)]
pub struct Block {
    pub code: &'static str,
    pub message: String,
}

fn block(code: &'static str, message: impl Into<String>) -> Block {
    Block {
        code,
        message: message.into(),
    }
}

/// The accepted verdict: `{ ok: true, warnings, lotSize, quantity, instrument }`.
#[derive(Debug, Clone, PartialEq)]
pub struct Verdict {
    pub warnings: Vec<String>,
    pub lot_size: f64,
    pub quantity: f64,
}

/// The context of `validateOrder(order, context)`.
pub struct GuardCtx<'a> {
    pub client_id: &'a str,
    pub live_armed: bool,
    pub ltp: Option<f64>,
    pub stale_ltp: Option<f64>,
    pub limits: Option<&'a Value>,
    pub now: i64,
}

/// Steps 1–3 of the ladder (before the instrument lookup). `Ok(lots)` to continue.
pub fn precheck(order: &Value, ctx: &GuardCtx<'_>) -> Result<f64, Block> {
    // 1. Live trading armed for this session (strictly `true`).
    if !ctx.live_armed {
        return Err(block(
            "NOT_ARMED",
            "Live trading is not armed for this session. No real order was sent.",
        ));
    }
    // 2. Market session.
    match market_session(ctx.now) {
        Session::PreOpen => {
            return Err(block(
                "PRE_OPEN",
                "Pre-open session (09:00–09:15 IST) — one-click orders are not accepted.",
            ))
        }
        Session::Closed(label) => {
            return Err(block(
                "MARKET_CLOSED",
                format!("{label}. No order was sent."),
            ))
        }
        Session::Open => {}
    }
    // 3. Shape of the request.
    if !order.is_object() && !order.is_array() {
        return Err(block("BAD_REQUEST", "Malformed order."));
    }
    let o = Some(order);
    if !truthy(get(o, "securityId")) {
        return Err(block(
            "NO_SECURITY_ID",
            "This instrument has no broker security ID — it can only be paper traded.",
        ));
    }
    let side = get(o, "transactionType");
    if !matches!(side.and_then(Value::as_str), Some("BUY" | "SELL")) {
        return Err(block(
            "BAD_SIDE",
            format!("Invalid transaction type: {}", js::to_string(side)),
        ));
    }
    let lots = number_of(get(o, "lots"));
    if !lots.is_finite() || lots <= 0.0 || lots.fract() != 0.0 {
        return Err(block(
            "BAD_LOTS",
            format!(
                "Lots must be a whole number greater than zero (got {}).",
                js::to_string(get(o, "lots"))
            ),
        ));
    }
    Ok(lots)
}

/// `order.exchangeSegment || "NSE_FNO"` as a string.
pub fn segment_of(order: &Value) -> String {
    let seg = get(Some(order), "exchangeSegment");
    if truthy(seg) {
        js::to_string(seg)
    } else {
        "NSE_FNO".into()
    }
}

/// Step 4: the authoritative lot size (`lookupInstrument` + `resolveLotSize`). `lookup` is the
/// instrument (or the index download failure message).
pub fn resolve_lot_size(
    order: &Value,
    lookup: Result<Option<&Instrument>, String>,
) -> Result<(f64, Option<Instrument>), Block> {
    let seg = segment_of(order);
    let id = js::to_string(get(Some(order), "securityId"));
    match lookup {
        Err(msg) => Err(block("LOT_SIZE_UNRESOLVED", msg)),
        Ok(None) => Err(block(
            "LOT_SIZE_UNRESOLVED",
            format!(
                "Unknown instrument {seg}:{id} — refusing to guess lot size. Refresh the instrument master and try again."
            ),
        )),
        Ok(Some(i)) if !(i.lot_size.is_finite() && i.lot_size > 0.0) => Err(block(
            "LOT_SIZE_UNRESOLVED",
            format!(
                "Instrument {seg}:{id} ({}) reports lot size {} — refusing to place an order on it.",
                i.trading_symbol,
                js::number_to_string(i.lot_size)
            ),
        )),
        Ok(Some(i)) => Ok((i.lot_size, Some(i.clone()))),
    }
}

/// Steps 5–9 and the reservation (`reserve: true`), run under the guard-state lock so the rate
/// and duplicate checks and the record are one atomic step, as in Node.
pub fn finish(
    state: &mut GuardState,
    order: &Value,
    ctx: &GuardCtx<'_>,
    lots: f64,
    lot_size: f64,
    instrument: Option<&Instrument>,
) -> Result<Verdict, Block> {
    let limits = effective_limits(ctx.limits);
    let mut warnings = Vec::new();
    let o = Some(order);
    let n = js::number_to_string;

    // 5. Fat-finger ceilings.
    if lots > limits.max_lots_per_order {
        return Err(block(
            "MAX_LOTS",
            format!(
                "{} lots exceeds your {}-lot per-order cap.",
                n(lots),
                n(limits.max_lots_per_order)
            ),
        ));
    }
    let quantity = lots * lot_size;
    let price_num = number_of(get(o, "price"));
    let ref_price = match (ctx.ltp, ctx.stale_ltp) {
        (Some(l), _) if l.is_finite() && l > 0.0 => l,
        (_, Some(s)) if s.is_finite() && s > 0.0 => {
            s.max(if price_num.is_nan() || price_num == 0.0 {
                0.0
            } else {
                price_num
            })
        }
        _ => price_num,
    };
    let order_type = get(o, "orderType").and_then(Value::as_str);
    if ref_price.is_finite() && ref_price > 0.0 {
        let notional = quantity * ref_price;
        if notional > limits.max_notional_per_order {
            return Err(block(
                "MAX_NOTIONAL",
                format!(
                    "₹{} exceeds your ₹{} per-order cap ({} lot{} × {} × ₹{}).",
                    to_locale_en_in(js::round(notional)),
                    to_locale_en_in(limits.max_notional_per_order),
                    n(lots),
                    if lots > 1.0 { "s" } else { "" },
                    n(lot_size),
                    n(ref_price)
                ),
            ));
        }
    } else if order_type != Some("MARKET") {
        warnings.push("No reference price available — notional cap could not be checked.".into());
    }

    // 6. Price sanity band (needs a fresh price).
    let fresh_ltp = ctx.ltp.filter(|l| l.is_finite() && *l > 0.0);
    if order_type == Some("LIMIT") && fresh_ltp.is_none() {
        warnings.push("No live price: the limit-price sanity band could not be checked.".into());
    }
    if let (Some("LIMIT"), Some(ltp)) = (order_type, fresh_ltp) {
        let price = price_num;
        let band = ((ltp * limits.price_band_pct) / 100.0).max(limits.price_band_floor);
        if !price.is_finite() || (price - ltp).abs() > band {
            return Err(block(
                "PRICE_BAND",
                format!(
                    "Limit price ₹{} is more than ₹{} away from LTP ₹{}. Re-enter the price if this is deliberate.",
                    n(price),
                    to_fixed(band, 2),
                    n(ltp)
                ),
            ));
        }
    }

    // 7. Rate limit.
    let now = ctx.now;
    let count = match state.order_timestamps.get_mut(ctx.client_id) {
        Some(stamps) => {
            prune(stamps, now, 60_000);
            stamps.len()
        }
        None => 0,
    };
    if count as f64 >= limits.max_orders_per_minute {
        return Err(block(
            "RATE_LIMIT",
            format!(
                "{} orders in the last minute — rate limit hit. Nothing was sent.",
                n(limits.max_orders_per_minute)
            ),
        ));
    }

    // 8. Duplicate intent.
    let last_seen = state
        .recent_intents
        .get(ctx.client_id)
        .and_then(|m| m.get(&fingerprint_of(order)))
        .copied();
    if let Some(last) = last_seen.filter(|t| *t != 0) {
        if now - last < DUPLICATE_WINDOW_MS {
            return Err(block(
                "DUPLICATE",
                format!(
                    "Identical order {}s ago — blocked as a double-tap.",
                    to_fixed((now - last) as f64 / 1000.0, 1)
                ),
            ));
        }
    }

    // 9. Expiry-day cutoff: a warning, never a block.
    let mins = minutes_to_close(now);
    if instrument.is_some_and(|i| !i.expiry.is_empty())
        && (mins as f64) <= limits.expiry_day_cutoff_minutes_to_close
        && mins > 0
    {
        warnings.push(format!(
            "{mins} minutes to close — spreads and decay are extreme."
        ));
    }

    state.record_order(ctx.client_id, order, now);
    Ok(Verdict {
        warnings,
        lot_size,
        quantity,
    })
}

/// `guardPrices(key)`: `ltp` only from a connected feed and a tick under 10 s old; otherwise the
/// last known price as `staleLtp` (notional cap only).
pub fn guard_prices(
    ltp: Option<&Value>,
    timestamp: Option<&Value>,
    connected: bool,
    now: i64,
) -> (Option<f64>, Option<f64>) {
    let price = ltp
        .and_then(Value::as_f64)
        .filter(|p| p.is_finite() && *p > 0.0);
    let ts = timestamp.and_then(Value::as_f64).filter(|t| t.is_finite());
    let fresh = connected && price.is_some() && ts.is_some_and(|t| now as f64 - t <= 10_000.0);
    if fresh {
        (price, None)
    } else {
        (None, price)
    }
}

/// The `warnings` array of the answer.
pub fn warnings_json(w: &[String]) -> Value {
    json!(w)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Tuesday 2025-10-21 11:00 IST.
    const OPEN: i64 = 1_761_024_600_000;

    fn inst(lot: f64, expiry: &str) -> Instrument {
        Instrument {
            lot_size: lot,
            trading_symbol: "NIFTY-Oct2025-25000-CE".into(),
            expiry: expiry.into(),
            ..Default::default()
        }
    }

    fn ctx<'a>(limits: Option<&'a Value>) -> GuardCtx<'a> {
        GuardCtx {
            client_id: "C1",
            live_armed: true,
            ltp: None,
            stale_ltp: None,
            limits,
            now: OPEN,
        }
    }

    fn run(order: &Value, c: &GuardCtx<'_>, st: &mut GuardState) -> Result<Verdict, Block> {
        let lots = precheck(order, c)?;
        let i = inst(75.0, "2025-10-28 14:30:00");
        let (lot, ins) = resolve_lot_size(order, Ok(Some(&i)))?;
        finish(st, order, c, lots, lot, ins.as_ref())
    }

    fn order() -> Value {
        json!({ "securityId": "35001", "exchangeSegment": "NSE_FNO", "transactionType": "BUY", "lots": 1, "orderType": "MARKET" })
    }

    #[test]
    fn sessions() {
        assert_eq!(market_session(OPEN), Session::Open);
        // 09:05 IST
        assert_eq!(market_session(OPEN - 115 * 60_000), Session::PreOpen);
        // 09:15 IST opens; 15:30 closes.
        assert_eq!(market_session(OPEN - 105 * 60_000), Session::Open);
        assert_eq!(
            market_session(OPEN + 270 * 60_000),
            Session::Closed("Market closed (09:15–15:30 IST)")
        );
        assert_eq!(
            market_session(OPEN + 4 * 86_400_000),
            Session::Closed("Weekend")
        );
        assert_eq!(minutes_to_close(OPEN), 270);
    }

    #[test]
    fn formatting() {
        assert_eq!(to_fixed(3.0, 2), "3.00");
        assert_eq!(to_fixed(0.125, 2), "0.13");
        assert_eq!(to_fixed(1.005, 2), "1.00");
        assert_eq!(to_fixed(0.5, 0), "1");
        assert_eq!(to_fixed(9.995, 2), "9.99");
        assert_eq!(to_fixed(99.999, 2), "100.00");
        assert_eq!(to_fixed(-0.001, 2), "-0.00");
        assert_eq!(to_fixed(-0.0, 2), "0.00");
        assert_eq!(to_fixed(1.25, 1), "1.3");
        assert_eq!(to_locale_en_in(200000.0), "2,00,000");
        assert_eq!(to_locale_en_in(1234567.0), "12,34,567");
        assert_eq!(to_locale_en_in(999.0), "999");
        assert_eq!(to_locale_en_in(1000.0), "1,000");
        assert_eq!(to_locale_en_in(1500.5), "1,500.5");
        assert_eq!(to_locale_en_in(0.12345), "0.123");
        assert_eq!(to_locale_en_in(-12345678.9), "-1,23,45,678.9");
    }

    #[test]
    fn ladder_order_and_messages() {
        let mut st = GuardState::default();
        let mut c = ctx(None);
        c.live_armed = false;
        assert_eq!(precheck(&order(), &c).unwrap_err().code, "NOT_ARMED");
        let mut c = ctx(None);
        c.now = OPEN - 115 * 60_000;
        assert_eq!(precheck(&order(), &c).unwrap_err().code, "PRE_OPEN");
        c.now = OPEN + 4 * 86_400_000;
        assert_eq!(
            precheck(&order(), &c).unwrap_err().message,
            "Weekend. No order was sent."
        );
        let c = ctx(None);
        let mut o = order();
        o["securityId"] = json!("");
        assert_eq!(precheck(&o, &c).unwrap_err().code, "NO_SECURITY_ID");
        let mut o = order();
        o["transactionType"] = json!("buy");
        assert_eq!(
            precheck(&o, &c).unwrap_err().message,
            "Invalid transaction type: buy"
        );
        o.as_object_mut().unwrap().remove("transactionType");
        assert_eq!(
            precheck(&o, &c).unwrap_err().message,
            "Invalid transaction type: undefined"
        );
        for (lots, shown) in [
            (json!(1.5), "1.5"),
            (json!(0), "0"),
            (json!("x"), "x"),
            (Value::Null, "null"),
        ] {
            let mut o = order();
            o["lots"] = lots;
            assert_eq!(
                precheck(&o, &c).unwrap_err().message,
                format!("Lots must be a whole number greater than zero (got {shown}).")
            );
        }
        let mut o = order();
        o["lots"] = json!("2");
        assert_eq!(precheck(&o, &c).unwrap(), 2.0);

        // 4. lot size
        assert_eq!(
            resolve_lot_size(&order(), Ok(None)).unwrap_err().message,
            "Unknown instrument NSE_FNO:35001 — refusing to guess lot size. Refresh the instrument master and try again."
        );
        assert_eq!(
            resolve_lot_size(&order(), Ok(Some(&inst(0.0, "")))).unwrap_err().message,
            "Instrument NSE_FNO:35001 (NIFTY-Oct2025-25000-CE) reports lot size 0 — refusing to place an order on it."
        );
        assert_eq!(
            resolve_lot_size(
                &order(),
                Err("Failed to download Dhan instrument master: 500".into())
            )
            .unwrap_err()
            .code,
            "LOT_SIZE_UNRESOLVED"
        );

        // 5. caps
        let mut o = order();
        o["lots"] = json!(11);
        assert_eq!(
            run(&o, &c, &mut st).unwrap_err().message,
            "11 lots exceeds your 10-lot per-order cap."
        );
        let lim = json!({ "maxLotsPerOrder": 20, "maxNotionalPerOrder": "1500.5" });
        let c2 = ctx(Some(&lim));
        assert_eq!(
            run(&o, &c2, &mut st).unwrap_err().message,
            "11 lots exceeds your 10-lot per-order cap."
        );
        let mut o = order();
        o["price"] = json!(100);
        o["orderType"] = json!("LIMIT");
        assert_eq!(
            run(&o, &c2, &mut st).unwrap_err().message,
            "₹7,500 exceeds your ₹1,500.5 per-order cap (1 lot × 75 × ₹100)."
        );
        let mut o = order();
        o["lots"] = json!(10);
        let mut c3 = ctx(None);
        c3.stale_ltp = Some(300.0);
        assert_eq!(
            run(&o, &c3, &mut st).unwrap_err().message,
            "₹2,25,000 exceeds your ₹2,00,000 per-order cap (10 lots × 75 × ₹300)."
        );
    }

    #[test]
    fn price_band_warnings_rate_and_duplicates() {
        let mut st = GuardState::default();
        let mut c = ctx(None);
        c.ltp = Some(100.0);
        let mut o = order();
        o["orderType"] = json!("LIMIT");
        o["price"] = json!(103.5);
        assert_eq!(
            run(&o, &c, &mut st).unwrap_err().message,
            "Limit price ₹103.5 is more than ₹3.00 away from LTP ₹100. Re-enter the price if this is deliberate."
        );
        o["price"] = json!("abc");
        assert_eq!(run(&o, &c, &mut st).unwrap_err().code, "PRICE_BAND");
        o["price"] = json!(102.5);
        let v = run(&o, &c, &mut st).unwrap();
        assert_eq!(v.lot_size, 75.0);
        assert_eq!(v.quantity, 75.0);
        assert!(v.warnings.is_empty());
        // Same fingerprint within 2 s: duplicate.
        c.now += 1500;
        assert_eq!(
            run(&o, &c, &mut st).unwrap_err().message,
            "Identical order 1.5s ago — blocked as a double-tap."
        );
        c.now += 600;
        assert!(run(&o, &c, &mut st).is_ok());

        // No price at all: warnings, not blocks.
        let mut c = ctx(None);
        c.client_id = "C2";
        let mut o = order();
        o["orderType"] = json!("LIMIT");
        let v = run(&o, &c, &mut st).unwrap();
        assert_eq!(
            v.warnings,
            vec![
                "No reference price available — notional cap could not be checked.".to_string(),
                "No live price: the limit-price sanity band could not be checked.".to_string()
            ]
        );

        // Rate limit: user limit of 2 per minute.
        let lim = json!({ "maxOrdersPerMinute": 2 });
        let mut c = ctx(Some(&lim));
        c.client_id = "C3";
        for i in 0..2 {
            let mut o = order();
            o["lots"] = json!(i + 1);
            c.now += 1;
            assert!(run(&o, &c, &mut st).is_ok());
        }
        c.now += 1;
        assert_eq!(
            run(&order(), &c, &mut st).unwrap_err().message,
            "2 orders in the last minute — rate limit hit. Nothing was sent."
        );
        c.now += 60_001;
        assert!(run(&order(), &c, &mut st).is_ok());

        // Expiry-day warning in the last 10 minutes.
        let mut c = ctx(None);
        c.client_id = "C4";
        c.now = OPEN + 262 * 60_000;
        let v = run(&order(), &c, &mut st).unwrap();
        assert_eq!(
            v.warnings,
            vec!["8 minutes to close — spreads and decay are extreme.".to_string()]
        );
    }

    #[test]
    fn prices_for_the_guard() {
        let now = 1_000_000;
        let ts = json!(now - 5_000);
        assert_eq!(
            guard_prices(Some(&json!(101.5)), Some(&ts), true, now),
            (Some(101.5), None)
        );
        assert_eq!(
            guard_prices(Some(&json!(101.5)), Some(&ts), false, now),
            (None, Some(101.5))
        );
        assert_eq!(
            guard_prices(Some(&json!(101.5)), Some(&json!(now - 10_001)), true, now),
            (None, Some(101.5))
        );
        assert_eq!(
            guard_prices(Some(&json!(0)), Some(&ts), true, now),
            (None, None)
        );
        assert_eq!(guard_prices(None, None, true, now), (None, None));
    }
}
