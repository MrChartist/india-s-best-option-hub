//! Dhan REST API, read-only (ports SECTION 2 of proxy-server.mjs: `INDEX_SECURITY_IDS`,
//! `UNDERLYING_MAP`, `resolveDhanCreds`, `credTag`, `dhanFetch`, `dhanExpiryList`,
//! `dhanOptionChain`, `dhanErrorPayload`, `handleDhanProxy`, `dhanHistorical`, `instrumentMaster`,
//! and the `/api/test-connection` handler).
//!
//! Credential policy (same as Node): keys come from the `x-dhan-client-id` / `x-dhan-access-token`
//! request headers, or, only for trusted peers (loopback or `PROXY_TRUSTED_NETS`), from the
//! owner's `.env` keys (`Config::dhan_env`). Every cache, in-flight and last-good key carries
//! `credTag(creds)`, so a caller never receives data fetched with someone else's token. Keys are
//! never logged and never part of an error message.
//!
//! Trading endpoints are not here: `/api/dhan-proxy?endpoint=<trade endpoint>` answers 503 in
//! `server.rs`.

use std::sync::Arc;

use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use crate::cache::Priority;
use crate::error::{ProxyError, Result};
use crate::js::{self, get, or, to_num, truthy};
use crate::nse::parse_json_text;
use crate::state::AppState;
use crate::time::{add_days_iso, days_from_civil, ist_now, split_iso};
use crate::upstream::UA;
use crate::validate::{to_iso_value, v_enum, v_expiry, v_symbol};
use crate::x::parse::parse_csv;
use crate::{DhanCredentials, Query};

/// Dhan IDX_I security ids.
pub const INDEX_SECURITY_IDS: [(&str, i64); 7] = [
    ("NIFTY", 13),
    ("BANKNIFTY", 25),
    ("FINNIFTY", 27),
    ("MIDCPNIFTY", 442),
    ("INDIAVIX", 21),
    ("SENSEX", 51),
    ("BANKEX", 69),
];

/// `UNDERLYING_MAP`: indices with a Dhan option chain (all on segment IDX_I).
pub const UNDERLYING_MAP: [(&str, i64); 6] = [
    ("NIFTY", 13),
    ("BANKNIFTY", 25),
    ("FINNIFTY", 27),
    ("MIDCPNIFTY", 442),
    ("SENSEX", 51),
    ("BANKEX", 69),
];

/// Fresh-cache TTL by expiry rank: nearest 3 s, second 15 s, third and later 60 s.
pub const CHAIN_TTL_BY_RANK: [u64; 3] = [3_000, 15_000, 60_000];
/// How old a last-good chain may be to stand in for a failed fetch during the session.
pub const CHAIN_LAST_GOOD_IN_SESSION_MS: i64 = 10 * 60_000;

/// `expiryRank(expiry, list, todayIso)`: index among expiries on or after today; unknown = 0.
pub fn expiry_rank(expiry: &str, list: &[String], today_iso: &str) -> usize {
    if expiry.is_empty() || list.is_empty() {
        return 0;
    }
    list.iter()
        .filter(|e| today_iso.is_empty() || e.as_str() >= today_iso)
        .position(|e| e == expiry)
        .unwrap_or(0)
}

/// `chainTtlForRank(rank)`.
pub fn chain_ttl_for_rank(rank: usize) -> u64 {
    CHAIN_TTL_BY_RANK[rank.min(CHAIN_TTL_BY_RANK.len() - 1)]
}

/// `chainLastGoodMaxAge(inSession, storeTtlMs)`.
pub fn chain_last_good_max_age(in_session: bool, store_ttl_ms: i64) -> i64 {
    if in_session {
        CHAIN_LAST_GOOD_IN_SESSION_MS
    } else {
        store_ttl_ms
    }
}

pub const NOT_CONFIGURED: &str = "Dhan credentials not configured (Broker settings or .env)";

/// Endpoints of `/api/dhan-proxy` that need credentials (answered 401 before any cache lookup).
const CRED_ENDPOINTS: [&str; 5] = [
    "option-chain",
    "expiry-list",
    "ltp",
    "index-quotes",
    "historical",
];

const INTERVALS: [&str; 6] = ["1", "5", "15", "25", "60", "D"];
const SEGMENTS: [&str; 8] = [
    "IDX_I",
    "NSE_EQ",
    "NSE_FNO",
    "BSE_EQ",
    "BSE_FNO",
    "NSE_CURRENCY",
    "BSE_CURRENCY",
    "MCX_COMM",
];
const INSTRUMENTS: [&str; 8] = [
    "INDEX", "EQUITY", "FUTIDX", "FUTSTK", "OPTIDX", "OPTSTK", "FUTCUR", "OPTCUR",
];

pub fn underlying(symbol: &str) -> Option<i64> {
    UNDERLYING_MAP
        .iter()
        .find(|(s, _)| *s == symbol)
        .map(|(_, id)| *id)
}

fn index_security_id(symbol: &str) -> Option<i64> {
    INDEX_SECURITY_IDS
        .iter()
        .find(|(s, _)| *s == symbol)
        .map(|(_, id)| *id)
}

/// A validated credential pair. Deliberately not `Debug`: it must never reach a log line.
#[derive(Clone)]
pub struct Creds {
    pub client_id: String,
    pub access_token: String,
}

/// `CLIENT_ID_RE = /^[A-Za-z0-9]{3,32}$/`.
fn client_id_ok(s: &str) -> bool {
    (3..=32).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric())
}

/// `TOKEN_RE = /^[A-Za-z0-9._-]{20,4096}$/`.
fn token_ok(s: &str) -> bool {
    (20..=4096).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'_' || b == b'-')
}

/// `resolveDhanCreds(clientId, accessToken)`: each half from the argument, else from the env keys.
pub fn resolve_dhan_creds(
    client_id: &str,
    access_token: &str,
    env: &DhanCredentials,
) -> Result<Option<Creds>> {
    let c = if client_id.is_empty() {
        env.client_id.as_str()
    } else {
        client_id
    };
    let t = if access_token.is_empty() {
        env.access_token.as_str()
    } else {
        access_token
    };
    if c.is_empty() || t.is_empty() {
        return Ok(None);
    }
    if !client_id_ok(c) || !token_ok(t) {
        return Err(ProxyError::Input(
            "Dhan credentials have an invalid format".into(),
        ));
    }
    Ok(Some(Creds {
        client_id: c.to_string(),
        access_token: t.to_string(),
    }))
}

