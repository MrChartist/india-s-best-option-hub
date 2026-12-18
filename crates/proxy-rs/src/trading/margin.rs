//! Exact margin from Dhan for a strategy: the read-only `margin-calc` trading endpoint (ports
//! `server/lib/marginCalc.mjs`, the contract lookup of `server/lib/marginContracts.mjs` and
//! `calculateMargin` / `calculateMultiMargin` of `server/brokers/dhan.mjs`).
//!
//! `POST /api/dhan-proxy?endpoint=margin-calc` with `{ legs: [...], productType? }`. Nothing is
//! placed, modified or cancelled: Dhan's margin calculator only computes.
//!
//! - Every leg is margined on its own (`POST /margincalculator`: `perLeg[]` and the available
//!   balance). For two or more legs `POST /margincalculator/multi` runs as well; when it answers, its
//!   total is the headline (`hedgeBenefit: true`). When it fails the legs are summed and labelled
//!   "per leg, no hedge benefit", with `basketError`.
//! - Input rules are the order path's: segment, side and product vocabularies, a numeric
//!   securityId or a contract by its terms (resolved against the scrip master), whole lots, and the
//!   lot size from the master (a quantity that is not a lot multiple is refused).
//! - Dhan calls go through their own queue (one start every 125 ms, about 8 a second; 120 deep,
//!   20 s max wait → 429 `MARGIN_QUEUE_BUSY`), identical requests are cached for 30 s per account
//!   (sha256 of the account and the legs, never the token) and share one computation in flight.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use futures_util::future::{join_all, BoxFuture, FutureExt, Shared};
use indexmap::IndexMap;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use super::broker::Dhan;
use super::instruments::{find_contract, segment_for_symbol, Instrument};
use super::{trade_err, Fail, TResult};
use crate::cache::{Priority, RateQueue};
use crate::dhan::Creds;
use crate::error::ProxyError;
use crate::js::{self, get};
use crate::state::AppState;
use crate::time::now_ms;

pub const MARGIN_SEGMENTS: [&str; 5] = ["NSE_FNO", "BSE_FNO", "MCX_COMM", "NSE_EQ", "BSE_EQ"];
pub const MARGIN_PRODUCTS: [&str; 3] = ["INTRADAY", "MARGIN", "CNC"];
pub const MAX_MARGIN_LEGS: usize = 20;
pub const MAX_MARGIN_LOTS: f64 = 1000.0;
pub const MARGIN_CACHE_TTL_MS: i64 = 30_000;
/// Dhan's non-trading APIs allow 20 requests a second; stay well under it (about 8 a second).
pub const MARGIN_QUEUE_INTERVAL_MS: u64 = 125;
const MARGIN_CACHE_MAX: usize = 256;

pub const PER_LEG_LABEL: &str = "per leg, no hedge benefit";
pub const BASKET_LABEL: &str = "basket, with hedge benefit";
pub const SINGLE_LABEL: &str = "single leg";

/// A contract named by its terms (`symbol`, `expiry`, `strike`, `optionType`).
#[derive(Debug, Clone, PartialEq)]
pub struct Contract {
    pub symbol: String,
    pub expiry: String,
    pub strike: f64,
    pub option_type: String,
}

/// One validated leg (`validateMarginRequest`'s output).
#[derive(Debug, Clone, PartialEq)]
pub struct Leg {
    pub transaction_type: String,
    pub product_type: String,
    pub lots: Option<f64>,
    pub quantity: Option<f64>,
    pub price: f64,
    pub trigger_price: Option<f64>,
    /// Set for a securityId leg.
    pub security_id: Option<String>,
    /// Set for a contract leg.
    pub contract: Option<Contract>,
    pub exchange_segment: String,
}

/// A leg resolved against the master (`resolveMarginLegs`).
#[derive(Debug, Clone, PartialEq)]
pub struct Resolved {
    pub security_id: String,
    pub exchange_segment: String,
    pub transaction_type: String,
    pub product_type: String,
    pub quantity: f64,
    pub lot_size: f64,
    pub price: f64,
    pub trigger_price: Option<f64>,
    pub trading_symbol: String,
}

fn bad(msg: impl Into<String>) -> Fail {
    trade_err(422, "MARGIN_INPUT_INVALID", msg)
}

/// `String(v).slice(0, n)` in UTF-16 units.
fn js_slice(v: Option<&Value>, n: usize) -> String {
    let s = js::to_string(v);
    let mut out = String::new();
    let mut used = 0;
    for c in s.chars() {
        if used + c.len_utf16() > n {
            break;
        }
        used += c.len_utf16();
        out.push(c);
    }
    out
}

fn str_slice(s: &str, n: usize) -> String {
    js_slice(Some(&Value::String(s.to_string())), n)
}

/// A JSON number (`typeof v === "number"`).
fn number(v: Option<&Value>) -> Option<f64> {
    v.and_then(Value::as_f64)
}

/// `isPosInt(v)`.
fn pos_int(v: Option<&Value>) -> Option<f64> {
    number(v).filter(|n| n.is_finite() && n.fract() == 0.0 && *n > 0.0)
}

/// `v !== undefined && v !== null`.
fn present(v: Option<&Value>) -> bool {
    !matches!(v, None | Some(Value::Null))
}

fn one_of(v: Option<&Value>, set: &[&str]) -> Option<String> {
    v.and_then(Value::as_str)
        .filter(|s| set.contains(s))
        .map(str::to_string)
}

fn is_digits(s: &str, max: usize) -> bool {
    (1..=max).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit())
}

fn is_symbol(s: &str) -> bool {
    (1..=20).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'&' || b == b'-')
}

