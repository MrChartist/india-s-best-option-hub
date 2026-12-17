//! Basket resolution (ports `resolveBasket` of `server/lib/basketEngine.mjs`, and
//! `dhanOcToChainRows` / `inferStepSizeFromRows` of proxy-server.mjs). Leg specs ("ATM+2",
//! "nearest weekly", a delta target) are resolved against the live chain at deploy time; a leg
//! that cannot be resolved to a broker security id is blocked for live deploy. Nothing here
//! places an order.

use indexmap::IndexMap;
use serde_json::{json, Map, Value};

use crate::js::{self, get, truthy};

/// One chain row: `{ strikePrice, ce: { securityId, exchangeSegment, delta }, pe: … }`.
#[derive(Debug, Clone)]
pub struct Row {
    pub strike_price: f64,
    pub ce: Side,
    pub pe: Side,
}

#[derive(Debug, Clone, Default)]
pub struct Side {
    pub security_id: Option<String>,
    pub exchange_segment: Option<&'static str>,
    pub delta: Option<Value>,
}

/// `dhanOcToChainRows(oc)`.
pub fn oc_to_rows(oc: Option<&Value>) -> Vec<Row> {
    let Some(Value::Object(m)) = oc else {
        return Vec::new();
    };
    let to_leg = |l: Option<&Value>| -> Side {
        if !truthy(l) {
            return Side::default();
        }
        let sid = match get(l, "security_id") {
            None | Some(Value::Null) => None,
            v => Some(js::to_string(v)),
        };
        let delta = js::nullish(get(get(l, "greeks"), "delta"), get(l, "delta")).cloned();
        Side {
            exchange_segment: sid.as_ref().filter(|s| !s.is_empty()).map(|_| "NSE_FNO"),
            security_id: sid,
            delta,
        }
    };
    js::entries(m)
        .into_iter()
        .map(|(k, v)| Row {
            strike_price: js::parse_float(k),
            ce: to_leg(get(Some(v), "ce")),
            pe: to_leg(get(Some(v), "pe")),
        })
        .collect()
}

/// `inferStepSizeFromRows(rows)`: the smallest gap between listed strikes.
pub fn infer_step_size(rows: Option<&Vec<Row>>) -> Option<f64> {
    let rows = rows?;
    if rows.len() < 2 {
        return None;
    }
    let mut strikes: Vec<f64> = rows
        .iter()
        .map(|r| r.strike_price)
        .filter(|k| k.is_finite())
        .collect();
    strikes.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    strikes.dedup();
    let step = strikes
        .windows(2)
        .map(|w| w[1] - w[0])
        .fold(f64::INFINITY, f64::min);
    (step.is_finite() && step > 0.0).then_some(step)
}

pub struct Chain {
    pub expiries: Vec<String>,
    pub by_expiry: IndexMap<String, Vec<Row>>,
}

fn is_monthly(expiry: &str, all: &[String]) -> bool {
    let prefix: String = expiry.chars().take(7).collect();
    all.iter()
        .rfind(|e| e.starts_with(&prefix))
        .map(String::as_str)
        == Some(expiry)
}

fn resolve_expiry(spec: Option<&Value>, expiries: &[String]) -> Result<Value, String> {
    if !truthy(spec) {
        return Err("Leg has no expirySpec.".into());
    }
    let kind = get(spec, "kind");
    if kind.and_then(Value::as_str) == Some("absolute") {
        let date = get(spec, "date");
        if !truthy(date) {
            return Err("Absolute expirySpec is missing a date.".into());
        }
        return Ok(date.cloned().unwrap_or(Value::Null));
    }
    if kind.and_then(Value::as_str) != Some("nearest") {
        return Err(format!("Unknown expirySpec.kind: {}", js::to_string(kind)));
    }
    if expiries.is_empty() {
        return Err("No unexpired expiries available in the chain.".into());
    }
    let weeks = get(spec, "weeksOut");
    if weeks.and_then(Value::as_str) == Some("monthly") {
        return expiries
            .iter()
            .find(|e| is_monthly(e, expiries))
            .map(|e| json!(e))
            .ok_or_else(|| "No monthly expiry found in the chain.".into());
    }
    let idx = match weeks.and_then(Value::as_f64) {
        Some(f) if f == 0.0 || f == 1.0 || f == 2.0 => f as usize,
        _ => return Err(format!("Invalid weeksOut: {}", js::to_string(weeks))),
    };
    if idx >= expiries.len() {
        return Err(format!(
            "Chain has only {} expiries — weeksOut:{idx} is unavailable.",
            expiries.len()
        ));
    }
    Ok(json!(expiries[idx]))
}