/// The request handler's `creds()`: header keys always; the env keys only for a trusted peer
/// (`mayUseEnvCreds`). An untrusted peer without both headers gets `None`.
pub fn request_creds(
    header_id: &str,
    header_token: &str,
    env_ok: bool,
    env: &DhanCredentials,
) -> Result<Option<Creds>> {
    if !env_ok && (header_id.is_empty() || header_token.is_empty()) {
        return Ok(None);
    }
    resolve_dhan_creds(header_id, header_token, env)
}

/// `envDhanCreds()`: the env keys alone, `None` when absent or malformed (recorder).
pub fn env_creds(env: &DhanCredentials) -> Option<Creds> {
    resolve_dhan_creds("", "", env).ok().flatten()
}

/// `credTag(creds)`: the first 12 hex digits of sha256("clientId:accessToken"). Same value as
/// Node, so last-good files in a shared cache directory line up.
pub fn cred_tag(creds: Option<&Creds>) -> String {
    let Some(c) = creds else {
        return String::new();
    };
    let digest = Sha256::digest(format!("{}:{}", c.client_id, c.access_token).as_bytes());
    digest.iter().take(6).map(|b| format!("{b:02x}")).collect()
}

/// Dhan's intraday endpoint needs "YYYY-MM-DD HH:MM:SS"; without seconds it answers DH-905 ("90 days
/// at a time") whatever the range. Ports `withSeconds` in proxy-server.mjs.
pub(crate) fn with_seconds(dt: &str) -> String {
    let b = dt.as_bytes();
    let hhmm = b.len() == 16
        && b[4] == b'-'
        && b[7] == b'-'
        && b[10] == b' '
        && b[13] == b':'
        && dt
            .chars()
            .enumerate()
            .all(|(i, c)| matches!(i, 4 | 7 | 10 | 13) || c.is_ascii_digit());
    if hhmm {
        format!("{dt}:00")
    } else {
        dt.to_string()
    }
}

/// The arguments of `dhanHistorical({ secId, exchSeg, instrument, interval, fromDate, toDate })`.
struct HistRequest {
    sec_id: String,
    exch_seg: String,
    instrument: String,
    interval: String,
    from_date: String,
    to_date: String,
}

/// `dhanErrorPayload(e)`.
pub fn dhan_error_payload(e: &ProxyError) -> Value {
    let msg = if e.message().is_empty() {
        "Dhan request failed"
    } else {
        e.message()
    };
    json!({ "status": "error", "reason": js::truncate(msg, 240) })
}

/// `vDateTime(v)`: "yyyy-mm-dd" or "yyyy-mm-dd HH:MM[:SS]" (trimmed); "" when absent.
fn v_date_time(v: Option<&str>) -> Result<String> {
    let Some(v) = v.filter(|s| !s.is_empty()) else {
        return Ok(String::new());
    };
    let s = js::trim(v);
    let b = s.as_bytes();
    let digits = |r: std::ops::Range<usize>| b[r].iter().all(u8::is_ascii_digit);
    let date_ok = b.len() >= 10
        && digits(0..4)
        && b[4] == b'-'
        && digits(5..7)
        && b[7] == b'-'
        && digits(8..10);
    let time_ok = match b.len() {
        10 => true,
        16 => b[10] == b' ' && digits(11..13) && b[13] == b':' && digits(14..16),
        19 => {
            b[10] == b' '
                && digits(11..13)
                && b[13] == b':'
                && digits(14..16)
                && b[16] == b':'
                && digits(17..19)
        }
        _ => false,
    };
    if !date_ok || !time_ok {
        return Err(ProxyError::Input(
            "Invalid date/time (use yyyy-mm-dd or yyyy-mm-dd HH:MM)".into(),
        ));
    }
    Ok(s.to_string())
}

/// `Date.parse("yyyy-mm-dd")` in days: V8 accepts months 1–12 and days 1–31 (overflowing into the
/// next month); anything else is NaN (`None`).
fn date_parse_days(iso: &str) -> Option<i64> {
    let (y, m, d) = split_iso(iso)?;
    ((1..=12).contains(&m) && (1..=31).contains(&d)).then(|| days_from_civil(y, m, d))
}

/// `s.slice(0, 10)` for the ASCII date strings used here.
fn first10(s: &str) -> &str {
    match s.char_indices().nth(10) {
        Some((i, _)) => &s[..i],
        None => s,
    }
}

/// `istDateOfEpochSec(ts)`: IST calendar date of a Dhan daily candle timestamp (epoch seconds).
/// `None` where `toISOString()` would throw (not a number, or beyond the Date range).
pub fn ist_date_of_epoch_sec(ts: Option<&Value>) -> Option<String> {
    let ms = (js::number_of(ts) + 19_800.0) * 1000.0;
    if !ms.is_finite() || ms.abs() > 8.64e15 {
        return None;
    }
    let ms = ms.trunc() as i64;
    let (y, m, d) = crate::time::civil_from_days(ms.div_euclid(crate::time::DAY_MS));
    let full = if (0..=9999).contains(&y) {
        format!("{y:04}-{m:02}-{d:02}")
    } else {
        format!(
            "{}{:06}-{m:02}-{d:02}",
            if y < 0 { '-' } else { '+' },
            y.abs()
        )
    };
    Some(first10(&full).to_string())
}

/// `prevSessionClose(candles, today)`: close of the last daily candle before `today` (IST), or
/// `None`. As in Node, a timestamp that is not a date (which throws there) gives `None`.
pub fn prev_session_close(candles: Option<&Value>, today: &str) -> Option<f64> {
    let arr = |k: &str| match get(candles, k) {
        Some(Value::Array(a)) => a.as_slice(),
        _ => &[],
    };
    let (ts, close) = (arr("timestamp"), arr("close"));
    for i in (0..ts.len().min(close.len())).rev() {
        let date = ist_date_of_epoch_sec(Some(&ts[i]))?;
        if date.as_str() < today {
            if let Some(c) = close[i].as_f64().filter(|c| c.is_finite() && *c > 0.0) {
                return Some(c);
            }
        }
    }
    None
}

