//! NSE India (ports SECTION 3 of proxy-server.mjs: `getNseSession`, `collectCookies`,
//! `assertNseWwwOpen`, `nseJson`, `nseArchive`, `nseExpiries`, `normaliseNseV3`,
//! `nseOptionChain`, `NSE_SIMPLE` and `handleNSEProxy`).

use std::sync::{Arc, Mutex, MutexGuard};

use futures_util::future::{BoxFuture, FutureExt, Shared};
use indexmap::IndexMap;
use serde_json::{json, Map, Value};

use crate::error::{ProxyError, Result};
use crate::js::{self, get};
use crate::state::AppState;
use crate::time::now_ms;
use crate::upstream::{UpstreamResponse, UA};
use crate::validate::{iso_to_nse, to_iso_value, v_expiry, v_symbol};
use crate::Query;

/// How long NSE API calls back off after www.nseindia.com answers 403 (Akamai block).
const NSE_BLOCK_BACKOFF_MS: i64 = 60_000;

const NSE_INDEX_SYMBOLS: [&str; 5] = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "NIFTYNXT50"];
pub const BSE_ONLY: [&str; 2] = ["SENSEX", "BANKEX"];

/// `NSE_SIMPLE`: pass-through JSON endpoints of `/api/nse-proxy` with their cache TTLs.
pub const NSE_SIMPLE: [(&str, &str, u64); 5] = [
    ("indices", "/api/allIndices", 15_000),
    ("market-status", "/api/marketStatus", 15_000),
    (
        "equity-derivatives",
        "/api/equity-stockIndices?index=SECURITIES%20IN%20F%26O",
        30_000,
    ),
    (
        "market-data-pre-open",
        "/api/market-data-pre-open?key=FO",
        60_000,
    ),
    ("fii-dii", "/api/fiidiiTradeReact", 300_000),
];

type SharedCookie = Shared<BoxFuture<'static, Result<String>>>;

/// `nseCookie`, `nseCookieExpiry`, `nseSessionPromise` and `nseWwwBlockedUntil`.
#[derive(Default)]
pub struct NseSession(Mutex<SessionInner>);

#[derive(Default)]
pub struct SessionInner {
    cookie: String,
    expiry: i64,
    pending: Option<SharedCookie>,
    www_blocked_until: i64,
}

impl NseSession {
    fn lock(&self) -> MutexGuard<'_, SessionInner> {
        self.0.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn blocked(&self) -> bool {
        now_ms() < self.lock().www_blocked_until
    }

    fn block(&self) {
        self.lock().www_blocked_until = now_ms() + NSE_BLOCK_BACKOFF_MS;
    }

    /// The session cookie when one is warm (`nseArchive` reuses it).
    fn warm_cookie(&self) -> String {
        let s = self.lock();
        if !s.cookie.is_empty() && now_ms() < s.expiry {
            s.cookie.clone()
        } else {
            String::new()
        }
    }

    fn invalidate(&self) {
        let mut s = self.lock();
        s.cookie.clear();
        s.expiry = 0;
    }
}

/// `assertNseWwwOpen()`.
fn assert_open(s: &SessionInner) -> Result<()> {
    let now = now_ms();
    if now < s.www_blocked_until {
        let secs = ((s.www_blocked_until - now) as f64 / 1000.0).ceil() as i64;
        return Err(ProxyError::upstream(
            "nse",
            403,
            format!("NSE website is blocking this network (HTTP 403). Retrying in {secs}s"),
        ));
    }
    Ok(())
}

/// `collectCookies(headers)`: "name=value" pairs from every Set-Cookie header.
pub fn collect_cookies(set_cookies: &[String]) -> Vec<String> {
    set_cookies
        .iter()
        .map(|c| js::trim(c.split(';').next().unwrap_or("")).to_string())
        .filter(|c| c.contains('='))
        .collect()
}

