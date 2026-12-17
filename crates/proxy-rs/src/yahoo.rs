//! Yahoo Finance charts (ports SECTION 3c: `YAHOO_SYMBOL_MAP`, `YAHOO_INTERVAL`,
//! `yahooCacheKey`, `yahooChart` and `handleYahooChart`).

use std::sync::Arc;

use serde_json::{json, Value};

use crate::error::{ProxyError, Result};
use crate::js::{self, get, idx};
use crate::nse::parse_json_text;
use crate::state::AppState;
use crate::time::{ist_ms, ist_now_at, now_ms};
use crate::upstream::UA;
use crate::validate::{v_date, v_enum, v_symbol};
use crate::Query;

pub const INTERVALS: [&str; 6] = ["1", "5", "15", "25", "60", "D"];

/// `YAHOO_SYMBOL_MAP[symbol] || `${symbol}.NS``.
pub fn yahoo_symbol(symbol: &str) -> String {
    match symbol {
        "NIFTY" => "^NSEI".into(),
        "BANKNIFTY" => "^NSEBANK".into(),
        "FINNIFTY" => "NIFTY_FIN_SERVICE.NS".into(),
        "MIDCPNIFTY" => "NIFTY_MID_SELECT.NS".into(),
        "INDIAVIX" => "^INDIAVIX".into(),
        "SENSEX" => "^BSESN".into(),
        "BANKEX" => "BSE-BANK.BO".into(),
        other => format!("{other}.NS"),
    }
}

/// `YAHOO_INTERVAL[interval] || "1d"`.
pub fn yahoo_interval(interval: &str) -> &'static str {
    match interval {
        "1" => "1m",
        "5" => "5m",
        "15" => "15m",
        "25" => "30m",
        "60" => "1h",
        _ => "1d",
    }
}

/// `yahooCacheKey(ySym, yInt, fromIso, toIso, nowMs)`: keyed by IST dates so an open-ended range
/// (which ends "now") still hits the cache.
pub fn yahoo_cache_key(
    y_sym: &str,
    y_int: &str,
    from_iso: &str,
    to_iso: &str,
    now_ms: i64,
) -> String {
    let today = ist_now_at(now_ms).iso;
    let end = if !to_iso.is_empty() && to_iso < today.as_str() {
        to_iso
    } else {
        "today"
    };
    format!(
        "yahoo:{y_sym}:{y_int}:{}:{end}",
        if from_iso.is_empty() {
            "d365"
        } else {
            from_iso
        }
    )
}

/// The proxy's chart body from a raw Yahoo v8 chart answer (`yahooChart`'s normalisation).
pub fn normalise_yahoo_chart(raw: &Value) -> Result<Value> {
    let result = idx(get(get(Some(raw), "chart"), "result"), 0);
    if !js::truthy(result) {
        return Err(ProxyError::upstream(
            "yahoo",
            204,
            "Yahoo returned an empty result",
        ));
    }
    let q = idx(get(get(result, "indicators"), "quote"), 0);
    let q = if js::truthy(q) { q } else { None };
    let col = |v: Option<&Value>| js::or(v, None).cloned().unwrap_or_else(|| json!([]));
    Ok(json!({
        "status": "success",
        "source": "yahoo",
        "data": {
            "open": col(get(q, "open")),
            "high": col(get(q, "high")),
            "low": col(get(q, "low")),
            "close": col(get(q, "close")),
            "volume": col(get(q, "volume")),
            "timestamp": col(get(result, "timestamp")),
        }
    }))
}