/// `shapeIndexQuote(symbol, securityId, row, prevClose)`: change stays null when the previous
/// close is unknown (never guessed). `None` when there is no positive last price.
pub fn shape_index_quote(
    symbol: &str,
    security_id: i64,
    row: Option<&Value>,
    prev_close: Option<f64>,
) -> Option<Value> {
    let ltp = js::number_of(get(row, "last_price"));
    if !ltp.is_finite() || ltp <= 0.0 {
        return None;
    }
    let o = or(get(row, "ohlc"), None);
    let field = |k: &str| {
        let n = js::number_of(get(o, k));
        if n != 0.0 && !n.is_nan() {
            js::num(n)
        } else {
            Value::Null
        }
    };
    let pc = prev_close.filter(|p| p.is_finite() && *p > 0.0);
    let (change, pct) = match pc {
        Some(pc) => (
            js::num(js::round((ltp - pc) * 100.0) / 100.0),
            js::num(js::round(((ltp - pc) / pc) * 10_000.0) / 100.0),
        ),
        None => (Value::Null, Value::Null),
    };
    Some(json!({
        "symbol": symbol,
        "securityId": security_id,
        "ltp": js::num(ltp),
        "open": field("open"),
        "high": field("high"),
        "low": field("low"),
        "prevClose": pc.map_or(Value::Null, js::num),
        "change": change,
        "changePercent": pct,
    }))
}

/// The scrip-master CSV as `{ instruments, count }` (the parsing half of `instrumentMaster`).
pub fn parse_scrip_master(text: &str) -> Value {
    let mut rows = parse_csv(text);
    let header: Vec<String> = if rows.is_empty() {
        Vec::new()
    } else {
        rows.remove(0)
            .iter()
            .map(|h| js::trim(h).to_string())
            .collect()
    };
    let col = |name: &str| header.iter().position(|h| h == name);
    let (exch, seg, id, instr, ts, lot, cs, exp, strike, opt) = (
        col("SEM_EXM_EXCH_ID"),
        col("SEM_SEGMENT"),
        col("SEM_SMST_SECURITY_ID"),
        col("SEM_INSTRUMENT_NAME"),
        col("SEM_TRADING_SYMBOL"),
        col("SEM_LOT_UNITS"),
        col("SEM_CUSTOM_SYMBOL"),
        col("SEM_EXPIRY_DATE"),
        col("SEM_STRIKE_PRICE"),
        col("SEM_OPTION_TYPE"),
    );
    let mut instruments = Vec::new();
    for c in &rows {
        // `c[i]` (undefined when the column is missing or the row is short).
        let cell = |i: Option<usize>| i.and_then(|i| c.get(i)).map(String::as_str);
        let trimmed_or_undefined = |i| cell(i).map_or("undefined", js::trim);
        let segment = match (trimmed_or_undefined(exch), trimmed_or_undefined(seg)) {
            ("NSE", "E") => "NSE_EQ",
            ("NSE", "D") => "NSE_FNO",
            ("NSE", "I") | ("BSE", "I") => "IDX_I",
            ("BSE", "D") => "BSE_FNO",
            _ => continue,
        };
        // `(c[i] || "").trim()` and `c[i]?.trim() || ""` are the same for strings.
        let text_of = |i| js::trim(cell(i).unwrap_or("")).to_string();
        let trading_symbol = text_of(ts);
        let custom_symbol = text_of(cs);
        let expiry = first10(&text_of(exp)).to_string();
        let strike_price = to_num(cell(strike).map(|s| json!(s)).as_ref());
        let option_type = text_of(opt);
        let symbol = [
            custom_symbol.split(' ').next().unwrap_or(""),
            trading_symbol.split('-').next().unwrap_or(""),
        ]
        .into_iter()
        .find(|s| !s.is_empty())
        .unwrap_or(&trading_symbol)
        .to_string();
        let lot_num = to_num(cell(lot).map(|s| json!(s)).as_ref());
        let lot_size = js::round(if lot_num == 0.0 || lot_num.is_nan() {
            1.0
        } else {
            lot_num
        })
        .max(1.0);
        let mut m = Map::new();
        m.insert("securityId".into(), json!(text_of(id)));
        m.insert("symbol".into(), json!(symbol));
        m.insert("tradingSymbol".into(), json!(trading_symbol));
        m.insert("exchangeSegment".into(), json!(segment));
        m.insert("instrumentType".into(), json!(text_of(instr)));
        m.insert("lotSize".into(), js::num(lot_size));
        if !expiry.is_empty() && !expiry.starts_with("0001") {
            m.insert("expiryDate".into(), json!(expiry));
        }
        if strike_price > 0.0 {
            m.insert("strikePrice".into(), js::num(strike_price));
        }
        if !option_type.is_empty() && option_type != "XX" {
            m.insert("optionType".into(), json!(option_type));
        }
        instruments.push(Value::Object(m));
    }
    let count = instruments.len();
    json!({ "instruments": instruments, "count": count })
}

impl AppState {
    /// `dhanFetch(path, body, creds, { queue })`: POST to the Dhan API through its rate queue
    /// (option chain: 1 per 3 s, depth 8; everything else: 250 ms, depth 80; 20 s max wait). A 429
    /// backs off per endpoint family and credential pair. Dhan's own `status: "failure"` /
    /// `errorCode` answers become `Dhan: <message>` errors.
    pub async fn dhan_fetch(
        &self,
        path: &str,
        body: Value,
        creds: &Creds,
        option_chain_queue: bool,
    ) -> Result<Value> {
        self.dhan_fetch_with(path, body, creds, option_chain_queue, Priority::Focus, None)
            .await
    }

