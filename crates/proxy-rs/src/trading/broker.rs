//! Dhan v2 order and portfolio calls (ports `server/lib/dhanOrders.mjs`,
//! `server/lib/dhanPortfolio.mjs` and `dhanFetch` / `brokerFetch` of `server/brokers/`).
//!
//! Unlike the market-data calls in `dhan.rs`, these do not go through the Dhan rate queues and
//! are never cached: one direct request each, no redirects, 10 s for a read and 15 s for a write.
//! Failures carry Node's exact wording (`Dhan API error [<status>]: <body>`), which the panic
//! layer classifies.

use std::time::Duration;

use serde_json::{Map, Value};

use crate::dhan::Creds;
use crate::js::{self, get, truthy};

/// A failed broker call: the message Node's thrown `Error` would carry.
#[derive(Debug, Clone, PartialEq)]
pub struct BrokerErr(pub String);

impl std::fmt::Display for BrokerErr {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

pub type BResult<T> = Result<T, BrokerErr>;

fn err<T>(m: impl Into<String>) -> BResult<T> {
    Err(BrokerErr(m.into()))
}

/// `String(s).slice(0, n)` in UTF-16 units (no ellipsis).
fn slice_utf16(s: &str, n: usize) -> String {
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

/// `new DhanApiError(status, body).message`.
fn dhan_api_error(status: u16, body: &str) -> BrokerErr {
    BrokerErr(format!(
        "Dhan API error [{status}]: {}",
        slice_utf16(body, 400)
    ))
}

/// The broker HTTP client: no redirects (`redirect: "error"`), per-request time limits.
pub fn client(dhan_base: &str) -> reqwest::Client {
    let mut b = crate::tls::client_builder()
        .http1_only()
        .redirect(reqwest::redirect::Policy::none());
    if dhan_base.starts_with("http://127.0.0.1") || dhan_base.starts_with("http://localhost") {
        b = b.no_proxy();
    }
    b.build().unwrap_or_default()
}

pub struct Dhan<'a> {
    pub http: &'a reqwest::Client,
    pub base: &'a str,
    pub creds: &'a Creds,
}

impl Dhan<'_> {
    /// `dhanFetch(path, body, method, clientId, accessToken)`.
    pub async fn fetch(&self, path: &str, body: Option<&Value>, method: &str) -> BResult<Value> {
        let m: reqwest::Method = method.parse().unwrap_or(reqwest::Method::GET);
        let write = !(method == "GET" || method == "HEAD");
        let limit = if write { 15_000 } else { 10_000 };
        let mut r = self
            .http
            .request(m, format!("{}{path}", self.base))
            .timeout(Duration::from_millis(limit))
            .header("Content-Type", "application/json")
            .header("Accept", "application/json")
            .header("access-token", &self.creds.access_token)
            .header("client-id", &self.creds.client_id);
        if let Some(b) = body.filter(|_| method == "POST" || method == "PUT") {
            r = r.body(js::to_json(b));
        }
        let res = match r.send().await {
            Ok(res) => res,
            Err(e) if e.is_timeout() => {
                return err(format!(
                    "The broker did not respond within {} s. Please try again.",
                    limit / 1000
                ))
            }
            Err(_) => return err("fetch failed"),
        };
        let status = res.status().as_u16();
        if matches!(status, 301 | 302 | 303 | 307 | 308) {
            return err(
                "The broker tried to redirect the request to another address, so it was stopped.",
            );
        }
        let text = match res.bytes().await {
            Ok(b) => js::decode_text(&b),
            Err(e) if e.is_timeout() => {
                return err(format!(
                    "The broker did not respond within {} s. Please try again.",
                    limit / 1000
                ))
            }
            Err(_) if !(200..300).contains(&status) => String::new(),
            Err(_) => return err("fetch failed"),
        };
        if !(200..300).contains(&status) {
            return Err(dhan_api_error(status, &text));
        }
        let json: Value = if js::trim(&text).is_empty() {
            return err("Unexpected end of JSON input");
        } else {
            serde_json::from_str(&text)
                .map_err(|e| BrokerErr(format!("Unexpected token in JSON: {e}")))?
        };
        if matches!(
            get(Some(&json), "status").and_then(Value::as_str),
            Some("failed" | "failure")
        ) {
            return Err(dhan_api_error(status, &js::to_json(&json)));
        }
        Ok(json)
    }

