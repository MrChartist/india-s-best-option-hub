//! Outbound HTTP (ports `upstreamFetch`, `markSuccess`, `markFailure`, `blockedUntil`,
//! `retryAfterMsFor`, `parseRetryAfter` and the `upstreamHealth` table).

use std::sync::{LazyLock, Mutex};
use std::time::Duration;

use regex::Regex;
use reqwest::header::HeaderMap;
use serde_json::{json, Value};

use crate::error::{ProxyError, Result};
use crate::js;
use crate::state::AppState;
use crate::time::{now_ms, parse_http_date};

/// The browser User-Agent the Node proxy sends upstream.
pub const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

/// Upstream sources in `/health` order.
pub const SOURCES: [&str; 4] = ["dhan", "nse", "bse", "yahoo"];

#[derive(Default, Clone)]
pub struct SourceHealth {
    pub last_success: Option<i64>,
    pub last_failure: Option<i64>,
    pub last_error: Option<String>,
    pub blocked_until: Option<i64>,
}

/// `upstreamHealth` plus the per-blockKey 429 back-off windows (`upstreamBlocks`).
#[derive(Default)]
pub struct Health {
    sources: Mutex<[SourceHealth; 4]>,
    blocks: Mutex<std::collections::HashMap<String, i64>>,
}

fn slot(source: &str) -> Option<usize> {
    SOURCES.iter().position(|s| *s == source)
}

impl Health {
    /// `markSuccess(source)`.
    pub fn mark_success(&self, source: &str) {
        if let Some(i) = slot(source) {
            self.sources.lock().unwrap_or_else(|p| p.into_inner())[i].last_success = Some(now_ms());
        }
    }

    /// `markFailure(source, err, blockKey)`.
    pub fn mark_failure(&self, source: &str, err: &ProxyError, block_key: &str) {
        let Some(i) = slot(source) else { return };
        let mut s = self.sources.lock().unwrap_or_else(|p| p.into_inner());
        let h = &mut s[i];
        h.last_failure = Some(now_ms());
        h.last_error = Some(js::truncate(err.message(), 160));
        if let ProxyError::Upstream { retry_after_ms, .. } = err {
            if *retry_after_ms != 0 {
                let until = now_ms() + retry_after_ms;
                self.blocks
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .insert(block_key.to_string(), until);
                h.blocked_until = Some(until);
            }
        }
    }

    /// `blockedUntil(blockKey)`: 0 when not blocked.
    pub fn blocked_until(&self, block_key: &str) -> i64 {
        let mut b = self.blocks.lock().unwrap_or_else(|p| p.into_inner());
        match b.get(block_key).copied() {
            Some(until) if now_ms() < until => until,
            Some(_) => {
                b.remove(block_key);
                0
            }
            None => 0,
        }
    }

    /// The `upstreams` object of `/health`.
    pub fn to_json(&self) -> Value {
        let s = self.sources.lock().unwrap_or_else(|p| p.into_inner());
        let mut m = serde_json::Map::new();
        for (name, h) in SOURCES.iter().zip(s.iter()) {
            m.insert(
                (*name).to_string(),
                json!({ "lastSuccess": h.last_success, "lastFailure": h.last_failure, "lastError": h.last_error, "blockedUntil": h.blocked_until }),
            );
        }
        Value::Object(m)
    }
}

/// `parseRetryAfter(value, now)`: seconds or an HTTP date → ms, capped at 10 minutes.
pub fn parse_retry_after(value: &str, now: i64) -> i64 {
    if value.is_empty() {
        return 0;
    }
    let secs = js::number_from_str(value);
    if secs.is_finite() {
        return (secs.max(0.0) * 1000.0).min(600_000.0) as i64;
    }
    parse_http_date(value)
        .map(|at| (at - now).clamp(0, 600_000))
        .unwrap_or(0)
}

/// `retryAfterMsFor(status, header)`: only 429s block; an explicit Retry-After (even 0) wins.
pub fn retry_after_ms_for(status: u16, header: Option<&str>) -> i64 {
    if status != 429 {
        return 0;
    }
    let Some(h) = header.filter(|h| !js::trim(h).is_empty()) else {
        return 60_000;
    };
    if js::number_from_str(h).is_finite() || parse_http_date(h).is_some() {
        return parse_retry_after(h, now_ms());
    }
    60_000
}

static TAGS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<[^>]*>").unwrap());
static WS_RUN: LazyLock<Regex> = LazyLock::new(|| Regex::new(&format!("{}+", js::RE_WS)).unwrap());