    /// `dhanFetch(…, { priority, jobKey })`: the same, in a given queue lane, with a key that
    /// `promote` can find.
    pub async fn dhan_fetch_with(
        &self,
        path: &str,
        body: Value,
        creds: &Creds,
        option_chain_queue: bool,
        priority: Priority,
        job_key: Option<String>,
    ) -> Result<Value> {
        let block_key = format!(
            "dhan:{}:{}",
            if option_chain_queue { "oc" } else { "api" },
            cred_tag(Some(creds))
        );
        let queue = if option_chain_queue {
            &self.q_dhan_oc
        } else {
            &self.q_dhan
        };
        let url = format!("{}{path}", self.upstreams.dhan_base);
        queue
            .schedule_with(
                async {
                    let headers = [
                        ("Content-Type", "application/json".to_string()),
                        ("Accept", "application/json".to_string()),
                        ("access-token", creds.access_token.clone()),
                        ("client-id", creds.client_id.clone()),
                    ];
                    let res = self
                        .upstream_send(
                            "dhan",
                            &url,
                            &headers,
                            Some(js::to_json(&body)),
                            15_000,
                            &block_key,
                        )
                        .await?;
                    let json = parse_json_text(&js::decode_text(&res.body))?;
                    let j = Some(&json);
                    if get(j, "status").and_then(Value::as_str) == Some("failure")
                        || truthy(get(j, "errorCode"))
                    {
                        let why = or(
                            or(get(j, "errorMessage"), get(j, "remarks")),
                            get(j, "errorCode"),
                        );
                        let why = if truthy(why) {
                            js::to_string(why)
                        } else {
                            "request failed".to_string()
                        };
                        let err = ProxyError::upstream(
                            "dhan",
                            400,
                            format!("Dhan: {}", js::truncate(&why, 160)),
                        );
                        self.health.mark_failure("dhan", &err, "dhan");
                        return Err(err);
                    }
                    self.health.mark_success("dhan");
                    Ok(json)
                },
                priority,
                job_key,
            )
            .await
    }

    /// `dhanExpiryList(symbol, creds)`: `{ status: "success", data: [iso…] }`, cached 5 minutes and
    /// saved as last-good when not empty.
    pub async fn dhan_expiry_list(self: &Arc<Self>, symbol: &str, creds: &Creds) -> Result<Value> {
        let Some(scrip) = underlying(symbol) else {
            let names: Vec<&str> = UNDERLYING_MAP.iter().map(|(s, _)| *s).collect();
            return Err(ProxyError::Input(format!(
                "Unsupported symbol for Dhan: {symbol}. Supported: {}",
                names.join(", ")
            )));
        };
        let tag = cred_tag(Some(creds));
        let key = format!("dhan:expiry:{tag}:{symbol}");
        if let Some(hit) = self.cache.get(&key) {
            return Ok(hit);
        }
        let (st, c, k, symbol) = (self.clone(), creds.clone(), key.clone(), symbol.to_string());
        self.inflight
            .run(&key, move || async move {
                let json = st
                    .dhan_fetch(
                        "/optionchain/expirylist",
                        json!({ "UnderlyingScrip": scrip, "UnderlyingSeg": "IDX_I" }),
                        &c,
                        false,
                    )
                    .await?;
                let mut list: Vec<String> = match get(Some(&json), "data") {
                    Some(Value::Array(a)) => a
                        .iter()
                        .map(|x| to_iso_value(Some(x)))
                        .filter(|s| !s.is_empty())
                        .collect(),
                    _ => Vec::new(),
                };
                list.sort();
                let out = json!({ "status": "success", "data": list });
                if !list.is_empty() {
                    st.cache.set(&k, out.clone(), 300_000);
                    st.last_good.set(
                        &format!("lastgood:dhan:expiry:{tag}:{symbol}"),
                        out.clone(),
                        "dhan",
                    );
                }
                Ok(out)
            })
            .await
    }

    /// `dhanExpiryRank(symbol, tag, exp)`: rank (0 = nearest, from today IST) of an expiry in the
    /// cached or last-good Dhan expiry list; never fetches. Unknown ranks as nearest.
    fn dhan_expiry_rank(&self, symbol: &str, tag: &str, exp: &str) -> usize {
        let list = self
            .cache
            .get(&format!("dhan:expiry:{tag}:{symbol}"))
            .and_then(|v| v.get("data").cloned())
            .or_else(|| {
                self.last_good
                    .get(&format!("lastgood:dhan:expiry:{tag}:{symbol}"))
                    .and_then(|lg| get(Some(&lg.data), "data").cloned())
            });
        let list: Vec<String> = match list {
            Some(Value::Array(a)) => a.iter().map(|x| js::to_string(Some(x))).collect(),
            _ => Vec::new(),
        };
        expiry_rank(exp, &list, &ist_now().iso)
    }

    /// `peekDhanChain(symbol, exp, creds)`: a fresh cached chain, or `None`. Never fetches.
    pub fn peek_dhan_chain(&self, symbol: &str, exp: &str, creds: &Creds) -> Option<Value> {
        self.cache
            .get(&format!("dhan:oc:{}:{symbol}:{exp}", cred_tag(Some(creds))))
    }

    /// `dhanOptionChain(symbol, expiry, creds)` in the focus lane.
    pub async fn dhan_option_chain(
        self: &Arc<Self>,
        symbol: &str,
        expiry: &str,
        creds: &Creds,
    ) -> Result<Value> {
        self.dhan_option_chain_with(symbol, expiry, creds, Priority::Focus)
            .await
    }