/// `normaliseNseV3(json, expiryIso)`: a v3 (single expiry) response in the legacy option-chain shape.
pub fn normalise_nse_v3(json: &Value, expiry_iso: &str) -> Result<Value> {
    let j = Some(json);
    let rows = js::or(
        js::or(
            get(get(j, "records"), "data"),
            get(get(j, "filtered"), "data"),
        ),
        None,
    );
    let rows: &[Value] = match rows {
        None => &[],
        Some(Value::Array(a)) => a,
        Some(_) => return Err(ProxyError::other("rows.map is not a function")),
    };
    let mut data = Vec::with_capacity(rows.len());
    for r in rows {
        if r.is_null() {
            return Err(ProxyError::other(
                "Cannot read properties of null (reading 'expiryDate')",
            ));
        }
        let mut row = js::spread(r);
        let exp = js::or(get(Some(r), "expiryDate"), get(Some(r), "expiryDates")).cloned();
        let exp =
            exp.or_else(|| (!expiry_iso.is_empty()).then(|| Value::String(iso_to_nse(expiry_iso))));
        js::set_opt(&mut row, "expiryDate", exp);
        data.push(Value::Object(row));
    }
    let records_in = get(j, "records");
    let expiry_dates = if js::length(get(records_in, "expiryDates")) > 0 {
        get(records_in, "expiryDates")
            .cloned()
            .unwrap_or(Value::Null)
    } else if !expiry_iso.is_empty() {
        json!([iso_to_nse(expiry_iso)])
    } else {
        json!([])
    };
    let mut records = Map::new();
    records.insert("expiryDates".into(), expiry_dates);
    records.insert("data".into(), Value::Array(data));
    js::set_opt(
        &mut records,
        "underlyingValue",
        get(records_in, "underlyingValue").cloned(),
    );
    js::set_opt(
        &mut records,
        "timestamp",
        get(records_in, "timestamp").cloned(),
    );
    let mut out = Map::new();
    out.insert("records".into(), Value::Object(records));
    let filtered = get(j, "filtered");
    if js::truthy(filtered) {
        let mut f = Map::new();
        js::set_opt(&mut f, "CE", get(filtered, "CE").cloned());
        js::set_opt(&mut f, "PE", get(filtered, "PE").cloned());
        out.insert("filtered".into(), Value::Object(f));
    }
    Ok(Value::Object(out))
}

impl AppState {
    fn nse_url(&self, path: &str) -> String {
        format!("{}{}", self.upstreams.nse_base, path)
    }

    /// `getNseSession(force)`: one shared warm-up (home page, then the option-chain page) for all
    /// concurrent callers. The cookie is kept 4 minutes (15 s when NSE set none).
    pub async fn nse_session(self: &Arc<Self>, force: bool) -> Result<String> {
        let shared = {
            let mut s = self.nse.lock();
            if !force && !s.cookie.is_empty() && now_ms() < s.expiry {
                return Ok(s.cookie.clone());
            }
            match &s.pending {
                Some(p) => p.clone(),
                None => {
                    assert_open(&s)?;
                    let st = self.clone();
                    let handle = tokio::spawn(async move {
                        let r = st.warm_nse().await;
                        st.nse.lock().pending = None;
                        r
                    });
                    let p = async move {
                        handle
                            .await
                            .unwrap_or_else(|e| Err(ProxyError::other(format!("task failed: {e}"))))
                    }
                    .boxed()
                    .shared();
                    s.pending = Some(p.clone());
                    p
                }
            }
        };
        shared.await
    }

    async fn warm_nse(&self) -> Result<String> {
        let mut jar: IndexMap<String, String> = IndexMap::new();
        for page in ["/", "/option-chain"] {
            let mut headers = vec![
                ("User-Agent", UA.to_string()),
                (
                    "Accept",
                    "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8".to_string(),
                ),
                ("Accept-Language", "en-IN,en;q=0.9".to_string()),
            ];
            if !jar.is_empty() {
                headers.push((
                    "Cookie",
                    jar.values().cloned().collect::<Vec<_>>().join("; "),
                ));
            }
            match self
                .upstream_fetch("nse", &self.nse_url(page), &headers, 8000, "nse")
                .await
            {
                Ok(res) => {
                    for c in collect_cookies(&res.set_cookies()) {
                        let name = c.split('=').next().unwrap_or("").to_string();
                        jar.insert(name, c);
                    }
                }
                Err(e) if page == "/" => {
                    if e.status() == Some(403) {
                        self.nse.block();
                        eprintln!("  proxy-rs: NSE website returned 403 (blocked). Backing off for 60 s; archive files still work.");
                        return Err(e);
                    }
                    eprintln!(
                        "  proxy-rs: NSE warm-up failed: {}",
                        js::truncate(e.message(), 120)
                    );
                }
                Err(_) => {}
            }
        }
        let cookie = jar.values().cloned().collect::<Vec<_>>().join("; ");
        let mut s = self.nse.lock();
        s.expiry = now_ms()
            + if cookie.is_empty() {
                15_000
            } else {
                4 * 60 * 1000
            };
        s.cookie = cookie.clone();
        Ok(cookie)
    }