/// An upstream body with its tags stripped and whitespace collapsed (for error messages).
pub fn clean_error_body(body: &str) -> String {
    let no_tags = TAGS.replace_all(body, " ");
    js::trim(&WS_RUN.replace_all(&no_tags, " ")).to_string()
}

/// A successful (2xx) upstream response, body read in full.
pub struct UpstreamResponse {
    pub headers: HeaderMap,
    pub body: bytes::Bytes,
}

impl UpstreamResponse {
    pub fn header(&self, name: &str) -> Option<String> {
        let vals: Vec<&str> = self
            .headers
            .get_all(name)
            .iter()
            .filter_map(|v| v.to_str().ok())
            .collect();
        (!vals.is_empty()).then(|| vals.join(", "))
    }

    /// Every `Set-Cookie` value (`headers.getSetCookie()`).
    pub fn set_cookies(&self) -> Vec<String> {
        self.headers
            .get_all("set-cookie")
            .iter()
            .filter_map(|v| v.to_str().ok().map(str::to_string))
            .collect()
    }
}

impl AppState {
    /// `upstreamFetch(source, url, init, timeoutMs, blockKey)`: GET with a timeout, health tracking,
    /// Retry-After handling and a cleaned, truncated error body. 2xx → the response; else an error.
    pub async fn upstream_fetch(
        &self,
        source: &'static str,
        url: &str,
        headers: &[(&str, String)],
        timeout_ms: u64,
        block_key: &str,
    ) -> Result<UpstreamResponse> {
        self.upstream_send(source, url, headers, None, timeout_ms, block_key)
            .await
    }

    /// `upstreamFetch` with `method: "POST"` and a body when `body` is set (the Dhan API).
    pub async fn upstream_send(
        &self,
        source: &'static str,
        url: &str,
        headers: &[(&str, String)],
        body: Option<String>,
        timeout_ms: u64,
        block_key: &str,
    ) -> Result<UpstreamResponse> {
        let until = self.health.blocked_until(block_key);
        if until != 0 {
            let left = until - now_ms();
            return Err(ProxyError::Upstream {
                source,
                status: 429,
                message: format!(
                    "{source} rate-limited; retry after {}s",
                    (left as f64 / 1000.0).ceil() as i64
                ),
                retry_after_ms: left,
            });
        }
        let mut req = match body {
            Some(b) => self.http.post(url).body(b),
            None => self.http.get(url),
        }
        .timeout(Duration::from_millis(timeout_ms));
        for (k, v) in headers {
            req = req.header(*k, v);
        }
        let fail = |e: ProxyError| {
            self.health.mark_failure(source, &e, block_key);
            e
        };
        let net_err = |e: reqwest::Error| {
            ProxyError::upstream(
                source,
                0,
                // Node's fetch() rejects every network failure with the message "fetch failed".
                if e.is_timeout() {
                    format!("{source} timed out after {timeout_ms} ms")
                } else {
                    format!("{source} unreachable: fetch failed")
                },
            )
        };
        let res = req.send().await.map_err(|e| fail(net_err(e)))?;
        let status = res.status().as_u16();
        let headers = res.headers().clone();
        let body = res.bytes().await;
        if !(200..300).contains(&status) {
            let text = body.as_deref().map(js::decode_text).unwrap_or_default();
            let retry = headers.get("retry-after").and_then(|v| v.to_str().ok());
            let err = ProxyError::Upstream {
                source,
                status,
                message: format!(
                    "{source} HTTP {status}: {}",
                    js::truncate(&clean_error_body(&text), 160)
                ),
                retry_after_ms: retry_after_ms_for(status, retry),
            };
            return Err(fail(err));
        }
        let body = body.map_err(|e| fail(net_err(e)))?;
        Ok(UpstreamResponse { headers, body })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retry_after_rules() {
        assert_eq!(retry_after_ms_for(500, Some("5")), 0);
        assert_eq!(retry_after_ms_for(429, None), 60_000);
        assert_eq!(retry_after_ms_for(429, Some("")), 60_000);
        assert_eq!(retry_after_ms_for(429, Some("0")), 0);
        assert_eq!(retry_after_ms_for(429, Some("7")), 7_000);
        assert_eq!(retry_after_ms_for(429, Some("9999")), 600_000);
        assert_eq!(retry_after_ms_for(429, Some("soon")), 60_000);
    }

    #[test]
    fn error_bodies_are_cleaned() {
        assert_eq!(
            clean_error_body("<html><body>\n  <h1>Access Denied</h1>  You\tdon't</body></html>"),
            "Access Denied You don't"
        );
    }
}