    /// `dhanOptionChain(symbol, expiry, creds, { priority })`: nearest expiry when none is given;
    /// cached by expiry rank (3 s / 15 s / 60 s) and saved as last-good. A focus call that joins an
    /// in-flight background fetch promotes its queued job.
    pub async fn dhan_option_chain_with(
        self: &Arc<Self>,
        symbol: &str,
        expiry: &str,
        creds: &Creds,
        priority: Priority,
    ) -> Result<Value> {
        let Some(scrip) = underlying(symbol) else {
            return Err(ProxyError::Input(format!(
                "Unsupported symbol for Dhan: {symbol}"
            )));
        };
        let exp = if expiry.is_empty() {
            let list = self.dhan_expiry_list(symbol, creds).await?;
            match js::idx(get(Some(&list), "data"), 0) {
                Some(e) if truthy(Some(e)) => js::to_string(Some(e)),
                _ => {
                    return Err(ProxyError::upstream(
                        "dhan",
                        404,
                        "Dhan returned no expiries",
                    ))
                }
            }
        } else {
            expiry.to_string()
        };
        let tag = cred_tag(Some(creds));
        let key = format!("dhan:oc:{tag}:{symbol}:{exp}");
        if let Some(hit) = self.cache.get(&key) {
            return Ok(hit);
        }
        if priority == Priority::Focus && self.inflight.has(&key) {
            self.q_dhan_oc.promote(&key);
        }
        let (st, c, k, symbol) = (self.clone(), creds.clone(), key.clone(), symbol.to_string());
        self.inflight
            .run(&key, move || async move {
                let json = st
                    .dhan_fetch_with(
                        "/optionchain",
                        json!({ "UnderlyingScrip": scrip, "UnderlyingSeg": "IDX_I", "Expiry": exp }),
                        &c,
                        true,
                        priority,
                        Some(k.clone()),
                    )
                    .await?;
                let oc = get(get(Some(&json), "data"), "oc");
                let empty = match oc {
                    None => true,
                    Some(v) if !truthy(Some(v)) => true,
                    Some(Value::Object(m)) => m.is_empty(),
                    Some(Value::Array(a)) => a.is_empty(),
                    Some(Value::String(_)) => false,
                    Some(_) => true, // Object.keys(number | true) is []
                };
                if empty {
                    return Err(ProxyError::upstream(
                        "dhan",
                        204,
                        "Dhan returned an empty option chain",
                    ));
                }
                let mut out = Map::new();
                out.insert("status".into(), json!("success"));
                js::set_opt(&mut out, "data", get(Some(&json), "data").cloned());
                out.insert("expiry".into(), json!(exp));
                let out = Value::Object(out);
                let ttl = chain_ttl_for_rank(st.dhan_expiry_rank(&symbol, &tag, &exp));
                st.cache.set(&k, out.clone(), ttl);
                st.last_good.set(
                    &format!("lastgood:dhan:oc:{tag}:{symbol}:{exp}"),
                    out.clone(),
                    "dhan",
                );
                Ok(out)
            })
            .await
    }

    /// `dhanHistorical(...)`: intraday (at most 90 days per request, DH-905) or daily candles.
    async fn dhan_historical(self: &Arc<Self>, req: HistRequest, creds: &Creds) -> Result<Value> {
        let HistRequest {
            sec_id,
            exch_seg,
            instrument,
            interval,
            from_date,
            to_date,
        } = req;
        let is_daily = interval == "D";
        let today = ist_now().iso;
        let mut from = if from_date.is_empty() {
            format!(
                "{}{}",
                add_days_iso(&today, if is_daily { -365 } else { -3 }),
                if is_daily { "" } else { " 09:15" }
            )
        } else {
            from_date
        };
        let to = if to_date.is_empty() {
            format!("{today}{}", if is_daily { "" } else { " 15:30" })
        } else {
            to_date
        };
        if !is_daily {
            let to_iso = first10(&to).to_string();
            if let (Some(a), Some(b)) = (date_parse_days(first10(&from)), date_parse_days(&to_iso))
            {
                if b - a > 89 {
                    from = format!("{} 09:15", add_days_iso(&to_iso, -89));
                }
            }
        }
        let key = format!(
            "dhan:hist:{}:{sec_id}:{exch_seg}:{interval}:{from}:{to}",
            cred_tag(Some(creds))
        );
        if let Some(hit) = self.cache.get(&key) {
            return Ok(hit);
        }
        let (st, c, k) = (self.clone(), creds.clone(), key.clone());
        self.inflight
            .run(&key, move || async move {
                let fix = |s: &str, time: &str| {
                    if is_daily {
                        first10(s).to_string()
                    } else if s.contains(' ') {
                        with_seconds(s)
                    } else {
                        with_seconds(&format!("{s} {time}"))
                    }
                };
                let mut body = Map::new();
                body.insert("securityId".into(), json!(sec_id));
                body.insert("exchangeSegment".into(), json!(exch_seg));
                body.insert("instrument".into(), json!(instrument));
                body.insert("fromDate".into(), json!(fix(&from, "09:15")));
                body.insert("toDate".into(), json!(fix(&to, "15:30")));
                body.insert("oi".into(), json!(exch_seg == "NSE_FNO"));
                if is_daily {
                    body.insert("expiryCode".into(), json!(0));
                } else {
                    body.insert("interval".into(), json!(interval));
                }
                let path = if is_daily {
                    "/charts/historical"
                } else {
                    "/charts/intraday"
                };
                let json = st.dhan_fetch(path, Value::Object(body), &c, false).await?;
                let data = match get(Some(&json), "data") {
                    Some(d @ Value::Object(_)) => d.clone(),
                    _ => json,
                };
                let out = json!({ "status": "success", "source": "dhan", "data": data });
                st.cache
                    .set(&k, out.clone(), if is_daily { 300_000 } else { 60_000 });
                Ok(out)
            })
            .await
    }

    /// `dhanIndexQuotes(creds)`: every index in one `/marketfeed/ohlc` call, plus each index's
    /// previous session close from daily candles (Dhan's `ohlc.close` is today's close after the
    /// bell, so it cannot give the day's change).
    async fn dhan_index_quotes(self: &Arc<Self>, creds: &Creds) -> Result<Value> {
        let ids: Vec<i64> = INDEX_SECURITY_IDS.iter().map(|(_, id)| *id).collect();
        let json = self
            .dhan_fetch("/marketfeed/ohlc", json!({ "IDX_I": ids }), creds, false)
            .await?;
        let rows = or(get(get(Some(&json), "data"), "IDX_I"), None);
        let today = ist_now().iso;
        let mut out = Vec::new();
        for (symbol, id) in INDEX_SECURITY_IDS {
            let prev_close = match self
                .dhan_historical(
                    HistRequest {
                        sec_id: id.to_string(),
                        exch_seg: "IDX_I".into(),
                        instrument: "INDEX".into(),
                        interval: "D".into(),
                        from_date: add_days_iso(&today, -14),
                        to_date: today.clone(),
                    },
                    creds,
                )
                .await
            {
                Ok(hist) => prev_session_close(get(Some(&hist), "data"), &today),
                Err(_) => None, // the quote still shows; only the change is left out
            };
            if let Some(q) = shape_index_quote(symbol, id, get(rows, &id.to_string()), prev_close) {
                out.push(q);
            }
        }
        Ok(
            json!({ "status": "success", "source": "dhan", "asOf": crate::time::now_ms(), "data": out }),
        )
    }