fn is_iso(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10
        && b.iter().enumerate().all(|(i, c)| match i {
            4 | 7 => *c == b'-',
            _ => c.is_ascii_digit(),
        })
}

/// `validateMarginRequest(body)`: normalised legs, or 422 `MARGIN_INPUT_INVALID` naming the first
/// problem. Numbers are accepted only as JSON numbers.
pub fn validate(body: &Value) -> TResult<Vec<Leg>> {
    let Value::Object(_) = body else {
        return Err(bad("Send { legs: [...] }"));
    };
    let legs = match get(Some(body), "legs") {
        Some(Value::Array(a)) if !a.is_empty() && a.len() <= MAX_MARGIN_LEGS => a,
        _ => return Err(bad(format!("legs must hold 1-{MAX_MARGIN_LEGS} legs"))),
    };
    let default_product = js::nullish(get(Some(body), "productType"), None)
        .cloned()
        .unwrap_or_else(|| json!("MARGIN"));
    let Some(default_product) = one_of(Some(&default_product), &MARGIN_PRODUCTS) else {
        return Err(bad(format!(
            "Invalid productType: {}",
            js_slice(Some(&default_product), 20)
        )));
    };

    legs.iter()
        .enumerate()
        .map(|(i, leg)| {
            let at = format!("Leg {}: ", i + 1);
            let Value::Object(_) = leg else {
                return Err(bad(format!("{at}not an object")));
            };
            let l = Some(leg);
            let Some(transaction_type) = one_of(get(l, "transactionType"), &["BUY", "SELL"]) else {
                return Err(bad(format!("{at}transactionType must be BUY or SELL")));
            };
            let product_type = match js::nullish(get(l, "productType"), None) {
                None => default_product.clone(),
                Some(p) => one_of(Some(p), &MARGIN_PRODUCTS)
                    .ok_or_else(|| bad(format!("{at}invalid productType")))?,
            };

            let (has_lots, has_qty) = (present(get(l, "lots")), present(get(l, "quantity")));
            if has_lots == has_qty {
                return Err(bad(format!("{at}send exactly one of lots or quantity")));
            }
            let lots = if has_lots {
                match pos_int(get(l, "lots")).filter(|n| *n <= MAX_MARGIN_LOTS) {
                    Some(n) => Some(n),
                    None => {
                        return Err(bad(format!(
                            "{at}lots must be a whole number from 1 to {}",
                            js::number_to_string(MAX_MARGIN_LOTS)
                        )))
                    }
                }
            } else {
                None
            };
            let quantity =
                if has_qty {
                    Some(pos_int(get(l, "quantity")).ok_or_else(|| {
                        bad(format!("{at}quantity must be a positive whole number"))
                    })?)
                } else {
                    None
                };

            let price = number(get(l, "price"))
                .filter(|p| p.is_finite() && *p >= 0.0)
                .ok_or_else(|| bad(format!("{at}price must be a number ≥ 0")))?;
            // `leg.triggerPrice !== undefined`: an explicit null is refused.
            let trigger_price = match get(l, "triggerPrice") {
                None => None,
                Some(v) => Some(
                    number(Some(v))
                        .filter(|p| p.is_finite() && *p > 0.0)
                        .ok_or_else(|| {
                            bad(format!("{at}triggerPrice must be a positive number"))
                        })?,
                ),
            };

            let mut out = Leg {
                transaction_type,
                product_type,
                lots,
                quantity,
                price,
                trigger_price,
                security_id: None,
                contract: None,
                exchange_segment: String::new(),
            };

            let sid = get(l, "securityId");
            if present(sid) && sid != Some(&Value::String(String::new())) {
                let security_id = js::to_string(sid);
                if !is_digits(&security_id, 12) {
                    return Err(bad(format!("{at}securityId must be numeric")));
                }
                let seg = js::nullish(get(l, "exchangeSegment"), None)
                    .cloned()
                    .unwrap_or_else(|| json!("NSE_FNO"));
                out.exchange_segment = one_of(Some(&seg), &MARGIN_SEGMENTS).ok_or_else(|| {
                    bad(format!(
                        "{at}unsupported exchangeSegment {}",
                        js_slice(Some(&seg), 20)
                    ))
                })?;
                out.security_id = Some(security_id);
                return Ok(out);
            }

            // A contract named by its terms, resolved against the instrument master later.
            let symbol = match get(l, "symbol") {
                Some(Value::String(s)) => js::trim(s).to_uppercase(),
                _ => String::new(),
            };
            if !is_symbol(&symbol) {
                return Err(bad(format!("{at}send a securityId or a symbol")));
            }
            let expiry = match get(l, "expiry") {
                Some(Value::String(s)) => str_slice(s, 10),
                _ => String::new(),
            };
            if !is_iso(&expiry) {
                return Err(bad(format!("{at}expiry must be yyyy-mm-dd")));
            }
            let Some(option_type) = one_of(get(l, "optionType"), &["CE", "PE", "FUT"]) else {
                return Err(bad(format!("{at}optionType must be CE, PE or FUT")));
            };
            let strike = if option_type == "FUT" {
                0.0
            } else {
                number(get(l, "strike"))
                    .filter(|k| k.is_finite() && *k > 0.0)
                    .ok_or_else(|| bad(format!("{at}strike must be a positive number")))?
            };
            let seg = js::nullish(get(l, "exchangeSegment"), None)
                .cloned()
                .unwrap_or_else(|| json!(segment_for_symbol(&symbol)));
            out.exchange_segment = one_of(Some(&seg), &MARGIN_SEGMENTS).ok_or_else(|| {
                bad(format!(
                    "{at}unsupported exchangeSegment {}",
                    js_slice(Some(&seg), 20)
                ))
            })?;
            out.contract = Some(Contract {
                symbol,
                expiry,
                strike,
                option_type,
            });
            Ok(out)
        })
        .collect()
}