fn finite(v: Option<&Value>) -> Option<f64> {
    v.and_then(Value::as_f64).filter(|f| f.is_finite())
}

/// `resolveStrike(strikeSpec, rows, spot, stepSize, optionType)`.
fn resolve_strike(
    spec: Option<&Value>,
    rows: &[Row],
    spot: Option<f64>,
    step: f64,
    option_type: Option<&Value>,
) -> Result<f64, String> {
    if !truthy(spec) {
        return Err("Leg has no strikeSpec.".into());
    }
    let kind = get(spec, "kind");
    match kind.and_then(Value::as_str) {
        Some("absolute") => finite(get(spec, "strike"))
            .ok_or_else(|| "Absolute strikeSpec is missing a numeric strike.".into()),
        Some("relative") => {
            let Some(offset) = finite(get(spec, "offset")) else {
                return Err("Relative strikeSpec is missing a numeric offset.".into());
            };
            let atm = match spot {
                Some(s) if s.is_finite() && step.is_finite() && step > 0.0 => {
                    js::round(s / step) * step
                }
                _ => {
                    return Err(format!(
                        "Cannot compute ATM from spot={}, stepSize={}.",
                        spot.map_or("null".to_string(), js::number_to_string),
                        js::number_to_string(step)
                    ))
                }
            };
            Ok(atm + offset * step)
        }
        Some("delta") => {
            let Some(target) = finite(get(spec, "target")) else {
                return Err("Delta strikeSpec is missing a numeric target.".into());
            };
            if rows.is_empty() {
                return Err("No chain rows available to match a delta target.".into());
            }
            let pe = option_type.and_then(Value::as_str) == Some("PE");
            let spot_n = spot.unwrap_or(0.0); // `row.strikePrice - null` treats null as 0
            let mut best: Option<&Row> = None;
            let mut best_diff = f64::INFINITY;
            for row in rows {
                let leg = if pe { &row.pe } else { &row.ce };
                let Some(d) = finite(leg.delta.as_ref()) else {
                    continue;
                };
                let diff = (d.abs() - target).abs();
                let better = diff < best_diff - 1e-9;
                let tie = !better
                    && (diff - best_diff).abs() <= 1e-9
                    && best.is_none_or(|b| {
                        (row.strike_price - spot_n).abs() < (b.strike_price - spot_n).abs()
                    });
                if better || tie {
                    best = Some(row);
                    best_diff = diff;
                }
            }
            best.map(|b| b.strike_price).ok_or_else(|| {
                format!(
                    "No strike in the chain has a usable {} delta near target {}.",
                    if pe { "PE" } else { "CE" },
                    js::number_to_string(target)
                )
            })
        }
        _ => Err(format!("Unknown strikeSpec.kind: {}", js::to_string(kind))),
    }
}

/// `resolveLeg(leg, chain, spot, stepSize)`. `Err` = Node's TypeError on a `null` leg.
fn resolve_leg(leg: &Value, chain: &Chain, spot: Option<f64>, step: f64) -> Result<Value, String> {
    if leg.is_null() {
        return Err("Cannot read properties of null (reading 'legId')".into());
    }
    let l = Some(leg);
    let mut base = Map::new();
    for k in ["legId", "action", "optionType", "lots"] {
        js::set_opt(&mut base, k, get(l, k).cloned());
    }
    let blocked = |expiry: Value, strike: Value, reason: String, seg: Value| {
        let mut m = base.clone();
        m.insert("expiry".into(), expiry);
        m.insert("strike".into(), strike);
        m.insert("securityId".into(), Value::Null);
        m.insert("exchangeSegment".into(), seg);
        m.insert("blocked".into(), json!(true));
        m.insert("blockedReason".into(), json!(reason));
        Value::Object(m)
    };
    let expiry = match resolve_expiry(get(l, "expirySpec"), &chain.expiries) {
        Ok(e) => e,
        Err(r) => return Ok(blocked(Value::Null, Value::Null, r, Value::Null)),
    };
    let exp_key = js::to_string(Some(&expiry));
    let empty = Vec::new();
    let rows = chain.by_expiry.get(&exp_key).unwrap_or(&empty);
    let strike = match resolve_strike(get(l, "strikeSpec"), rows, spot, step, get(l, "optionType"))
    {
        Ok(s) => s,
        Err(r) => return Ok(blocked(expiry, Value::Null, r, Value::Null)),
    };
    let Some(row) = rows.iter().find(|r| r.strike_price == strike) else {
        return Ok(blocked(
            expiry,
            js::num(strike),
            format!(
                "Strike {} not found in the {exp_key} chain — paper-only, cannot deploy live.",
                js::number_to_string(strike)
            ),
            Value::Null,
        ));
    };
    let side = if get(l, "optionType").and_then(Value::as_str) == Some("PE") {
        &row.pe
    } else {
        &row.ce
    };
    let seg = side.exchange_segment.map_or(Value::Null, |s| json!(s));
    let Some(sid) = side.security_id.clone().filter(|s| !s.is_empty()) else {
        return Ok(blocked(
            expiry,
            js::num(strike),
            format!(
                "No broker security ID for {exp_key} {} {} — this leg is paper-only and blocks live deploy.",
                js::number_to_string(strike),
                js::to_string(get(l, "optionType"))
            ),
            seg,
        ));
    };
    let mut m = base.clone();
    m.insert("expiry".into(), expiry);
    m.insert("strike".into(), js::num(strike));
    m.insert("securityId".into(), json!(sid));
    m.insert("exchangeSegment".into(), seg);
    m.insert("blocked".into(), json!(false));
    m.insert("blockedReason".into(), Value::Null);
    Ok(Value::Object(m))
}