    /// `instrumentMaster()`: the Dhan scrip master, filtered to NSE_EQ / NSE_FNO / IDX_I / BSE_FNO,
    /// cached 1 hour. No credentials needed.
    async fn instrument_master(self: &Arc<Self>) -> Result<Value> {
        let key = "dhan:instruments-master";
        if let Some(hit) = self.cache.get(key) {
            return Ok(hit);
        }
        let st = self.clone();
        self.inflight
            .run(key, move || async move {
                let url = format!(
                    "{}/api-data/api-scrip-master.csv",
                    st.upstreams.dhan_images_base
                );
                let res = st
                    .upstream_fetch(
                        "dhan",
                        &url,
                        &[("User-Agent", UA.to_string())],
                        90_000,
                        "dhan",
                    )
                    .await?;
                let text = js::decode_text(&res.body);
                st.health.mark_success("dhan");
                let out = parse_scrip_master(&text);
                st.cache.set(key, out.clone(), 3_600_000);
                eprintln!("  proxy-rs: instrument master: {} rows", out["count"]);
                Ok(out)
            })
            .await
    }

    /// `handleDhanProxy(params, creds)`: the read-only endpoints. Errors are `InputError`s (→ 400)
    /// and instrument-master failures (→ 500, as in Node); Dhan failures answer 502 or last-good.
    pub async fn handle_dhan_proxy(
        self: &Arc<Self>,
        q: &Query,
        creds: Option<Creds>,
    ) -> Result<(u16, Value)> {
        let endpoint = q.get("endpoint");
        // Answer before touching any cache: cached Dhan data belongs to whoever fetched it.
        let creds = match creds {
            Some(c) => Some(c),
            None if endpoint.is_some_and(|e| CRED_ENDPOINTS.contains(&e)) => {
                return Ok((401, json!({ "status": "error", "reason": NOT_CONFIGURED })));
            }
            None => None,
        };
        let tag = cred_tag(creds.as_ref());
        match endpoint.unwrap_or("") {
            "option-chain" => {
                let c = creds.as_ref().expect("checked above");
                let symbol = v_symbol(q.get("symbol"), Some("NIFTY"))?;
                let expiry = v_expiry(q.get("expiry"))?;
                // ?priority=background (or x-priority: background) for chains not on screen.
                let priority = Priority::parse(q.get("priority"), Priority::Focus);
                match self
                    .dhan_option_chain_with(&symbol, &expiry, c, priority)
                    .await
                {
                    Ok(v) => Ok((200, v)),
                    Err(e) if e.is_input() => Err(e),
                    Err(e) => {
                        let mut lg = if expiry.is_empty() {
                            None
                        } else {
                            self.last_good
                                .get(&format!("lastgood:dhan:oc:{tag}:{symbol}:{expiry}"))
                        };
                        if lg.is_none() && expiry.is_empty() {
                            let exp = self
                                .last_good
                                .get(&format!("lastgood:dhan:expiry:{tag}:{symbol}"))
                                .and_then(|l| js::idx(get(Some(&l.data), "data"), 0).cloned());
                            if let Some(exp) = exp.filter(|e| truthy(Some(e))) {
                                lg = self.last_good.get(&format!(
                                    "lastgood:dhan:oc:{tag}:{symbol}:{}",
                                    js::to_string(Some(&exp))
                                ));
                            }
                        }
                        Ok(match lg {
                            Some(lg) => {
                                let mut body = js::spread(&lg.data);
                                body.insert("stale".into(), json!(true));
                                body.insert("afterHours".into(), json!(true));
                                body.insert("cachedAt".into(), json!(lg.timestamp));
                                body.insert("reason".into(), json!(js::truncate(e.message(), 160)));
                                (200, Value::Object(body))
                            }
                            None => (502, dhan_error_payload(&e)),
                        })
                    }
                }
            }
            "expiry-list" => {
                let c = creds.as_ref().expect("checked above");
                let symbol = v_symbol(q.get("symbol"), Some("NIFTY"))?;
                match self.dhan_expiry_list(&symbol, c).await {
                    Ok(v) => Ok((200, v)),
                    Err(e) if e.is_input() => Err(e),
                    Err(e) => Ok(
                        match self
                            .last_good
                            .get(&format!("lastgood:dhan:expiry:{tag}:{symbol}"))
                        {
                            Some(lg) => {
                                let mut body = js::spread(&lg.data);
                                body.insert("stale".into(), json!(true));
                                body.insert("cachedAt".into(), json!(lg.timestamp));
                                (200, Value::Object(body))
                            }
                            None => (502, dhan_error_payload(&e)),
                        },
                    ),
                }
            }
            "ltp" => {
                let c = creds.expect("checked above");
                let symbol = v_symbol(q.get("symbol"), Some("NIFTY"))?;
                let Some(sec_id) = index_security_id(&symbol) else {
                    return Err(ProxyError::Input(format!("Unknown index: {symbol}")));
                };
                let key = format!("dhan:ltp:{tag}:{symbol}");
                if let Some(hit) = self.cache.get(&key) {
                    return Ok((200, hit));
                }
                let st = self.clone();
                let r = self
                    .inflight
                    .run(&key, move || async move {
                        st.dhan_fetch("/marketfeed/ltp", json!({ "IDX_I": [sec_id] }), &c, false)
                            .await
                    })
                    .await;
                Ok(match r {
                    Ok(v) => {
                        self.cache.set(&key, v.clone(), 2000);
                        (200, v)
                    }
                    Err(e) => (502, dhan_error_payload(&e)),
                })
            }
            "index-quotes" => {
                let c = creds.expect("checked above");
                let key = format!("dhan:index-quotes:{tag}");
                if let Some(hit) = self.cache.get(&key) {
                    return Ok((200, hit));
                }
                let st = self.clone();
                let r = self
                    .inflight
                    .run(&key, move || async move { st.dhan_index_quotes(&c).await })
                    .await;
                let lg_key = format!("lastgood:{key}");
                Ok(match r {
                    Ok(v) => {
                        self.cache.set(&key, v.clone(), 3000);
                        self.last_good.set(&lg_key, v.clone(), "dhan");
                        (200, v)
                    }
                    Err(e) => match self.last_good.get(&lg_key) {
                        Some(lg) => {
                            let mut body = js::spread(&lg.data);
                            body.insert("stale".into(), json!(true));
                            body.insert("cachedAt".into(), json!(lg.timestamp));
                            (200, Value::Object(body))
                        }
                        None => (502, dhan_error_payload(&e)),
                    },
                })
            }
            "instruments" => Ok((200, self.instrument_master().await?)),
            "historical" => {
                let c = creds.as_ref().expect("checked above");
                let sec_id = q.get("securityId").unwrap_or("").to_string();
                if sec_id.is_empty()
                    || sec_id.len() > 10
                    || !sec_id.bytes().all(|b| b.is_ascii_digit())
                {
                    return Err(ProxyError::Input("Invalid securityId".into()));
                }
                let exch_seg = v_enum(q.get("exchangeSegment"), &SEGMENTS, "IDX_I", "exchangeSegment")?;
                let instrument = v_enum(q.get("instrument"), &INSTRUMENTS, "INDEX", "instrument")?;
                let interval = v_enum(q.get("interval"), &INTERVALS, "5", "interval")?;
                let from = v_date_time(q.get("fromDate"))?;
                let to = v_date_time(q.get("toDate"))?;
                Ok(
                    match self
                        .dhan_historical(
                            HistRequest {
                                sec_id,
                                exch_seg,
                                instrument,
                                interval,
                                from_date: from,
                                to_date: to,
                            },
                            c,
                        )
                        .await
                    {
                        Ok(v) => (200, v),
                        Err(e) => (502, dhan_error_payload(&e)),
                    },
                )
            }
            _ => Err(ProxyError::Input(
                "Unknown endpoint. Use: option-chain, expiry-list, ltp, index-quotes, instruments, historical"
                    .into(),
            )),
        }
    }