    /// `nseJson(path, { referer, timeoutMs })`: GET an NSE JSON API with the shared session,
    /// retrying once with a fresh session.
    pub async fn nse_json(
        self: &Arc<Self>,
        path: &str,
        referer: Option<&str>,
        timeout_ms: u64,
    ) -> Result<Value> {
        let referer = referer
            .map(str::to_string)
            .unwrap_or_else(|| self.nse_url("/option-chain"));
        let mut last_err = None;
        for attempt in 0..2 {
            match self
                .nse_json_once(path, &referer, timeout_ms, attempt > 0)
                .await
            {
                Ok(v) => return Ok(v),
                Err(e) => {
                    let status = e.status();
                    last_err = Some(e);
                    if status == Some(429) || self.nse.blocked() {
                        break;
                    }
                    if status == Some(403) && attempt > 0 {
                        self.nse.block();
                    }
                    self.nse.invalidate();
                }
            }
        }
        Err(last_err.unwrap_or_else(|| ProxyError::other("NSE request failed")))
    }

    async fn nse_json_once(
        self: &Arc<Self>,
        path: &str,
        referer: &str,
        timeout_ms: u64,
        force: bool,
    ) -> Result<Value> {
        assert_open(&self.nse.lock())?;
        let cookie = self.nse_session(force).await?;
        let url = self.nse_url(path);
        let json = self
            .q_nse
            .schedule(async {
                let headers = [
                    ("User-Agent", UA.to_string()),
                    ("Accept", "application/json, text/plain, */*".to_string()),
                    ("Accept-Language", "en-IN,en;q=0.9".to_string()),
                    ("Referer", referer.to_string()),
                    ("Cookie", cookie),
                ];
                let res = self
                    .upstream_fetch("nse", &url, &headers, timeout_ms, "nse")
                    .await?;
                parse_nse_body(&res)
            })
            .await?;
        self.health.mark_success("nse");
        Ok(json)
    }

    /// `nseArchive(path, { timeoutMs })`: a CSV/ZIP file from nsearchives (no session needed; a
    /// warm cookie is reused). Has its own 429 back-off key so it never blocks www.nseindia.com.
    pub async fn nse_archive(&self, path: &str, timeout_ms: u64) -> Result<bytes::Bytes> {
        let cookie = self.nse.warm_cookie();
        let url = format!("{}{}", self.upstreams.nse_archives_base, path);
        let body = self
            .q_nse_archive
            .schedule(async {
                let mut headers = vec![
                    ("User-Agent", UA.to_string()),
                    ("Accept", "*/*".to_string()),
                    ("Referer", self.nse_url("/")),
                ];
                if !cookie.is_empty() {
                    headers.push(("Cookie", cookie));
                }
                self.upstream_fetch("nse", &url, &headers, timeout_ms, "nse:archive")
                    .await
                    .map(|r| r.body)
            })
            .await?;
        self.health.mark_success("nse");
        Ok(body)
    }

    /// `nseExpiries(symbol)`: sorted ISO expiries, cached 5 minutes.
    pub async fn nse_expiries(self: &Arc<Self>, symbol: &str) -> Result<Vec<String>> {
        let key = format!("nse:expiries:{symbol}");
        let v = match self.cache.get(&key) {
            Some(hit) => hit,
            None => {
                let st = self.clone();
                let path = format!(
                    "/api/option-chain-contract-info?symbol={}",
                    js::encode_uri_component(symbol)
                );
                let k = key.clone();
                self.inflight
                    .run(&key, move || async move {
                        let json = st.nse_json(&path, None, 15_000).await?;
                        let mut list: Vec<String> =
                            match js::or(get(Some(&json), "expiryDates"), None) {
                                None => Vec::new(),
                                Some(Value::Array(a)) => {
                                    a.iter().map(|x| to_iso_value(Some(x))).collect()
                                }
                                Some(_) => {
                                    return Err(ProxyError::other(
                                        "(json?.expiryDates || []).map is not a function",
                                    ))
                                }
                            };
                        list.retain(|s| !s.is_empty());
                        list.sort();
                        if list.is_empty() {
                            return Err(ProxyError::upstream(
                                "nse",
                                204,
                                "NSE returned no expiries",
                            ));
                        }
                        let v = json!(list);
                        st.cache.set(&k, v.clone(), 300_000);
                        Ok(v)
                    })
                    .await?
            }
        };
        Ok(v.as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|x| x.as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default())
    }