    /// `placeOrder(creds, order, resolvedLotSize)`: POST /orders.
    pub async fn place_order(&self, order: &Value, lot_size: f64) -> BResult<Value> {
        let body = build_order_body(&self.creds.client_id, order, lot_size)?;
        self.fetch("/orders", Some(&body), "POST").await
    }

    pub async fn get_orders(&self) -> BResult<Value> {
        self.fetch("/orders", None, "GET").await
    }

    pub async fn get_order_status(&self, order_id: &str) -> BResult<Value> {
        self.fetch(
            &format!("/orders/{}", js::encode_uri_component(order_id)),
            None,
            "GET",
        )
        .await
    }

    /// `cancelOrder(creds, orderId)`: DELETE /orders/{id}. `orderId` is any JSON value (the
    /// panic sweep passes Dhan's own field through).
    pub async fn cancel_order(&self, order_id: Option<&Value>) -> BResult<Value> {
        if !truthy(order_id) {
            return err("Missing orderId");
        }
        let id = js::to_string(order_id);
        self.fetch(
            &format!("/orders/{}", js::encode_uri_component(&id)),
            None,
            "DELETE",
        )
        .await
    }

    pub async fn get_positions(&self) -> BResult<Value> {
        self.fetch("/positions", None, "GET").await
    }

    pub async fn get_holdings(&self) -> BResult<Value> {
        self.fetch("/holdings", None, "GET").await
    }

    pub async fn get_funds(&self) -> BResult<Value> {
        self.fetch("/fundlimit", None, "GET").await
    }

    pub async fn get_trades(&self, order_id: Option<&str>) -> BResult<Value> {
        let path = match order_id {
            Some(id) if !id.is_empty() => format!("/trades/{}", js::encode_uri_component(id)),
            _ => "/trades".into(),
        };
        self.fetch(&path, None, "GET").await
    }

    /// `modifyOrder(creds, orderId, changes)`: PUT /orders/{id}.
    pub async fn modify_order(&self, order_id: &str, changes: &Value) -> BResult<Value> {
        let body = build_modify_order_body(&self.creds.client_id, order_id, changes)?;
        self.fetch(
            &format!("/orders/{}", js::encode_uri_component(order_id)),
            Some(&body),
            "PUT",
        )
        .await
    }
}

fn finite_number(v: Option<&Value>) -> Option<f64> {
    v.and_then(Value::as_f64).filter(|f| f.is_finite())
}

/// `Number.isInteger(v)` for a JSON value (numbers only).
fn is_integer(v: Option<&Value>) -> bool {
    finite_number(v).is_some_and(|f| f.fract() == 0.0)
}