    /// `/api/test-connection`: one expiry-list call with the caller's keys. Always 200.
    pub async fn test_connection(&self, creds: Result<Option<Creds>>) -> Value {
        let c = match creds {
            Err(e) => {
                return json!({ "status": "error", "message": js::truncate(e.message(), 200) })
            }
            Ok(None) => {
                return json!({ "status": "error", "message": "No Dhan keys. Add them in Broker settings or .env." })
            }
            Ok(Some(c)) => c,
        };
        match self
            .dhan_fetch(
                "/optionchain/expirylist",
                json!({ "UnderlyingScrip": 13, "UnderlyingSeg": "IDX_I" }),
                &c,
                false,
            )
            .await
        {
            Ok(result) => {
                // `(result?.data || []).length`
                let n = match or(get(Some(&result), "data"), None) {
                    None => "0".to_string(),
                    Some(Value::Array(a)) => a.len().to_string(),
                    Some(Value::String(s)) => js::utf16_len(s).to_string(),
                    Some(_) => "undefined".to_string(),
                };
                json!({ "status": "success", "message": format!("Dhan API connected ({n} NIFTY expiries)") })
            }
            Err(e) => json!({ "status": "error", "message": js::truncate(e.message(), 200) }),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env(id: &str, token: &str) -> DhanCredentials {
        DhanCredentials {
            client_id: id.into(),
            access_token: token.into(),
        }
    }

    const TOKEN: &str = "fake.unit.test.token-0001";

    #[test]
    fn credential_policy() {
        let none = DhanCredentials::default();
        let owner = env("OWNER01", "fake.owner.env.token-0001");
        // Header keys work for anyone.
        let c = request_creds("HDR01", TOKEN, false, &owner)
            .unwrap()
            .unwrap();
        assert_eq!(
            (c.client_id.as_str(), c.access_token.as_str()),
            ("HDR01", TOKEN)
        );
        // Env keys only for trusted peers.
        assert!(request_creds("", "", false, &owner).unwrap().is_none());
        assert!(request_creds("HDR01", "", false, &owner).unwrap().is_none());
        let c = request_creds("", "", true, &owner).unwrap().unwrap();
        assert_eq!(c.client_id, "OWNER01");
        // A trusted peer can mix a header half with an env half (as in Node).
        let c = request_creds("HDR01", "", true, &owner).unwrap().unwrap();
        assert_eq!(
            (c.client_id.as_str(), c.access_token.as_str()),
            ("HDR01", "fake.owner.env.token-0001")
        );
        assert!(request_creds("", "", true, &none).unwrap().is_none());
        // Malformed keys are a 400, never a silent fallback.
        let e = request_creds("x", TOKEN, false, &none).err().unwrap();
        assert_eq!(e.message(), "Dhan credentials have an invalid format");
        assert!(e.is_input());
        assert!(request_creds("HDR01", "short", false, &none).is_err());
        assert!(request_creds("HDR01", "has space in the token value", false, &none).is_err());
        assert!(env_creds(&env("x", TOKEN)).is_none());
        assert!(env_creds(&owner).is_some());
    }

    #[test]
    fn cred_tags_match_node() {
        // node -e 'console.log(require("crypto").createHash("sha256").update("ABC123:fake.unit.test.token-0001").digest("hex").slice(0,12))'
        let c = Creds {
            client_id: "ABC123".into(),
            access_token: TOKEN.into(),
        };
        assert_eq!(cred_tag(Some(&c)), "40ef12b71c0e");
        assert_eq!(cred_tag(None), "");
    }

    #[test]
    fn date_times() {
        assert_eq!(v_date_time(None).unwrap(), "");
        assert_eq!(v_date_time(Some(" 2025-10-21 ")).unwrap(), "2025-10-21");
        assert_eq!(
            v_date_time(Some("2025-10-21 09:15")).unwrap(),
            "2025-10-21 09:15"
        );
        assert_eq!(
            v_date_time(Some("2025-10-21 09:15:30")).unwrap(),
            "2025-10-21 09:15:30"
        );
        for bad in [
            "2025-10-21T09:15",
            "21-10-2025",
            "2025-10-21 9:15",
            "2025-10-21 09:15:3",
        ] {
            assert!(v_date_time(Some(bad)).is_err(), "{bad}");
        }
        assert_eq!(
            date_parse_days("2025-02-30"),
            Some(days_from_civil(2025, 3, 2))
        );
        assert_eq!(date_parse_days("2025-13-01"), None);
        assert_eq!(date_parse_days("2025-02-32"), None);
    }

    #[test]
    fn index_quote_helpers() {
        // 2025-10-20 and 2025-10-21 IST midnight, as Dhan stamps daily candles.
        let (d20, d21) = (1_760_898_600i64, 1_760_985_000i64);
        assert_eq!(
            ist_date_of_epoch_sec(Some(&json!(d21))).unwrap(),
            "2025-10-21"
        );
        assert_eq!(ist_date_of_epoch_sec(Some(&json!("x"))), None);
        let candles = json!({ "timestamp": [d20, d21], "close": [25100.5, 25200] });
        assert_eq!(
            prev_session_close(Some(&candles), "2025-10-21"),
            Some(25100.5)
        );
        assert_eq!(
            prev_session_close(Some(&candles), "2025-10-22"),
            Some(25200.0)
        );
        assert_eq!(prev_session_close(Some(&candles), "2025-10-20"), None);
        let bad = json!({ "timestamp": [d20, "x"], "close": [1, 2] });
        assert_eq!(prev_session_close(Some(&bad), "2025-10-22"), None);
        let row = json!({ "last_price": 25660.25, "ohlc": { "open": 25596.2, "close": 25660.25, "high": 25679.65, "low": 0 } });
        assert_eq!(
            js::to_json(&shape_index_quote("NIFTY", 13, Some(&row), Some(25500.0)).unwrap()),
            r#"{"symbol":"NIFTY","securityId":13,"ltp":25660.25,"open":25596.2,"high":25679.65,"low":null,"prevClose":25500,"change":160.25,"changePercent":0.63}"#
        );
        assert_eq!(
            js::to_json(&shape_index_quote("NIFTY", 13, Some(&row), None).unwrap()),
            r#"{"symbol":"NIFTY","securityId":13,"ltp":25660.25,"open":25596.2,"high":25679.65,"low":null,"prevClose":null,"change":null,"changePercent":null}"#
        );
        assert!(shape_index_quote("NIFTY", 13, Some(&json!({ "last_price": 0 })), None).is_none());
        assert!(shape_index_quote("NIFTY", 13, None, None).is_none());
    }

    #[test]
    fn scrip_master() {
        let csv = "SEM_EXM_EXCH_ID,SEM_SEGMENT,SEM_SMST_SECURITY_ID,SEM_INSTRUMENT_NAME,SEM_TRADING_SYMBOL,SEM_LOT_UNITS,SEM_CUSTOM_SYMBOL,SEM_EXPIRY_DATE,SEM_STRIKE_PRICE,SEM_OPTION_TYPE\n\
NSE,D,35001,OPTIDX,NIFTY-Oct2025-25000-CE,75.0,NIFTY 28 OCT 25000 CALL,2025-10-28 14:30:00,25000.00000,CE\n\
NSE,E,2885,EQUITY,RELIANCE,1.0,Reliance Industries,0001-01-01 00:00:00,-0.01000,XX\n\
NSE,I,13,INDEX,NIFTY,0,,,,\n\
MCX,M,1,FUTCOM,GOLD,1,,,,\n\
BSE,D,8001,OPTIDX,SENSEX-Oct2025-80000-PE,20,,2025-10-30,80000,PE\n";
        assert_eq!(
            js::to_json(&parse_scrip_master(csv)),
            r#"{"instruments":[{"securityId":"35001","symbol":"NIFTY","tradingSymbol":"NIFTY-Oct2025-25000-CE","exchangeSegment":"NSE_FNO","instrumentType":"OPTIDX","lotSize":75,"expiryDate":"2025-10-28","strikePrice":25000,"optionType":"CE"},{"securityId":"2885","symbol":"Reliance","tradingSymbol":"RELIANCE","exchangeSegment":"NSE_EQ","instrumentType":"EQUITY","lotSize":1},{"securityId":"13","symbol":"NIFTY","tradingSymbol":"NIFTY","exchangeSegment":"IDX_I","instrumentType":"INDEX","lotSize":1},{"securityId":"8001","symbol":"SENSEX","tradingSymbol":"SENSEX-Oct2025-80000-PE","exchangeSegment":"BSE_FNO","instrumentType":"OPTIDX","lotSize":20,"expiryDate":"2025-10-30","strikePrice":80000,"optionType":"PE"}],"count":4}"#
        );
    }
}

#[cfg(test)]
mod with_seconds_tests {
    use super::with_seconds;

    #[test]
    fn chain_cache_policy_by_expiry_rank() {
        use super::{chain_last_good_max_age, chain_ttl_for_rank, expiry_rank};
        let list: Vec<String> = ["2026-12-16", "2026-12-23", "2026-12-30", "2027-01-06"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(expiry_rank("2026-12-23", &list, "2026-12-17"), 0);
        assert_eq!(expiry_rank("2026-12-30", &list, "2026-12-17"), 1);
        assert_eq!(expiry_rank("2027-01-06", &list, "2026-12-17"), 2);
        assert_eq!(expiry_rank("2027-03-31", &list, "2026-12-17"), 0);
        assert_eq!(expiry_rank("2026-12-23", &[], ""), 0);
        let ttls: Vec<u64> = [0, 1, 2, 5].into_iter().map(chain_ttl_for_rank).collect();
        assert_eq!(ttls, [3000, 15000, 60000, 60000]);
        assert_eq!(chain_last_good_max_age(true, 18 * 3_600_000), 600_000);
        assert_eq!(
            chain_last_good_max_age(false, 18 * 3_600_000),
            18 * 3_600_000
        );
    }

    #[test]
    fn adds_seconds_only_to_hh_mm() {
        assert_eq!(with_seconds("2026-12-07 09:15"), "2026-12-07 09:15:00");
        assert_eq!(with_seconds("2026-12-07 09:15:30"), "2026-12-07 09:15:30");
        assert_eq!(with_seconds("2026-12-07"), "2026-12-07");
    }
}