fn opt_num(v: Option<f64>) -> Value {
    v.map_or(Value::String(String::new()), js::num)
}

/// `marginCacheKey(clientId, legs)`: sha256 of the account and every leg field (never the token).
pub fn cache_key(client_id: &str, legs: &[Leg]) -> String {
    let canon: Vec<Value> = legs
        .iter()
        .map(|l| {
            let contract = l.contract.as_ref().map_or(String::new(), |c| {
                format!(
                    "{}|{}|{}|{}",
                    c.symbol,
                    c.expiry,
                    js::number_to_string(c.strike),
                    c.option_type
                )
            });
            json!([
                l.exchange_segment,
                l.security_id.clone().unwrap_or_default(),
                contract,
                l.transaction_type,
                l.product_type,
                opt_num(l.lots),
                opt_num(l.quantity),
                js::num(l.price),
                opt_num(l.trigger_price),
            ])
        })
        .collect();
    let text = js::to_json(&json!([client_id, canon]));
    Sha256::digest(text.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// What `resolveMarginLegs` needs from the instrument master.
pub trait Master {
    /// `findContract(index, …)` (the index must load: a download failure is an error).
    fn find(&self, c: &Contract, seg: &str) -> Option<&Instrument>;
    /// `lookupInstrument(seg, id)`.
    fn lookup(&self, seg: &str, id: &str) -> Option<&Instrument>;
}

/// `resolveMarginLegs(legs, deps)`: every leg's securityId, authoritative lot size and quantity.
pub fn resolve(legs: &[Leg], master: &dyn Master) -> TResult<Vec<Resolved>> {
    legs.iter()
        .enumerate()
        .map(|(i, leg)| {
            let at = format!("Leg {}: ", i + 1);
            let (security_id, instrument) = match (&leg.security_id, &leg.contract) {
                (Some(id), _) => (id.clone(), master.lookup(&leg.exchange_segment, id)),
                (None, Some(c)) => {
                    let Some(inst) = master.find(c, &leg.exchange_segment) else {
                        let what = if c.option_type == "FUT" {
                            "FUT".to_string()
                        } else {
                            format!("{} {}", js::number_to_string(c.strike), c.option_type)
                        };
                        return Err(trade_err(
                            422,
                            "CONTRACT_NOT_FOUND",
                            format!(
                                "{at}{} {} {what} is not in the exchange instrument master",
                                c.symbol, c.expiry
                            ),
                        ));
                    };
                    (inst.security_id.clone(), Some(inst))
                }
                (None, None) => return Err(Fail::Other("leg without a target".into())),
            };
            // `resolveLotSize(seg, id)`: the master's lot size, never a guess.
            let seg = &leg.exchange_segment;
            let lot_size = match master.lookup(seg, &security_id) {
                None => {
                    return Err(trade_err(
                        422,
                        "LOT_SIZE_UNRESOLVED",
                        format!("{at}Unknown instrument {seg}:{security_id} — refusing to guess lot size. Refresh the instrument master and try again."),
                    ))
                }
                Some(i) if !(i.lot_size.is_finite() && i.lot_size > 0.0) => {
                    return Err(trade_err(
                        422,
                        "LOT_SIZE_UNRESOLVED",
                        format!(
                            "{at}Instrument {seg}:{security_id} ({}) reports lot size {} — refusing to place an order on it.",
                            i.trading_symbol,
                            js::number_to_string(i.lot_size)
                        ),
                    ))
                }
                Some(i) => i.lot_size,
            };
            let quantity = match leg.lots {
                Some(lots) => lots * lot_size,
                None => leg.quantity.unwrap_or(0.0),
            };
            if quantity % lot_size != 0.0 {
                return Err(trade_err(
                    422,
                    "QTY_NOT_LOT_MULTIPLE",
                    format!(
                        "{at}quantity {} is not a multiple of the lot size {}",
                        js::number_to_string(quantity),
                        js::number_to_string(lot_size)
                    ),
                ));
            }
            Ok(Resolved {
                security_id,
                exchange_segment: leg.exchange_segment.clone(),
                transaction_type: leg.transaction_type.clone(),
                product_type: leg.product_type.clone(),
                quantity,
                lot_size,
                price: leg.price,
                trigger_price: leg.trigger_price,
                trading_symbol: instrument.map(|i| i.trading_symbol.clone()).unwrap_or_default(),
            })
        })
        .collect()
}

/// `buildMarginRequest(clientId, leg)`: Dhan's MarginRequest body.
pub fn build_request(client_id: &str, leg: &Resolved) -> Value {
    let mut m = Map::new();
    m.insert("dhanClientId".into(), json!(client_id));
    m.insert("exchangeSegment".into(), json!(leg.exchange_segment));
    m.insert("transactionType".into(), json!(leg.transaction_type));
    m.insert("quantity".into(), js::num(leg.quantity));
    m.insert("productType".into(), json!(leg.product_type));
    m.insert("securityId".into(), json!(leg.security_id));
    m.insert("price".into(), js::num(leg.price));
    if let Some(t) = leg.trigger_price {
        m.insert("triggerPrice".into(), js::num(t));
    }
    Value::Object(m)
}

/// `num(v)`: a finite number (strings may carry thousands separators), else null.
fn num(v: Option<&Value>) -> Option<f64> {
    let n = match v {
        Some(Value::String(s)) => js::number_from_str(&s.replace(',', "")),
        other => js::number_of(other),
    };
    n.is_finite().then_some(n)
}

fn round2(n: f64) -> f64 {
    js::round(n * 100.0) / 100.0
}

/// `unwrap(raw)`: Dhan's `{ data: {...} }` envelope, when there is one.
fn unwrap(raw: &Value) -> &Value {
    match raw.get("data") {
        Some(d @ Value::Object(_)) if js::truthy(Some(raw)) => d,
        _ => raw,
    }
}

fn val(n: Option<f64>) -> Value {
    n.map_or(Value::Null, js::num)
}

/// One per-leg row (`mapLegMargin`): missing figures stay null, never 0.
#[derive(Debug, Clone, PartialEq)]
pub struct LegMargin {
    pub leg: Resolved,
    pub span: Option<f64>,
    pub exposure: Option<f64>,
    pub variable: Option<f64>,
    pub total: Option<f64>,
    pub available: Option<f64>,
}

/// `mapLegMargin(leg, raw)`.
pub fn map_leg(leg: &Resolved, raw: &Value) -> LegMargin {
    let r = if raw.is_null() {
        &Value::Null
    } else {
        unwrap(raw)
    };
    let f = |k: &str| num(r.get(k));
    LegMargin {
        leg: leg.clone(),
        span: f("spanMargin"),
        exposure: f("exposureMargin"),
        variable: f("variableMargin"),
        total: f("totalMargin"),
        available: f("availableBalance"),
    }
}

impl LegMargin {
    fn to_json(&self) -> Value {
        json!({
            "securityId": self.leg.security_id,
            "exchangeSegment": self.leg.exchange_segment,
            "tradingSymbol": self.leg.trading_symbol,
            "transactionType": self.leg.transaction_type,
            "quantity": js::num(self.leg.quantity),
            "lotSize": js::num(self.leg.lot_size),
            "span": val(self.span),
            "exposure": val(self.exposure),
            "variable": val(self.variable),
            "total": val(self.total),
            "available": val(self.available),
        })
    }
}

fn sum_of(rows: &[LegMargin], f: impl Fn(&LegMargin) -> Option<f64>) -> Option<f64> {
    let vals: Option<Vec<f64>> = rows.iter().map(&f).collect();
    vals.map(|v| round2(v.iter().sum()))
}

/// `combineMargins(perLeg, multiRaw, { asOf, basketError })`.
pub fn combine(
    per_leg: &[LegMargin],
    multi: Option<&Value>,
    as_of: i64,
    basket_error: Option<&str>,
) -> Value {
    let per_leg_total = sum_of(per_leg, |r| r.total);
    let available = per_leg.iter().find_map(|r| r.available);
    let mut out = Map::new();
    out.insert("source".into(), json!("dhan"));
    out.insert(
        "perLeg".into(),
        Value::Array(per_leg.iter().map(LegMargin::to_json).collect()),
    );
    out.insert("perLegTotal".into(), val(per_leg_total));
    out.insert("available".into(), val(available));
    out.insert("asOf".into(), json!(as_of));
    let m = multi.filter(|v| js::truthy(Some(v))).map(unwrap);
    let pick = |a: &str, b: &str| m.and_then(|m| num(js::nullish(m.get(a), m.get(b))));
    let multi_total = pick("total_margin", "totalMargin");
    if let (true, Some(_), Some(total)) = (per_leg.len() > 1, m, multi_total) {
        let reported = pick("hedge_benefit", "hedgeBenefit");
        // Live Dhan answers hedgeBenefit: 0 even when the basket is far below the legs' sum, so a
        // zero or missing figure falls back to the measured difference (matches Node).
        let amount = reported
            .filter(|r| *r > 0.0)
            .or_else(|| per_leg_total.map(|t| round2((t - total).max(0.0))));
        out.insert("basis".into(), json!("basket"));
        out.insert("label".into(), json!(BASKET_LABEL));
        out.insert("hedgeBenefit".into(), json!(true));
        out.insert("hedgeBenefitAmount".into(), val(amount));
        out.insert("span".into(), val(pick("span_margin", "spanMargin")));
        out.insert(
            "exposure".into(),
            val(pick("exposure_margin", "exposureMargin")
                .or_else(|| m.and_then(|m| num(m.get("exposure"))))),
        );
        out.insert("total".into(), js::num(total));
        return Value::Object(out);
    }
    let multi_legs = per_leg.len() > 1;
    out.insert(
        "basis".into(),
        json!(if multi_legs { "per-leg" } else { "single" }),
    );
    out.insert(
        "label".into(),
        json!(if multi_legs {
            PER_LEG_LABEL
        } else {
            SINGLE_LABEL
        }),
    );
    out.insert("hedgeBenefit".into(), json!(false));
    out.insert("hedgeBenefitAmount".into(), Value::Null);
    out.insert("span".into(), val(sum_of(per_leg, |r| r.span)));
    out.insert("exposure".into(), val(sum_of(per_leg, |r| r.exposure)));
    out.insert("total".into(), val(per_leg_total));
    if let Some(e) = basket_error.filter(|e| !e.is_empty()) {
        out.insert("basketError".into(), json!(e));
    }
    Value::Object(out)
}

type Computation = Shared<BoxFuture<'static, TResult<Value>>>;

/// `createMarginCalculator(deps)`: the endpoint's queue, cache and in-flight sharing.
pub struct MarginCalc {
    queue: RateQueue,
    /// key → (value, expires at), least recently used first.
    cache: Mutex<IndexMap<String, (Value, i64)>>,
    inflight: Mutex<HashMap<String, Computation>>,
    ttl_ms: i64,
}

impl Default for MarginCalc {
    fn default() -> Self {
        Self {
            queue: RateQueue::bounded(MARGIN_QUEUE_INTERVAL_MS, 120, Some(20_000), "Dhan margin"),
            cache: Mutex::new(IndexMap::new()),
            inflight: Mutex::new(HashMap::new()),
            ttl_ms: MARGIN_CACHE_TTL_MS,
        }
    }
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

fn with_cached(v: &Value, cached: bool) -> Value {
    let mut m = js::spread(v);
    m.insert("cached".into(), json!(cached));
    Value::Object(m)
}

/// A queue refusal (`queue full` / `queue wait exceeded`) is 429 `MARGIN_QUEUE_BUSY`.
fn queue_fail(e: ProxyError) -> Fail {
    match e {
        ProxyError::Upstream { status: 429, .. } => {
            trade_err(429, "MARGIN_QUEUE_BUSY", e.message().to_string())
        }
        other => Fail::Other(other.message().to_string()),
    }
}

fn fail_message(f: &Fail) -> String {
    match f {
        Fail::Trade(_, _, m) | Fail::Input(m) | Fail::Other(m) => m.clone(),
    }
}

impl MarginCalc {
    fn cache_get(&self, key: &str) -> Option<Value> {
        let mut c = lock(&self.cache);
        let (v, exp) = c.shift_remove(key)?;
        if exp <= now_ms() {
            return None;
        }
        c.insert(key.to_string(), (v.clone(), exp)); // refresh recency
        Some(v)
    }

    fn cache_set(&self, key: String, v: Value) {
        let mut c = lock(&self.cache);
        c.shift_remove(&key);
        c.insert(key, (v, now_ms() + self.ttl_ms));
        if c.len() > MARGIN_CACHE_MAX {
            let now = now_ms();
            c.retain(|_, (_, exp)| *exp > now);
        }
        while c.len() > MARGIN_CACHE_MAX {
            c.shift_remove_index(0);
        }
    }
}

/// `calculate(creds, body)`: validated legs in, `{ ...margins, cached }` out. The computation runs
/// on its own task (it finishes, fills the cache and leaves the in-flight map even when the caller
/// goes away), and identical requests in flight share it.
pub async fn calculate(st: &Arc<AppState>, creds: &Creds, body: &Value) -> TResult<Value> {
    let calc = &st.trading.margin;
    let legs = validate(body)?;
    let key = cache_key(&creds.client_id, &legs);
    if let Some(hit) = calc.cache_get(&key) {
        return Ok(with_cached(&hit, true));
    }
    let (fut, owner) = {
        let mut inflight = lock(&calc.inflight);
        match inflight.get(&key) {
            Some(f) => (f.clone(), false),
            None => {
                let (st2, creds2, key2) = (st.clone(), creds.clone(), key.clone());
                let task = tokio::spawn(async move {
                    let r = compute(st2.clone(), creds2, legs).await;
                    let calc = &st2.trading.margin;
                    if let Ok(v) = &r {
                        calc.cache_set(key2.clone(), v.clone());
                    }
                    lock(&calc.inflight).remove(&key2);
                    r
                });
                let f = async move {
                    task.await
                        .unwrap_or_else(|e| Err(Fail::Other(e.to_string())))
                }
                .boxed()
                .shared();
                inflight.insert(key, f.clone());
                (f, true)
            }
        }
    };
    fut.await.map(|v| with_cached(&v, !owner))
}

struct Loaded {
    index: Arc<super::instruments::Index>,
    contracts: Arc<super::instruments::ContractIndex>,
}

impl Master for Loaded {
    fn find(&self, c: &Contract, seg: &str) -> Option<&Instrument> {
        find_contract(
            &self.index,
            &self.contracts,
            &c.symbol,
            &c.expiry,
            c.strike,
            &c.option_type,
            seg,
        )
    }
    fn lookup(&self, seg: &str, id: &str) -> Option<&Instrument> {
        self.index.get(&format!("{seg}:{id}"))
    }
}

/// `compute(creds, legs)`: resolve, margin each leg, then the basket for two or more.
async fn compute(st: Arc<AppState>, creds: Creds, legs: Vec<Leg>) -> TResult<Value> {
    let t = &st.trading;
    let (index, contracts) = t.instruments.with_contracts().await.map_err(Fail::Other)?;
    let resolved = resolve(&legs, &Loaded { index, contracts })?;
    let bodies: Vec<Value> = resolved
        .iter()
        .map(|l| build_request(&creds.client_id, l))
        .collect();
    let dhan = Dhan {
        http: &t.http,
        base: &t.dhan_base,
        creds: &creds,
    };
    let calc = &t.margin;
    // Every leg is queued at once, in order (Node's Promise.all over queue.schedule).
    let answers = join_all(bodies.iter().map(|b| {
        calc.queue.schedule_with(
            async {
                Ok(dhan
                    .fetch("/margincalculator", Some(b), "POST")
                    .await
                    .map_err(|e| e.0))
            },
            Priority::Focus,
            None,
        )
    }))
    .await;
    let mut rows = Vec::with_capacity(answers.len());
    for (i, a) in answers.into_iter().enumerate() {
        match a {
            Err(q) => return Err(queue_fail(q)),
            Ok(Err(msg)) => return Err(Fail::Other(msg)),
            Ok(Ok(raw)) => rows.push(map_leg(&resolved[i], &raw)),
        }
    }
    let mut multi = None;
    let mut basket_error = None;
    if resolved.len() > 1 {
        // The live API wants the client id at the top level and the legs under `scripList`
        // (checked 18 Dec 2026; the published spec's `scripts` is rejected with DH-905).
        let body = json!({ "dhanClientId": creds.client_id, "includePosition": false, "includeOrders": false, "scripList": bodies });
        let r = calc
            .queue
            .schedule_with(
                async {
                    Ok(dhan
                        .fetch("/margincalculator/multi", Some(&body), "POST")
                        .await
                        .map_err(|e| e.0))
                },
                Priority::Focus,
                None,
            )
            .await;
        match r {
            Ok(Ok(v)) => multi = Some(v),
            Ok(Err(msg)) => basket_error = Some(str_slice(&msg, 200)),
            Err(q) => basket_error = Some(str_slice(&fail_message(&queue_fail(q)), 200)),
        }
    }
    Ok(combine(
        &rows,
        multi.as_ref(),
        now_ms(),
        basket_error.as_deref(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn code(r: TResult<Vec<Leg>>) -> String {
        match r {
            Ok(_) => "ok".into(),
            Err(Fail::Trade(s, c, m)) => format!("{s}:{c}:{m}"),
            Err(other) => format!("{other:?}"),
        }
    }
    fn v(body: Value) -> String {
        code(validate(&body))
    }
    const SELL: &str = r#"{"securityId":"35001","exchangeSegment":"NSE_FNO","transactionType":"SELL","lots":1,"price":120}"#;
    fn sell() -> Value {
        serde_json::from_str(SELL).unwrap()
    }
    fn with(extra: Value) -> Value {
        let mut m = js::spread(&sell());
        for (k, x) in extra.as_object().unwrap() {
            if x == &json!("<delete>") {
                m.shift_remove(k);
            } else {
                m.insert(k.clone(), x.clone());
            }
        }
        json!({ "legs": [Value::Object(m)] })
    }

    // Ports of server/lib/marginCalc.test.mjs ("validateMarginRequest").

    #[test]
    fn accepts_security_id_and_contract_legs() {
        let legs = validate(&json!({ "legs": [sell(), { "symbol": " nifty ", "expiry": "2026-12-24T00:00", "strike": 24200, "optionType": "CE", "transactionType": "BUY", "quantity": 75, "price": 60 }] })).unwrap();
        assert_eq!(legs[0].security_id.as_deref(), Some("35001"));
        assert_eq!(
            (
                legs[0].product_type.as_str(),
                legs[0].lots,
                legs[0].quantity
            ),
            ("MARGIN", Some(1.0), None)
        );
        assert_eq!(
            legs[1].contract,
            Some(Contract {
                symbol: "NIFTY".into(),
                expiry: "2026-12-24".into(),
                strike: 24200.0,
                option_type: "CE".into()
            })
        );
        assert_eq!(legs[1].exchange_segment, "NSE_FNO");
        let s = validate(&json!({ "productType": "INTRADAY", "legs": [{ "symbol": "SENSEX", "expiry": "2026-12-24", "optionType": "FUT", "transactionType": "SELL", "lots": 2, "price": 0, "securityId": "" }] })).unwrap();
        assert_eq!(
            (s[0].exchange_segment.as_str(), s[0].product_type.as_str()),
            ("BSE_FNO", "INTRADAY")
        );
        assert_eq!(s[0].contract.as_ref().unwrap().strike, 0.0);
        // A numeric securityId is accepted as String(n).
        let n = validate(&with(json!({ "securityId": 35001 }))).unwrap();
        assert_eq!(n[0].security_id.as_deref(), Some("35001"));
    }

    #[test]
    fn refuses_bad_input_with_node_messages() {
        let inv = "422:MARGIN_INPUT_INVALID:";
        assert_eq!(v(json!([])), format!("{inv}Send {{ legs: [...] }}"));
        assert_eq!(
            v(json!({ "legs": [] })),
            format!("{inv}legs must hold 1-20 legs")
        );
        assert_eq!(
            v(json!({ "legs": vec![sell(); 21] })),
            format!("{inv}legs must hold 1-20 legs")
        );
        assert_eq!(
            v(json!({ "legs": [sell()], "productType": { "a": 1 } })),
            format!("{inv}Invalid productType: [object Object]")
        );
        assert_eq!(
            v(json!({ "legs": [sell()], "productType": "x".repeat(30) })),
            format!("{inv}Invalid productType: {}", "x".repeat(20))
        );
        assert_eq!(
            v(json!({ "legs": [[1]] })),
            format!("{inv}Leg 1: not an object")
        );
        assert_eq!(
            v(with(json!({ "transactionType": "buy" }))),
            format!("{inv}Leg 1: transactionType must be BUY or SELL")
        );
        assert_eq!(
            v(with(json!({ "productType": "BO" }))),
            format!("{inv}Leg 1: invalid productType")
        );
        assert_eq!(v(with(json!({ "productType": null }))), "ok");
        assert_eq!(
            v(with(json!({ "quantity": 75 }))),
            format!("{inv}Leg 1: send exactly one of lots or quantity")
        );
        assert_eq!(
            v(with(json!({ "lots": null }))),
            format!("{inv}Leg 1: send exactly one of lots or quantity")
        );
        for lots in [json!(0), json!(1.5), json!("3"), json!(1001)] {
            assert_eq!(
                v(with(json!({ "lots": lots }))),
                format!("{inv}Leg 1: lots must be a whole number from 1 to 1000")
            );
        }
        assert_eq!(v(with(json!({ "lots": 1000.0 }))), "ok");
        assert_eq!(
            v(with(json!({ "lots": "<delete>", "quantity": -75 }))),
            format!("{inv}Leg 1: quantity must be a positive whole number")
        );
        for price in [json!(-1), json!("120"), json!(null)] {
            assert_eq!(
                v(with(json!({ "price": price }))),
                format!("{inv}Leg 1: price must be a number ≥ 0")
            );
        }
        for t in [json!(null), json!(0), json!("5")] {
            assert_eq!(
                v(with(json!({ "triggerPrice": t }))),
                format!("{inv}Leg 1: triggerPrice must be a positive number")
            );
        }
        assert_eq!(
            v(with(json!({ "securityId": "35a01" }))),
            format!("{inv}Leg 1: securityId must be numeric")
        );
        assert_eq!(
            v(with(json!({ "securityId": true }))),
            format!("{inv}Leg 1: securityId must be numeric")
        );
        assert_eq!(
            v(with(json!({ "exchangeSegment": "IDX_I" }))),
            format!("{inv}Leg 1: unsupported exchangeSegment IDX_I")
        );
        let c = |extra: Value| {
            let mut m = json!({ "symbol": "NIFTY", "expiry": "2026-12-24", "strike": 24000, "optionType": "CE", "transactionType": "BUY", "lots": 1, "price": 1 });
            for (k, x) in extra.as_object().unwrap() {
                m[k] = x.clone();
            }
            v(json!({ "legs": [m] }))
        };
        assert_eq!(c(json!({})), "ok");
        assert_eq!(
            c(json!({ "symbol": "NIFTY 50" })),
            format!("{inv}Leg 1: send a securityId or a symbol")
        );
        assert_eq!(
            c(json!({ "expiry": "24-12-2026" })),
            format!("{inv}Leg 1: expiry must be yyyy-mm-dd")
        );
        assert_eq!(
            c(json!({ "optionType": "CALL" })),
            format!("{inv}Leg 1: optionType must be CE, PE or FUT")
        );
        assert_eq!(
            c(json!({ "strike": 0 })),
            format!("{inv}Leg 1: strike must be a positive number")
        );
        assert_eq!(
            c(json!({ "exchangeSegment": "NSE_CUR" })),
            format!("{inv}Leg 1: unsupported exchangeSegment NSE_CUR")
        );
        // The second leg is named.
        assert_eq!(
            v(json!({ "legs": [sell(), { "transactionType": "SELL" }] })),
            format!("{inv}Leg 2: send exactly one of lots or quantity")
        );
    }

    #[test]
    fn cache_key_covers_every_leg_field_and_not_the_token() {
        let a = validate(&with(json!({}))).unwrap();
        let b = validate(&with(json!({ "price": 121 }))).unwrap();
        assert_eq!(cache_key("A", &a), cache_key("A", &a));
        assert_ne!(cache_key("A", &a), cache_key("B", &a));
        assert_ne!(cache_key("A", &a), cache_key("A", &b));
        assert_eq!(cache_key("A", &a).len(), 64);
        // The same digest as Node's marginCacheKey (node -e, server/lib/marginCalc.mjs).
        let legs = validate(&json!({ "legs": [sell(), { "symbol": "nifty", "expiry": "2026-12-24", "strike": 24200.5, "optionType": "CE", "transactionType": "BUY", "quantity": 75, "price": 60.25, "triggerPrice": 61 }] })).unwrap();
        assert_eq!(
            cache_key("FAKE01", &legs),
            "c47b10ee0b9cd91d8b993c8dd35be6586229fd38ef3ffaab239bd7663d7c1370"
        );
    }

    fn row(total: Option<f64>, span: Option<f64>, available: Option<f64>) -> LegMargin {
        LegMargin {
            leg: Resolved {
                security_id: "35001".into(),
                exchange_segment: "NSE_FNO".into(),
                transaction_type: "SELL".into(),
                product_type: "MARGIN".into(),
                quantity: 75.0,
                lot_size: 75.0,
                price: 120.0,
                trigger_price: None,
                trading_symbol: "NIFTY-Dec2026-24000-CE".into(),
            },
            span,
            exposure: span.map(|s| s / 4.0),
            variable: Some(0.0),
            total,
            available,
        }
    }

    #[test]
    fn combines_per_leg_basket_and_single() {
        let rows = [
            row(Some(100_000.0), Some(80_000.0), None),
            row(Some(5_000.105), Some(0.0), Some(250_000.5)),
        ];
        let per = combine(&rows, None, 1, Some("Dhan API error [500]: x"));
        assert_eq!(
            js::to_json(&per),
            r#"{"source":"dhan","perLeg":[{"securityId":"35001","exchangeSegment":"NSE_FNO","tradingSymbol":"NIFTY-Dec2026-24000-CE","transactionType":"SELL","quantity":75,"lotSize":75,"span":80000,"exposure":20000,"variable":0,"total":100000,"available":null},{"securityId":"35001","exchangeSegment":"NSE_FNO","tradingSymbol":"NIFTY-Dec2026-24000-CE","transactionType":"SELL","quantity":75,"lotSize":75,"span":0,"exposure":0,"variable":0,"total":5000.105,"available":250000.5}],"perLegTotal":105000.11,"available":250000.5,"asOf":1,"basis":"per-leg","label":"per leg, no hedge benefit","hedgeBenefit":false,"hedgeBenefitAmount":null,"span":80000,"exposure":20000,"total":105000.11,"basketError":"Dhan API error [500]: x"}"#
        );
        let basket = combine(
            &rows,
            Some(
                &json!({ "data": { "total_margin": "42,000.00", "span_margin": "30000.00", "exposure_margin": "12000.00" } }),
            ),
            1,
            None,
        );
        assert_eq!(basket["basis"], "basket");
        assert_eq!(basket["label"], BASKET_LABEL);
        assert_eq!(js::to_json(&basket["hedgeBenefitAmount"]), "63000.11");
        assert_eq!(js::to_json(&basket["total"]), "42000");
        assert_eq!(js::to_json(&basket["span"]), "30000");
        let reported = combine(
            &rows,
            Some(&json!({ "totalMargin": 1, "hedgeBenefit": "9" })),
            1,
            None,
        );
        assert_eq!(js::to_json(&reported["hedgeBenefitAmount"]), "9");
        assert_eq!(reported["span"], Value::Null);
        // A basket answer without a total is ignored.
        assert_eq!(
            combine(&rows, Some(&json!({})), 1, None)["basis"],
            "per-leg"
        );
        // One leg: "single", and a missing figure stays null.
        let one = combine(
            &[row(None, Some(1.0), None)],
            Some(&json!({ "total_margin": 5 })),
            1,
            None,
        );
        assert_eq!(
            (one["basis"].as_str(), one["label"].as_str(), &one["total"]),
            (Some("single"), Some(SINGLE_LABEL), &Value::Null)
        );
    }

    #[test]
    fn maps_dhan_answers_keeping_missing_figures_null() {
        let r = row(None, None, None).leg;
        let m = map_leg(
            &r,
            &json!({ "data": { "totalMargin": "1,234.5", "spanMargin": null, "availableBalance": [7] } }),
        );
        assert_eq!(
            (m.total, m.span, m.exposure, m.available),
            (Some(1234.5), Some(0.0), None, Some(7.0))
        );
        assert_eq!(map_leg(&r, &Value::Null).total, None);
        assert_eq!(
            js::to_json(&build_request(
                "FAKE01",
                &Resolved {
                    trigger_price: Some(99.5),
                    ..r
                }
            )),
            r#"{"dhanClientId":"FAKE01","exchangeSegment":"NSE_FNO","transactionType":"SELL","quantity":75,"productType":"MARGIN","securityId":"35001","price":120,"triggerPrice":99.5}"#
        );
    }

    struct Fake(super::super::instruments::Index);
    impl Master for Fake {
        fn find(&self, c: &Contract, seg: &str) -> Option<&Instrument> {
            let ci = super::super::instruments::contract_index(&self.0);
            let k = find_contract(
                &self.0,
                &ci,
                &c.symbol,
                &c.expiry,
                c.strike,
                &c.option_type,
                seg,
            )?
            .security_id
            .clone();
            self.0.get(&format!("{seg}:{k}"))
        }
        fn lookup(&self, seg: &str, id: &str) -> Option<&Instrument> {
            self.0.get(&format!("{seg}:{id}"))
        }
    }

    #[test]
    fn resolves_lot_sizes_and_refuses_what_the_master_does_not_back() {
        let text = std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/tests/fixtures/dhan_scrip_master.csv"
        ))
        .unwrap();
        let m = Fake(super::super::instruments::parse_index(&text).unwrap());
        let legs = validate(&json!({ "legs": [
            { "symbol": "NIFTY", "expiry": "2025-10-28", "strike": 25000, "optionType": "CE", "transactionType": "SELL", "lots": 2, "price": 120 },
            { "securityId": "8001", "exchangeSegment": "BSE_FNO", "transactionType": "BUY", "quantity": 40, "price": 60 },
        ] }))
        .unwrap();
        let r = resolve(&legs, &m).unwrap();
        assert_eq!(
            (
                r[0].security_id.as_str(),
                r[0].quantity,
                r[0].lot_size,
                r[0].trading_symbol.as_str()
            ),
            ("35001", 150.0, 75.0, "NIFTY-Oct2025-25000-CE")
        );
        assert_eq!((r[1].quantity, r[1].lot_size), (40.0, 20.0));
        let err = |body: Value| match resolve(&validate(&body).unwrap(), &m) {
            Err(Fail::Trade(s, c, msg)) => format!("{s}:{c}:{msg}"),
            other => format!("{other:?}"),
        };
        assert_eq!(
            err(json!({ "legs": [{ "symbol": "NIFTY", "expiry": "2025-10-28", "strike": 25100.5, "optionType": "PE", "transactionType": "SELL", "lots": 1, "price": 1 }] })),
            "422:CONTRACT_NOT_FOUND:Leg 1: NIFTY 2025-10-28 25100.5 PE is not in the exchange instrument master"
        );
        assert_eq!(
            err(json!({ "legs": [{ "symbol": "CRUDE", "expiry": "2025-10-28", "optionType": "FUT", "exchangeSegment": "MCX_COMM", "transactionType": "SELL", "lots": 1, "price": 1 }] })),
            "422:CONTRACT_NOT_FOUND:Leg 1: CRUDE 2025-10-28 FUT is not in the exchange instrument master"
        );
        assert_eq!(
            err(
                json!({ "legs": [{ "securityId": "35001", "transactionType": "SELL", "quantity": 70, "price": 1 }] })
            ),
            "422:QTY_NOT_LOT_MULTIPLE:Leg 1: quantity 70 is not a multiple of the lot size 75"
        );
        assert_eq!(
            err(json!({ "legs": [{ "securityId": "99999", "transactionType": "SELL", "lots": 1, "price": 1 }] })),
            "422:LOT_SIZE_UNRESOLVED:Leg 1: Unknown instrument NSE_FNO:99999 — refusing to guess lot size. Refresh the instrument master and try again."
        );
    }
}