/// `buildOrderBody(clientId, order, resolvedLotSize)`: the POST /orders payload, validated.
pub fn build_order_body(client_id: &str, order: &Value, lot_size: f64) -> BResult<Value> {
    let o = Some(order);
    let field = |k: &str| get(o, k);
    // Destructuring defaults apply to `undefined` only.
    let default = |k: &str, d: &str| match field(k) {
        None => Value::String(d.into()),
        Some(v) => v.clone(),
    };
    let side = field("transactionType");
    let product = default("productType", "INTRADAY");
    let order_type = field("orderType");
    let validity = default("validity", "DAY");
    let s = |v: Option<&Value>| v.and_then(Value::as_str).map(str::to_string);
    if !matches!(s(side).as_deref(), Some("BUY" | "SELL")) {
        return err(format!("Invalid transactionType: {}", js::to_string(side)));
    }
    if !matches!(
        s(Some(&product)).as_deref(),
        Some("CNC" | "INTRADAY" | "MARGIN" | "MTF" | "CO" | "BO")
    ) {
        return err(format!(
            "Invalid productType: {}",
            js::to_string(Some(&product))
        ));
    }
    let ot = s(order_type);
    if !matches!(
        ot.as_deref(),
        Some("LIMIT" | "MARKET" | "STOP_LOSS" | "STOP_LOSS_MARKET")
    ) {
        return err(format!("Invalid orderType: {}", js::to_string(order_type)));
    }
    if !matches!(s(Some(&validity)).as_deref(), Some("DAY" | "IOC")) {
        return err(format!(
            "Invalid validity: {}",
            js::to_string(Some(&validity))
        ));
    }
    if !truthy(field("securityId")) {
        return err("Missing securityId");
    }
    let lots = field("lots");
    if !is_integer(lots) || finite_number(lots).unwrap_or(0.0) <= 0.0 {
        return err("Invalid lots: must be a positive whole number");
    }
    if !(lot_size.is_finite() && lot_size > 0.0) {
        return err(
            "Missing resolved lot size — it must come from the exchange instrument master, not from the client",
        );
    }
    let ot = ot.unwrap_or_default();
    let needs_trigger = ot == "STOP_LOSS" || ot == "STOP_LOSS_MARKET";
    let market_priced = ot == "MARKET" || ot == "STOP_LOSS_MARKET";
    let price = field("price");
    if !market_priced && !finite_number(price).is_some_and(|p| p > 0.0) {
        return err(format!("price must be a positive number for {ot}"));
    }
    let trigger = field("triggerPrice");
    if needs_trigger && !finite_number(trigger).is_some_and(|p| p > 0.0) {
        return err(format!("triggerPrice must be a positive number for {ot}"));
    }
    let seg = field("exchangeSegment");
    let mut b = Map::new();
    b.insert("dhanClientId".into(), Value::String(client_id.into()));
    b.insert(
        "transactionType".into(),
        side.cloned().unwrap_or(Value::Null),
    );
    b.insert(
        "exchangeSegment".into(),
        if truthy(seg) {
            seg.cloned().unwrap_or(Value::Null)
        } else {
            Value::String("NSE_FNO".into())
        },
    );
    b.insert("productType".into(), product);
    b.insert("orderType".into(), Value::String(ot.clone()));
    b.insert("validity".into(), validity);
    b.insert(
        "securityId".into(),
        Value::String(js::to_string(field("securityId"))),
    );
    let lots = finite_number(lots).unwrap_or(0.0);
    b.insert("quantity".into(), js::num(js::round(lots * lot_size)));
    b.insert(
        "price".into(),
        if market_priced {
            Value::from(0)
        } else {
            price.cloned().unwrap_or(Value::Null)
        },
    );
    if needs_trigger {
        b.insert(
            "triggerPrice".into(),
            trigger.cloned().unwrap_or(Value::Null),
        );
    }
    if truthy(field("correlationId")) {
        b.insert(
            "correlationId".into(),
            field("correlationId").cloned().unwrap_or(Value::Null),
        );
    }
    Ok(Value::Object(b))
}