impl AppState {
    /// `yahooChart(symbol, interval, fromIso, toIso)`: IST calendar days, 00:00 to 23:59 IST.
    pub async fn yahoo_chart(
        self: &Arc<Self>,
        symbol: &str,
        interval: &str,
        from_iso: &str,
        to_iso: &str,
    ) -> Result<Value> {
        let y_sym = yahoo_symbol(symbol);
        let y_int = yahoo_interval(interval);
        let now = now_ms().div_euclid(1000);
        let p1 = if from_iso.is_empty() {
            now - 365 * 86_400
        } else {
            ist_ms(from_iso, 0, 0, 0).div_euclid(1000)
        };
        let p2 = if to_iso.is_empty() {
            now
        } else {
            now.min(ist_ms(to_iso, 23, 59, 59).div_euclid(1000))
        };
        let key = yahoo_cache_key(&y_sym, y_int, from_iso, to_iso, now * 1000);
        if let Some(hit) = self.cache.get(&key) {
            return Ok(hit);
        }
        let st = self.clone();
        let ttl = if interval == "D" { 300_000 } else { 60_000 };
        let url = format!(
            "{}/v8/finance/chart/{}?period1={p1}&period2={p2}&interval={y_int}&includePrePost=false",
            self.upstreams.yahoo_base,
            js::encode_uri_component(&y_sym)
        );
        let k = key.clone();
        self.inflight
            .run(&key, move || async move {
                st.q_yahoo
                    .schedule(async {
                        let headers = [
                            ("User-Agent", UA.to_string()),
                            ("Accept", "application/json".to_string()),
                        ];
                        let res = st
                            .upstream_fetch("yahoo", &url, &headers, 15_000, "yahoo")
                            .await?;
                        let raw = parse_json_text(&js::decode_text(&res.body))?;
                        let out = normalise_yahoo_chart(&raw)?;
                        st.health.mark_success("yahoo");
                        st.cache.set(&k, out.clone(), ttl);
                        Ok(out)
                    })
                    .await
            })
            .await
    }

    /// `handleYahooChart(params)` → (status, body). Errors are only `InputError`s (→ 400).
    pub async fn handle_yahoo_chart(self: &Arc<Self>, q: &Query) -> Result<(u16, Value)> {
        let symbol = v_symbol(q.get("symbol"), None)?;
        let interval = v_enum(q.get("interval"), &INTERVALS, "D", "interval")?;
        let from = v_date(q.get("fromDate"))?;
        let to = v_date(q.get("toDate"))?;
        Ok(
            match self.yahoo_chart(&symbol, &interval, &from, &to).await {
                Ok(body) => (200, body),
                Err(e) => (
                    502,
                    json!({ "error": "Yahoo Finance unavailable", "reason": js::truncate(e.message(), 200) }),
                ),
            },
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn symbols_and_keys() {
        assert_eq!(yahoo_symbol("NIFTY"), "^NSEI");
        assert_eq!(yahoo_symbol("RELIANCE"), "RELIANCE.NS");
        assert_eq!(yahoo_interval("25"), "30m");
        let now = ist_ms("2025-10-21", 12, 0, 0);
        assert_eq!(
            yahoo_cache_key("^NSEI", "1d", "", "", now),
            "yahoo:^NSEI:1d:d365:today"
        );
        assert_eq!(
            yahoo_cache_key("^NSEI", "1d", "2025-01-01", "2025-10-21", now),
            "yahoo:^NSEI:1d:2025-01-01:today"
        );
        assert_eq!(
            yahoo_cache_key("^NSEI", "1d", "2025-01-01", "2025-10-20", now),
            "yahoo:^NSEI:1d:2025-01-01:2025-10-20"
        );
    }

    #[test]
    fn chart_normalisation() {
        let raw: Value =
            serde_json::from_str(include_str!("../tests/fixtures/yahoo_chart_nifty.json")).unwrap();
        let out = normalise_yahoo_chart(&raw).unwrap();
        assert_eq!(
            js::to_json(&out),
            include_str!("../tests/fixtures/yahoo_chart_nifty.expected.json").trim_end()
        );
        let empty = normalise_yahoo_chart(
            &json!({"chart": {"result": null, "error": {"code": "Not Found"}}}),
        )
        .unwrap_err();
        assert_eq!(
            (empty.status(), empty.message()),
            (Some(204), "Yahoo returned an empty result")
        );
        let bare = normalise_yahoo_chart(&json!({"chart": {"result": [{"meta": {}}]}})).unwrap();
        assert_eq!(
            js::to_json(&bare),
            r#"{"status":"success","source":"yahoo","data":{"open":[],"high":[],"low":[],"close":[],"volume":[],"timestamp":[]}}"#
        );
    }
}