    /// `nseOptionChain(symbol, expiryIso)`: option-chain-v3 for one expiry, falling back to the
    /// legacy endpoint; cached 15 s and saved as last-good.
    pub async fn nse_option_chain(
        self: &Arc<Self>,
        symbol: &str,
        expiry_iso: &str,
    ) -> Result<Value> {
        if BSE_ONLY.contains(&symbol) {
            return Err(ProxyError::upstream(
                "nse",
                404,
                format!("{symbol} trades on BSE; NSE has no chain. Add Dhan keys for BSE indices."),
            ));
        }
        let key = format!(
            "nse:oc:{symbol}:{}",
            if expiry_iso.is_empty() {
                "near"
            } else {
                expiry_iso
            }
        );
        if let Some(hit) = self.cache.get(&key) {
            return Ok(hit);
        }
        let st = self.clone();
        let (symbol, expiry_iso, k) = (symbol.to_string(), expiry_iso.to_string(), key.clone());
        self.inflight
            .run(&key, move || async move {
                let is_index = NSE_INDEX_SYMBOLS.contains(&symbol.as_str());
                let enc = js::encode_uri_component(&symbol);
                let v3: Result<Value> = async {
                    let expiries = st.nse_expiries(&symbol).await?;
                    let exp = if !expiry_iso.is_empty() && expiries.contains(&expiry_iso) {
                        expiry_iso.clone()
                    } else {
                        expiries[0].clone()
                    };
                    let path = format!(
                        "/api/option-chain-v3?type={}&symbol={enc}&expiry={}",
                        if is_index { "Indices" } else { "Equity" },
                        iso_to_nse(&exp)
                    );
                    let json = st.nse_json(&path, None, 15_000).await?;
                    let mut out = normalise_nse_v3(&json, &exp)?;
                    out["records"]["expiryDates"] =
                        json!(expiries.iter().map(|e| iso_to_nse(e)).collect::<Vec<_>>());
                    if js::length(Some(&out["records"]["data"])) == 0 {
                        return Err(ProxyError::upstream(
                            "nse",
                            204,
                            "NSE v3 returned an empty chain",
                        ));
                    }
                    Ok(out)
                }
                .await;
                let out = match v3 {
                    Ok(out) => out,
                    Err(v3_err) => {
                        if st.nse.blocked() {
                            return Err(v3_err);
                        }
                        let path = if is_index {
                            format!("/api/option-chain-indices?symbol={enc}")
                        } else {
                            format!("/api/option-chain-equities?symbol={enc}")
                        };
                        let json = st.nse_json(&path, None, 15_000).await?;
                        if js::length(get(get(Some(&json), "records"), "data")) == 0 {
                            return Err(v3_err);
                        }
                        json
                    }
                };
                st.cache.set(&k, out.clone(), 15_000);
                st.last_good.set(
                    &format!(
                        "lastgood:nse:oc:{symbol}:{}",
                        if expiry_iso.is_empty() {
                            "near"
                        } else {
                            &expiry_iso
                        }
                    ),
                    out.clone(),
                    "nse",
                );
                Ok(out)
            })
            .await
    }