/// `resolveBasket(basket, chain, spot, stepSize)` → `{ legs, blockedForLive, blockedLegIds }`.
pub fn resolve_basket(
    basket: &Value,
    chain: &Chain,
    spot: Option<f64>,
    step: f64,
) -> Result<Map<String, Value>, String> {
    let legs = match get(Some(basket), "legs") {
        Some(Value::Array(a)) => a.as_slice(),
        _ => &[],
    };
    let resolved = legs
        .iter()
        .map(|l| resolve_leg(l, chain, spot, step))
        .collect::<Result<Vec<_>, _>>()?;
    let blocked: Vec<Value> = resolved
        .iter()
        .filter(|l| l["blocked"] == true)
        .map(|l| get(Some(l), "legId").cloned().unwrap_or(Value::Null))
        .collect();
    let mut m = Map::new();
    m.insert("legs".into(), Value::Array(resolved));
    m.insert("blockedForLive".into(), json!(!blocked.is_empty()));
    m.insert("blockedLegIds".into(), Value::Array(blocked));
    Ok(m)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chain() -> Chain {
        let oc = json!({
            "24950.000000": { "ce": { "security_id": 1, "greeks": { "delta": 0.62 } }, "pe": { "security_id": 2, "greeks": { "delta": -0.38 } } },
            "25000.000000": { "ce": { "security_id": 3, "greeks": { "delta": 0.5 } }, "pe": { "security_id": 4, "greeks": { "delta": -0.5 } } },
            "25050.000000": { "ce": { "security_id": 5, "greeks": { "delta": 0.38 } }, "pe": { "delta": -0.62 } },
            "25150.000000": { "ce": { "security_id": 6, "greeks": { "delta": 0.2 } } },
        });
        let rows = oc_to_rows(Some(&oc));
        let mut by = IndexMap::new();
        by.insert("2025-10-28".to_string(), rows);
        by.insert("2025-11-04".to_string(), Vec::new());
        Chain {
            expiries: vec![
                "2025-10-28".into(),
                "2025-11-04".into(),
                "2025-11-25".into(),
            ],
            by_expiry: by,
        }
    }

    #[test]
    fn rows_and_step() {
        let c = chain();
        let rows = &c.by_expiry["2025-10-28"];
        assert_eq!(rows.len(), 4);
        assert_eq!(rows[0].ce.security_id.as_deref(), Some("1"));
        assert_eq!(rows[2].pe.security_id, None);
        assert_eq!(rows[3].pe.exchange_segment, None);
        assert_eq!(infer_step_size(Some(rows)), Some(50.0));
        assert_eq!(infer_step_size(None), None);
        assert_eq!(infer_step_size(Some(&Vec::new())), None);
    }

    #[test]
    fn resolves_and_blocks_legs_like_node() {
        let basket = json!({ "legs": [
            { "legId": "a", "action": "SELL", "optionType": "CE", "lots": 1, "strikeSpec": { "kind": "relative", "offset": 1 }, "expirySpec": { "kind": "nearest", "weeksOut": 0 } },
            { "legId": "b", "action": "BUY", "optionType": "PE", "lots": 1, "strikeSpec": { "kind": "delta", "target": 0.4 }, "expirySpec": { "kind": "absolute", "date": "2025-10-28" } },
            { "legId": "c", "action": "BUY", "optionType": "PE", "lots": 1, "strikeSpec": { "kind": "absolute", "strike": 25050 }, "expirySpec": { "kind": "nearest", "weeksOut": 0 } },
            { "legId": "d", "optionType": "CE", "strikeSpec": { "kind": "absolute", "strike": 25000 }, "expirySpec": { "kind": "nearest", "weeksOut": "1" } },
            { "legId": "e", "optionType": "CE", "strikeSpec": { "kind": "absolute", "strike": 25000 }, "expirySpec": { "kind": "nearest", "weeksOut": 1 } },
            { "legId": "f", "optionType": "CE", "strikeSpec": { "kind": "absolute", "strike": 25000 }, "expirySpec": { "kind": "nearest", "weeksOut": "monthly" } },
        ] });
        let out = resolve_basket(&basket, &chain(), Some(25_012.0), 50.0).unwrap();
        let legs = out["legs"].as_array().unwrap();
        assert_eq!(
            js::to_json(&legs[0]),
            r#"{"legId":"a","action":"SELL","optionType":"CE","lots":1,"expiry":"2025-10-28","strike":25050,"securityId":"5","exchangeSegment":"NSE_FNO","blocked":false,"blockedReason":null}"#
        );
        assert_eq!(legs[1]["strike"], 24950.0);
        assert_eq!(legs[1]["securityId"], "2");
        assert_eq!(
            js::to_json(&legs[2]),
            r#"{"legId":"c","action":"BUY","optionType":"PE","lots":1,"expiry":"2025-10-28","strike":25050,"securityId":null,"exchangeSegment":null,"blocked":true,"blockedReason":"No broker security ID for 2025-10-28 25050 PE — this leg is paper-only and blocks live deploy."}"#
        );
        assert_eq!(legs[3]["blockedReason"], "Invalid weeksOut: 1");
        assert_eq!(
            legs[4]["blockedReason"],
            "Strike 25000 not found in the 2025-11-04 chain — paper-only, cannot deploy live."
        );
        assert_eq!(legs[5]["expiry"], "2025-10-28");
        assert_eq!(out["blockedForLive"], true);
        assert_eq!(out["blockedLegIds"], json!(["c", "d", "e"]));
        let keys: Vec<&String> = out.keys().collect();
        assert_eq!(keys, ["legs", "blockedForLive", "blockedLegIds"]);
    }

    #[test]
    fn reasons() {
        let c = chain();
        let one = |leg: Value, spot: Option<f64>| {
            resolve_basket(&json!({ "legs": [leg] }), &c, spot, 50.0).unwrap()["legs"][0]
                ["blockedReason"]
                .clone()
        };
        assert_eq!(one(json!({}), None), "Leg has no expirySpec.");
        assert_eq!(
            one(json!({ "expirySpec": { "kind": "absolute" } }), None),
            "Absolute expirySpec is missing a date."
        );
        assert_eq!(
            one(json!({ "expirySpec": { "kind": "x" } }), None),
            "Unknown expirySpec.kind: x"
        );
        assert_eq!(
            one(
                json!({ "expirySpec": { "kind": "nearest", "weeksOut": 2 } }),
                None
            ),
            "Leg has no strikeSpec."
        );
        assert_eq!(
            one(
                json!({ "expirySpec": { "kind": "nearest", "weeksOut": 0 }, "strikeSpec": { "kind": "relative", "offset": 0 } }),
                None
            ),
            "Cannot compute ATM from spot=null, stepSize=50."
        );
        assert_eq!(
            one(
                json!({ "expirySpec": { "kind": "nearest", "weeksOut": 1 }, "strikeSpec": { "kind": "delta", "target": 0.3 } }),
                None
            ),
            "No chain rows available to match a delta target."
        );
        assert_eq!(
            one(
                json!({ "expirySpec": { "kind": "nearest", "weeksOut": 0 }, "strikeSpec": { "kind": "nope" } }),
                None
            ),
            "Unknown strikeSpec.kind: nope"
        );
        let empty = Chain {
            expiries: vec![],
            by_expiry: IndexMap::new(),
        };
        let r = resolve_basket(
            &json!({ "legs": [{ "expirySpec": { "kind": "nearest", "weeksOut": 0 } }] }),
            &empty,
            None,
            50.0,
        )
        .unwrap();
        assert_eq!(
            r["legs"][0]["blockedReason"],
            "No unexpired expiries available in the chain."
        );
        assert_eq!(
            resolve_basket(&json!({ "legs": [null] }), &empty, None, 50.0).unwrap_err(),
            "Cannot read properties of null (reading 'legId')"
        );
    }
}