/// `buildModifyOrderBody(clientId, orderId, changes)`: the PUT /orders/{id} payload.
pub fn build_modify_order_body(client_id: &str, order_id: &str, changes: &Value) -> BResult<Value> {
    if order_id.is_empty() {
        return err("Missing orderId");
    }
    let c = Some(changes);
    let order_type = get(c, "orderType");
    let validity = get(c, "validity");
    let ot = order_type.and_then(Value::as_str).unwrap_or("");
    if !matches!(
        order_type.and_then(Value::as_str),
        Some("LIMIT" | "MARKET" | "STOP_LOSS" | "STOP_LOSS_MARKET")
    ) {
        return err(format!("Invalid orderType: {}", js::to_string(order_type)));
    }
    if !matches!(validity.and_then(Value::as_str), Some("DAY" | "IOC")) {
        return err(format!("Invalid validity: {}", js::to_string(validity)));
    }
    let needs_trigger = ot == "STOP_LOSS" || ot == "STOP_LOSS_MARKET";
    if needs_trigger && finite_number(get(c, "triggerPrice")).is_none() {
        return err(format!("triggerPrice required for {ot}"));
    }
    let mut b = Map::new();
    b.insert("dhanClientId".into(), Value::String(client_id.into()));
    b.insert("orderId".into(), Value::String(order_id.into()));
    b.insert(
        "orderType".into(),
        order_type.cloned().unwrap_or(Value::Null),
    );
    b.insert("validity".into(), validity.cloned().unwrap_or(Value::Null));
    for k in ["quantity", "price"] {
        if finite_number(get(c, k)).is_some() {
            b.insert(k.into(), get(c, k).cloned().unwrap_or(Value::Null));
        }
    }
    if needs_trigger {
        b.insert(
            "triggerPrice".into(),
            get(c, "triggerPrice").cloned().unwrap_or(Value::Null),
        );
    }
    if truthy(get(c, "legName")) {
        b.insert(
            "legName".into(),
            get(c, "legName").cloned().unwrap_or(Value::Null),
        );
    }
    if finite_number(get(c, "disclosedQuantity")).is_some() {
        b.insert(
            "disclosedQuantity".into(),
            get(c, "disclosedQuantity").cloned().unwrap_or(Value::Null),
        );
    }
    Ok(Value::Object(b))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn order_body_matches_node() {
        let o = json!({ "transactionType": "SELL", "orderType": "LIMIT", "securityId": 35001, "lots": 2, "price": 101.5, "lotSize": 999, "correlationId": "c1" });
        assert_eq!(
            js::to_json(&build_order_body("C1", &o, 75.0).unwrap()),
            r#"{"dhanClientId":"C1","transactionType":"SELL","exchangeSegment":"NSE_FNO","productType":"INTRADAY","orderType":"LIMIT","validity":"DAY","securityId":"35001","quantity":150,"price":101.5,"correlationId":"c1"}"#
        );
        let o = json!({ "transactionType": "BUY", "exchangeSegment": "BSE_FNO", "orderType": "STOP_LOSS_MARKET", "validity": "IOC", "securityId": "9", "lots": 1, "price": 5, "triggerPrice": 4.5 });
        assert_eq!(
            js::to_json(&build_order_body("C1", &o, 20.0).unwrap()),
            r#"{"dhanClientId":"C1","transactionType":"BUY","exchangeSegment":"BSE_FNO","productType":"INTRADAY","orderType":"STOP_LOSS_MARKET","validity":"IOC","securityId":"9","quantity":20,"price":0,"triggerPrice":4.5}"#
        );
        let bad = |o: Value, lot: f64| build_order_body("C1", &o, lot).unwrap_err().0;
        let base = json!({ "transactionType": "BUY", "orderType": "MARKET", "securityId": "1", "lots": 1 });
        let with = |k: &str, v: Value| {
            let mut o = base.clone();
            o[k] = v;
            o
        };
        assert_eq!(
            bad(with("transactionType", json!("HOLD")), 1.0),
            "Invalid transactionType: HOLD"
        );
        assert_eq!(
            bad(with("productType", Value::Null), 1.0),
            "Invalid productType: null"
        );
        assert_eq!(
            bad(with("orderType", json!("ICEBERG")), 1.0),
            "Invalid orderType: ICEBERG"
        );
        assert_eq!(
            bad(with("validity", json!("GTC")), 1.0),
            "Invalid validity: GTC"
        );
        assert_eq!(bad(with("securityId", json!(0)), 1.0), "Missing securityId");
        assert_eq!(
            bad(with("lots", json!("2")), 1.0),
            "Invalid lots: must be a positive whole number"
        );
        assert_eq!(
            bad(with("lots", json!(1.5)), 1.0),
            "Invalid lots: must be a positive whole number"
        );
        assert!(bad(base.clone(), 0.0).starts_with("Missing resolved lot size"));
        assert_eq!(
            bad(with("orderType", json!("LIMIT")), 1.0),
            "price must be a positive number for LIMIT"
        );
        let mut sl = with("orderType", json!("STOP_LOSS"));
        sl["price"] = json!(10);
        assert_eq!(
            bad(sl, 1.0),
            "triggerPrice must be a positive number for STOP_LOSS"
        );
    }

    #[test]
    fn modify_body_matches_node() {
        let c = json!({ "orderType": "STOP_LOSS", "validity": "DAY", "quantity": 75, "price": "x", "triggerPrice": 99, "legName": "ENTRY_LEG", "disclosedQuantity": 0 });
        assert_eq!(
            js::to_json(&build_modify_order_body("C1", "OID-1", &c).unwrap()),
            r#"{"dhanClientId":"C1","orderId":"OID-1","orderType":"STOP_LOSS","validity":"DAY","quantity":75,"triggerPrice":99,"legName":"ENTRY_LEG","disclosedQuantity":0}"#
        );
        assert_eq!(
            build_modify_order_body("C1", "1", &json!({ "orderType": "LIMIT" }))
                .unwrap_err()
                .0,
            "Invalid validity: undefined"
        );
        assert_eq!(
            build_modify_order_body(
                "C1",
                "1",
                &json!({ "orderType": "STOP_LOSS_MARKET", "validity": "DAY" })
            )
            .unwrap_err()
            .0,
            "triggerPrice required for STOP_LOSS_MARKET"
        );
        assert_eq!(
            build_modify_order_body("C1", "1", &json!({}))
                .unwrap_err()
                .0,
            "Invalid orderType: undefined"
        );
    }

    #[test]
    fn error_text_is_sliced_like_node() {
        let long = "é".repeat(500);
        assert_eq!(
            dhan_api_error(400, &long).0,
            format!("Dhan API error [400]: {}", "é".repeat(400))
        );
    }
}