    /// `handleNSEProxy(params)` → (status, body). Errors are only `InputError`s (→ 400).
    pub async fn handle_nse_proxy(self: &Arc<Self>, q: &Query) -> Result<(u16, Value)> {
        let endpoint = q.get("endpoint");
        if endpoint == Some("option-chain") {
            let symbol = v_symbol(q.get("symbol"), Some("NIFTY"))?;
            let expiry = v_expiry(q.get("expiry"))?;
            return Ok(match self.nse_option_chain(&symbol, &expiry).await {
                Ok(body) => (200, body),
                Err(e) => {
                    let lg_key = format!(
                        "lastgood:nse:oc:{symbol}:{}",
                        if expiry.is_empty() { "near" } else { &expiry }
                    );
                    match self.last_good.get(&lg_key) {
                        Some(lg) => (200, stale_copy(&lg.data, lg.timestamp)),
                        None => (
                            502,
                            json!({ "error": "NSE option chain unavailable", "reason": js::truncate(e.message(), 200) }),
                        ),
                    }
                }
            });
        }
        let Some(&(name, path, ttl)) = NSE_SIMPLE.iter().find(|(n, _, _)| Some(*n) == endpoint)
        else {
            return Err(ProxyError::Input(format!(
                "Unknown NSE endpoint: {}",
                js::truncate(endpoint.unwrap_or(""), 30)
            )));
        };
        let key = format!("nse:{name}");
        if let Some(hit) = self.cache.get(&key) {
            return Ok((200, hit));
        }
        let st = self.clone();
        let referer = self.nse_url("/");
        let result: Result<Value> = async {
            let json = self
                .inflight
                .run(&key, move || async move {
                    st.nse_json(path, Some(&referer), 15_000).await
                })
                .await?;
            let empty = match &json {
                Value::Object(m) => m.is_empty(),
                Value::Array(a) => a.is_empty(),
                other => !js::truthy(Some(other)),
            };
            if empty {
                return Err(ProxyError::upstream(
                    "nse",
                    204,
                    "NSE returned an empty response",
                ));
            }
            self.cache.set(&key, json.clone(), ttl);
            self.last_good
                .set(&format!("lastgood:nse:{name}"), json.clone(), "nse");
            Ok(json)
        }
        .await;
        Ok(match result {
            Ok(json) => (200, json),
            Err(e) => match self.last_good.get(&format!("lastgood:nse:{name}")) {
                Some(lg) if lg.data.is_array() => (200, lg.data),
                Some(lg) => (200, stale_copy(&lg.data, lg.timestamp)),
                None => (
                    502,
                    json!({ "error": format!("NSE {name} unavailable"), "reason": js::truncate(e.message(), 200) }),
                ),
            },
        })
    }
}

/// `{ ...lg.data, stale: true, cachedAt: lg.timestamp }`.
fn stale_copy(data: &Value, timestamp: i64) -> Value {
    let mut m = js::spread(data);
    m.insert("stale".into(), Value::Bool(true));
    m.insert("cachedAt".into(), json!(timestamp));
    Value::Object(m)
}

/// The JSON body of an NSE API answer; HTML (a bot check) is a 403.
fn parse_nse_body(res: &UpstreamResponse) -> Result<Value> {
    let ct = res.header("content-type").unwrap_or_default();
    let text = js::decode_text(&res.body);
    let looks_json = text
        .trim_start_matches(js::is_js_space)
        .starts_with(['[', '{']);
    if !ct.contains("json") && !looks_json {
        return Err(ProxyError::upstream(
            "nse",
            403,
            "NSE returned HTML instead of JSON (session or bot check)",
        ));
    }
    parse_json_text(&text)
}

/// `JSON.parse(text)`. The error text is serde's, not V8's (see the crate README).
pub fn parse_json_text(text: &str) -> Result<Value> {
    serde_json::from_str(text)
        .map_err(|e| ProxyError::other(format!("Invalid JSON from upstream: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cookies() {
        let got = collect_cookies(&[
            "nsit=abc; Path=/; HttpOnly".into(),
            "bm_sv=x=y; Secure".into(),
            "junk".into(),
        ]);
        assert_eq!(got, vec!["nsit=abc", "bm_sv=x=y"]);
    }

    #[test]
    fn v3_normalisation() {
        let raw: Value = serde_json::from_str(
            r#"{"records":{"timestamp":"21-Oct-2025 15:30:00","underlyingValue":25100.5,"data":[{"strikePrice":25000,"CE":{"lastPrice":120.5}},{"strikePrice":25100,"expiryDates":"28-Oct-2025"}]},"filtered":{"data":[],"CE":{"totOI":1}}}"#,
        )
        .unwrap();
        let out = normalise_nse_v3(&raw, "2025-10-28").unwrap();
        assert_eq!(
            js::to_json(&out),
            r#"{"records":{"expiryDates":["28-Oct-2025"],"data":[{"strikePrice":25000,"CE":{"lastPrice":120.5},"expiryDate":"28-Oct-2025"},{"strikePrice":25100,"expiryDates":"28-Oct-2025","expiryDate":"28-Oct-2025"}],"underlyingValue":25100.5,"timestamp":"21-Oct-2025 15:30:00"},"filtered":{"CE":{"totOI":1}}}"#
        );
        assert!(normalise_nse_v3(&json!({"records": {"data": "x"}}), "").is_err());
        assert_eq!(
            js::to_json(&normalise_nse_v3(&json!({}), "").unwrap()),
            r#"{"records":{"expiryDates":[],"data":[]}}"#
        );
    }

    #[test]
    fn stale_copies() {
        assert_eq!(
            js::to_json(&stale_copy(&json!({"a": 1, "stale": false}), 5)),
            r#"{"a":1,"stale":true,"cachedAt":5}"#
        );
    }
}
