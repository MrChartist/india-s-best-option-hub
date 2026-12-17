//! Recorded option-chain snapshots (ports the "Opt-in server snapshot recorder" section of
//! proxy-server.mjs: `parseRecordConfig`, `chainToSnapshotLine`, `decodeSnapshotLine`,
//! `snapshotFingerprint`, `parseSnapshotQuery`, `istDaysInRange`, `filterSnapshots`,
//! `readRecordedSnapshots`, `snapshotsToCsvText`, `appendSnapshotLine`, `pruneSnapshotFiles`,
//! `isNseHolidayToday`, `recordOnce`, `startRecorder`, `recorderStatus`, `handleSnapshots`).
//!
//! Store: `<record_dir>/<SYMBOL>/<yyyy-mm-dd>.ndjson` (IST day), one line per symbol/expiry/run.
//! Same format as the Node recorder, so either proxy reads the other's files. With
//! `Config::record_dir` unset there is no store: the recorder is off and reads find nothing.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard};
use std::time::Duration;

use regex::Regex;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use crate::dhan::{env_creds, underlying};
use crate::error::{ProxyError, Result};
use crate::js::{self, get, or, to_num, truthy};
use crate::nse::BSE_ONLY;
use crate::state::AppState;
use crate::time::{
    add_days_iso, civil_from_days, is_recording_window, ist_ms, ist_now_at, now_ms, DAY_MS,
    IST_OFFSET_MS,
};
use crate::validate::{v_date, v_expiry, v_int, v_symbol};
use crate::{Query, RecorderConfig};

static SYMBOL_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[A-Z0-9&-]{1,20}$").unwrap());
static ISO_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$").unwrap());
static EPOCH_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[0-9]{10,14}$").unwrap());
static SNAP_TS_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#""ts":([0-9]+)"#).unwrap());
static SNAP_EXPIRY_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#""expiry":"([^"\\]*)""#).unwrap());
static DAY_FILE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^([0-9]{4}-[0-9]{2}-[0-9]{2})\.ndjson$").unwrap());

pub const RECORDER_OFF_REASON: &str =
    "Server recorder is off (set RECORD_SYMBOLS to enable); showing any files already on disk";

/// `SERVER_SNAPSHOT_CSV_HEADER` (same columns as the browser's snapshot CSV export).
pub const CSV_HEADER: &str =
    "time_ist,ts,symbol,expiry,spot,strike,side,ltp,oi,volume,iv,bid,ask,bid_qty,ask_qty";

// ── Settings and state ────────────────────────────────────────────────────────────────────────

/// `num(v, min, max, dflt)` of `parseRecordConfig` for an environment string.
fn env_num(v: Option<&str>, min: i64, max: i64, dflt: i64) -> i64 {
    let Some(v) = v.filter(|s| !s.is_empty()) else {
        return dflt;
    };
    let n = js::number_from_str(v);
    if !n.is_finite() {
        return dflt;
    }
    (js::round(n.clamp(-1e15, 1e15)) as i64).clamp(min, max)
}

impl RecorderConfig {
    /// `recordSymbols(env)`: the raw `RECORD_SYMBOLS` list to parse. Unset means "NIFTY,SENSEX" when
    /// both Dhan keys are in the environment (the recorder is on by default with Dhan keys) and off
    /// otherwise; "off", "none", "0" or "false" turn it off.
    pub fn symbols_from_env(raw: Option<&str>, has_dhan_env: bool) -> String {
        match raw {
            None if has_dhan_env => "NIFTY,SENSEX".to_string(),
            None => String::new(),
            Some(v)
                if matches!(
                    v.trim().to_ascii_lowercase().as_str(),
                    "off" | "none" | "0" | "false"
                ) =>
            {
                String::new()
            }
            Some(v) => v.to_string(),
        }
    }

    /// `parseRecordConfig(env)` from the raw `RECORD_SYMBOLS`, `RECORD_INTERVAL_SEC`,
    /// `RECORD_EXPIRIES` and `RECORD_RETENTION_DAYS` values.
    pub fn from_env_values(
        symbols: &str,
        interval_sec: Option<&str>,
        expiries: Option<&str>,
        retention_days: Option<&str>,
    ) -> Self {
        Self {
            symbols: symbols.split(',').map(str::to_string).collect(),
            interval_sec: env_num(interval_sec, 60, 180, 60),
            expiries: env_num(expiries, 1, 3, 1),
            retention_days: env_num(retention_days, 1, 365, 30),
        }
    }
}

/// `recorderState.config`: normalised settings plus the store directory.
#[derive(Debug, Clone)]
pub struct RecorderSettings {
    pub enabled: bool,
    pub symbols: Vec<String>,
    pub interval_sec: i64,
    pub expiries: i64,
    pub retention_days: i64,
    pub dir: Option<PathBuf>,
}

impl RecorderSettings {
    pub fn new(cfg: &RecorderConfig, dir: Option<PathBuf>) -> Self {
        let mut symbols: Vec<String> = Vec::new();
        for s in cfg.symbols.iter().flat_map(|s| s.split(',')) {
            let s = js::trim(s).to_uppercase();
            if SYMBOL_RE.is_match(&s) && !symbols.contains(&s) {
                symbols.push(s);
            }
        }
        symbols.truncate(10);
        Self {
            enabled: !symbols.is_empty() && dir.is_some(),
            symbols,
            interval_sec: cfg.interval_sec.clamp(60, 180),
            expiries: cfg.expiries.clamp(1, 3),
            retention_days: cfg.retention_days.clamp(1, 365),
            dir,
        }
    }
}

#[derive(Default)]
struct RecInner {
    running: bool,
    last_run_at: Option<i64>,
    last_write_at: Option<i64>,
    last_error: Option<String>,
    writes: u64,
    skipped_same: u64,
    pruned_on: String,
    last_fingerprint: HashMap<String, String>,
}

/// The mutable half of `recorderState` plus `lastFingerprint`.
#[derive(Default)]
pub struct RecorderState(Mutex<RecInner>);

impl RecorderState {
    fn lock(&self) -> MutexGuard<'_, RecInner> {
        self.0.lock().unwrap_or_else(|p| p.into_inner())
    }
}

impl AppState {
    /// `recorderStatus()`.
    pub fn recorder_status(&self) -> Value {
        let c = &self.recorder_cfg;
        let s = self.recorder.lock();
        json!({
            "enabled": c.enabled,
            "running": s.running,
            "symbols": c.symbols,
            "intervalSec": c.interval_sec,
            "expiries": c.expiries,
            "retentionDays": c.retention_days,
            "inWindow": is_recording_window(now_ms()),
            "lastRunAt": s.last_run_at,
            "lastWriteAt": s.last_write_at,
            "writes": s.writes,
            "skippedSame": s.skipped_same,
            "lastError": s.last_error,
        })
    }
}

// ── Line format ───────────────────────────────────────────────────────────────────────────────

/// `qtyOrNull(v)`: `null` unless `Number(v)` is finite, then `toNum(v)`.
fn qty_or_null(v: Option<&Value>) -> Value {
    if matches!(v, None | Some(Value::Null)) || !js::number_of(v).is_finite() {
        Value::Null
    } else {
        js::num(to_num(v))
    }
}

/// `chainToSnapshotLine({ ts, symbol, expiry, spot, source, chain })`. Rows are compact tuples
/// `[strike, side (0 = CE, 1 = PE), ltp, oi, volume, iv%, bid, ask, bidQty|null, askQty|null]`;
/// legs with no price, OI, volume or quote are left out.
pub fn chain_to_snapshot_line(
    ts: i64,
    symbol: &str,
    expiry: &str,
    spot: f64,
    source: &str,
    chain: &[Value],
) -> Value {
    let mut sorted: Vec<&Value> = chain
        .iter()
        .filter(|r| truthy(Some(r)) && to_num(get(Some(r), "strikePrice")) > 0.0)
        .collect();
    sorted.sort_by(|a, b| {
        let (x, y) = (to_num(a.get("strikePrice")), to_num(b.get("strikePrice")));
        x.partial_cmp(&y).unwrap_or(std::cmp::Ordering::Equal)
    });
    let mut rows = Vec::new();
    for r in sorted {
        for (side, key) in [(0, "ce"), (1, "pe")] {
            let leg = get(Some(r), key);
            if !truthy(leg) {
                continue;
            }
            let ltp = js::n2(get(leg, "ltp"));
            let oi = to_num(get(leg, "oi"));
            let vol = to_num(get(leg, "volume"));
            let bid = js::n2(get(leg, "bidPrice"));
            let ask = js::n2(get(leg, "askPrice"));
            if ltp <= 0.0 && oi <= 0.0 && vol <= 0.0 && bid <= 0.0 && ask <= 0.0 {
                continue;
            }
            rows.push(json!([
                js::num(to_num(get(Some(r), "strikePrice"))),
                side,
                js::num(ltp),
                js::num(oi),
                js::num(vol),
                js::num(js::n2(get(leg, "iv"))),
                js::num(bid),
                js::num(ask),
                qty_or_null(get(leg, "bidQty")),
                qty_or_null(get(leg, "askQty")),
            ]));
        }
    }
    let source = if source.is_empty() { "unknown" } else { source };
    json!({ "v": 1, "ts": ts, "symbol": symbol, "expiry": expiry, "spot": js::num(js::n2(Some(&js::num(spot)))), "source": source, "rows": rows })
}

/// `decodeSnapshotLine(text)`: the browser `ChainSnapshot` shape, or `None` when malformed.
pub fn decode_snapshot_line(text: &str) -> Option<Value> {
    let o: Value = serde_json::from_str(text).ok()?;
    if o.get("v").and_then(Value::as_f64) != Some(1.0) {
        return None;
    }
    let ts = match o.get("ts") {
        Some(Value::Number(n)) => n.as_f64().filter(|f| f.is_finite())?,
        _ => return None,
    };
    let symbol = o.get("symbol")?.as_str()?;
    let expiry = o.get("expiry")?.as_str()?;
    let raw_rows = o.get("rows")?.as_array()?;
    let mut rows = Vec::new();
    for t in raw_rows {
        let Some(t) = t.as_array() else { continue };
        if t.len() < 8 || to_num(t.first()) <= 0.0 {
            continue;
        }
        let n = |i: usize| js::num(to_num(t.get(i)));
        let mut row = Map::new();
        row.insert("strike".into(), n(0));
        let side = if t[1].as_f64() == Some(1.0) {
            "PE"
        } else {
            "CE"
        };
        row.insert("side".into(), json!(side));
        for (k, i) in [
            ("ltp", 2),
            ("oi", 3),
            ("vol", 4),
            ("iv", 5),
            ("bid", 6),
            ("ask", 7),
        ] {
            row.insert(k.into(), n(i));
        }
        if t.get(8).is_some_and(|v| !v.is_null()) {
            row.insert("bidQty".into(), n(8));
        }
        if t.get(9).is_some_and(|v| !v.is_null()) {
            row.insert("askQty".into(), n(9));
        }
        rows.push(Value::Object(row));
    }
    let source = or(o.get("source"), None)
        .cloned()
        .unwrap_or_else(|| json!("unknown"));
    Some(json!({
        "id": format!("{symbol}|{expiry}|{}", js::number_to_string(ts)),
        "symbol": symbol,
        "expiry": expiry,
        "ts": o["ts"],
        "spot": js::num(to_num(o.get("spot"))),
        "source": source,
        "rows": rows,
    }))
}

/// `snapshotFingerprint(line)`: identical consecutive chains are not written twice. (Only ever
/// compared within this process, so the hash need not match Node's sha1.)
fn snapshot_fingerprint(line: &Value) -> String {
    let mut h = Sha256::new();
    h.update(js::to_string(line.get("spot")).as_bytes());
    for r in line["rows"].as_array().map(Vec::as_slice).unwrap_or(&[]) {
        let p = |i: usize| js::to_string(r.get(i));
        h.update(format!("{},{},{},{},{};", p(0), p(1), p(2), p(3), p(4)).as_bytes());
    }
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

/// `snapshotFileFor(dir, symbol, dateIso)`.
fn snapshot_file_for(dir: &Path, symbol: &str, date_iso: &str) -> PathBuf {
    dir.join(symbol).join(format!("{date_iso}.ndjson"))
}

// ── Query ─────────────────────────────────────────────────────────────────────────────────────

/// `istIsoOf(ms)`.
fn ist_iso_of(ms: i64) -> String {
    ist_now_at(ms).iso
}

/// `istStartOf(iso)`.
fn ist_start_of(iso: &str) -> i64 {
    ist_ms(iso, 0, 0, 0)
}

/// `istStamp(ts)`: "yyyy-mm-dd HH:MM:SS" in IST.
fn ist_stamp(ts: f64) -> String {
    let t = ts.trunc() as i64 + IST_OFFSET_MS;
    let ms = t.rem_euclid(DAY_MS);
    let (y, m, d) = civil_from_days(t.div_euclid(DAY_MS));
    format!(
        "{y:04}-{m:02}-{d:02} {:02}:{:02}:{:02}",
        ms / 3_600_000,
        (ms / 60_000) % 60,
        (ms / 1000) % 60
    )
}

/// Validated `/api/x/snapshots` parameters (`parseSnapshotQuery`).
#[derive(Debug, Clone)]
pub struct SnapQuery {
    pub symbol: String,
    pub expiry: String,
    pub from: i64,
    pub to: i64,
    pub limit: usize,
    pub strike: Option<f64>,
    pub side: Option<String>,
}

/// `parseSnapshotQuery(params, now)`: from/to accept epoch ms or yyyy-mm-dd (IST days).
pub fn parse_snapshot_query(q: &Query, now: i64) -> Result<SnapQuery> {
    let symbol = v_symbol(q.get("symbol"), None)?;
    let expiry = v_expiry(q.get("expiry"))?;
    let time = |v: Option<&str>, end_of_day: bool| -> Result<Option<i64>> {
        let Some(v) = v.filter(|s| !s.is_empty()) else {
            return Ok(None);
        };
        let s = js::trim(v);
        if ISO_RE.is_match(s) {
            let iso = v_date(Some(s))?;
            return Ok(Some(
                ist_start_of(&iso) + if end_of_day { DAY_MS - 1 } else { 0 },
            ));
        }
        if !EPOCH_RE.is_match(s) {
            return Err(ProxyError::Input(
                "from/to must be epoch milliseconds or yyyy-mm-dd".into(),
            ));
        }
        Ok(Some(s.parse().unwrap_or(0)))
    };
    let to = time(q.get("to"), true)?.unwrap_or(now);
    let from = match time(q.get("from"), false)? {
        Some(f) => f,
        None => ist_start_of(&ist_iso_of(to)),
    };
    if from > to {
        return Err(ProxyError::Input("from must be before to".into()));
    }
    if to - from > 31 * DAY_MS {
        return Err(ProxyError::Input("Range too long (31 days at most)".into()));
    }
    let limit = v_int(q.get("limit"), 1, 5000, 2000)? as usize;
    let strike = match q.get("strike").filter(|s| !s.is_empty()) {
        None => None,
        Some(raw) => {
            let n = js::number_from_str(raw);
            if !(n.is_finite() && n > 0.0 && n < 1e7) {
                return Err(ProxyError::Input("Invalid strike".into()));
            }
            Some(n)
        }
    };
    let side = match q.get("type").filter(|s| !s.is_empty()) {
        None => None,
        Some(raw) => {
            let t = raw.to_uppercase();
            if t != "CE" && t != "PE" {
                return Err(ProxyError::Input("type must be CE or PE".into()));
            }
            Some(t)
        }
    };
    Ok(SnapQuery {
        symbol,
        expiry,
        from,
        to,
        limit,
        strike,
        side,
    })
}

/// `istDaysInRange(from, to)`: IST dates touched by [from, to], oldest first (at most 40).
pub fn ist_days_in_range(from: i64, to: i64) -> Vec<String> {
    let mut out = Vec::new();
    let last = ist_iso_of(to);
    let mut d = ist_iso_of(from);
    while d <= last && out.len() < 40 {
        out.push(d.clone());
        d = add_days_iso(&d, 1);
    }
    out
}

fn ts_of(s: &Value) -> f64 {
    s["ts"].as_f64().unwrap_or(f64::NAN)
}

/// `filterSnapshots(snaps, q)`: expiry, time and row filters; oldest first.
pub fn filter_snapshots(snaps: Vec<Value>, q: &SnapQuery) -> Vec<Value> {
    let mut out = Vec::new();
    for mut s in snaps {
        let ts = ts_of(&s);
        if ts < q.from as f64 || ts > q.to as f64 {
            continue;
        }
        if !q.expiry.is_empty() && s["expiry"].as_str() != Some(q.expiry.as_str()) {
            continue;
        }
        if q.strike.is_some() || q.side.is_some() {
            if let Some(rows) = s.get_mut("rows").and_then(Value::as_array_mut) {
                rows.retain(|r| {
                    q.strike.is_none_or(|k| r["strike"].as_f64() == Some(k))
                        && q.side
                            .as_deref()
                            .is_none_or(|t| r["side"].as_str() == Some(t))
                });
            }
        }
        if js::length(s.get("rows")) == 0 {
            continue;
        }
        out.push(s);
    }
    out.sort_by(|a, b| {
        ts_of(a)
            .partial_cmp(&ts_of(b))
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    out
}

/// `snapshotLineMayMatch(line, q)`: cheap pre-check before a full decode.
fn line_may_match(line: &str, q: &SnapQuery) -> bool {
    if let Some(m) = SNAP_TS_RE.captures(line) {
        let n: f64 = m[1].parse().unwrap_or(f64::NAN);
        if n < q.from as f64 || n > q.to as f64 {
            return false;
        }
    }
    if !q.expiry.is_empty() {
        if let Some(m) = SNAP_EXPIRY_RE.captures(line) {
            if &m[1] != q.expiry.as_str() {
                return false;
            }
        }
    }
    true
}

/// `readRecordedSnapshots(dir, q)`: day files oldest first, stopping once `limit + 1` matches are
/// in hand. Missing or unreadable files are skipped. Returns (snapshots, truncated).
pub fn read_recorded_snapshots(dir: &Path, q: &SnapQuery) -> (Vec<Value>, bool) {
    let mut matches = Vec::new();
    'outer: for day in ist_days_in_range(q.from, q.to) {
        let Ok(bytes) = std::fs::read(snapshot_file_for(dir, &q.symbol, &day)) else {
            continue;
        };
        // readline: "\r\n", "\n" and a lone "\r" all end a line.
        let text = String::from_utf8_lossy(&bytes).replace("\r\n", "\n");
        for line in text.split(['\n', '\r']) {
            if js::trim(line).is_empty() || !line_may_match(line, q) {
                continue;
            }
            let Some(s) = decode_snapshot_line(line) else {
                continue;
            };
            if let Some(kept) = filter_snapshots(vec![s], q).pop() {
                matches.push(kept);
                if matches.len() > q.limit {
                    break 'outer;
                }
            }
        }
    }
    let mut filtered = filter_snapshots(matches, q);
    let truncated = filtered.len() > q.limit;
    filtered.truncate(q.limit);
    (filtered, truncated)
}

/// `csvCell(v)`.
fn csv_cell(v: Option<&Value>) -> String {
    let s = match v {
        None | Some(Value::Null) => return String::new(),
        Some(Value::Number(n)) if !n.as_f64().is_some_and(f64::is_finite) => return String::new(),
        other => js::to_string(other),
    };
    if s.contains(['"', ',', '\n']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s
    }
}

/// `snapshotsToCsvText(snaps)`.
pub fn snapshots_to_csv_text(snaps: &[Value]) -> String {
    let mut lines = vec![CSV_HEADER.to_string()];
    for s in snaps {
        let t = json!(ist_stamp(ts_of(s)));
        for r in s["rows"].as_array().map(Vec::as_slice).unwrap_or(&[]) {
            let cells = [
                Some(&t),
                s.get("ts"),
                s.get("symbol"),
                s.get("expiry"),
                s.get("spot"),
                r.get("strike"),
                r.get("side"),
                r.get("ltp"),
                r.get("oi"),
                r.get("vol"),
                r.get("iv"),
                r.get("bid"),
                r.get("ask"),
                r.get("bidQty"),
                r.get("askQty"),
            ];
            lines.push(
                cells
                    .iter()
                    .map(|c| csv_cell(*c))
                    .collect::<Vec<_>>()
                    .join(","),
            );
        }
    }
    format!("{}\n", lines.join("\n"))
}

/// `appendSnapshotLine(dir, line)`.
fn append_snapshot_line(dir: &Path, line: &Value) -> std::io::Result<()> {
    use std::io::Write;
    let ts = line["ts"].as_i64().unwrap_or(0);
    let file = snapshot_file_for(dir, line["symbol"].as_str().unwrap_or(""), &ist_iso_of(ts));
    if let Some(parent) = file.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(file)?;
    f.write_all(format!("{}\n", js::to_json(line)).as_bytes())
}

/// `pruneSnapshotFiles(dir, keepDays, now)`: delete day files older than `keep_days`.
pub fn prune_snapshot_files(dir: &Path, keep_days: i64, now: i64) -> usize {
    let cutoff = add_days_iso(&ist_iso_of(now), -keep_days);
    let mut removed = 0;
    let Ok(symbols) = std::fs::read_dir(dir) else {
        return 0;
    };
    for sym in symbols.flatten() {
        let name = sym.file_name().to_string_lossy().into_owned();
        if !SYMBOL_RE.is_match(&name) {
            continue;
        }
        let Ok(files) = std::fs::read_dir(sym.path()) else {
            continue;
        };
        for f in files.flatten() {
            let fname = f.file_name().to_string_lossy().into_owned();
            if let Some(m) = DAY_FILE_RE.captures(&fname) {
                if m[1] < *cutoff && std::fs::remove_file(f.path()).is_ok() {
                    removed += 1;
                }
            }
        }
    }
    removed
}

// ── Routes and the recorder loop ──────────────────────────────────────────────────────────────

/// What `/api/x/snapshots.csv` sends: file name, truncated flag and the CSV text.
pub struct CsvExport {
    pub filename: String,
    pub truncated: bool,
    pub text: String,
}

impl AppState {
    async fn read_snapshots(&self, q: &SnapQuery) -> (Vec<Value>, bool) {
        let Some(dir) = self.recorder_cfg.dir.clone() else {
            return (Vec::new(), false);
        };
        let q = q.clone();
        tokio::task::spawn_blocking(move || read_recorded_snapshots(&dir, &q))
            .await
            .unwrap_or_default()
    }

    /// `handleSnapshots(params)`.
    pub async fn handle_snapshots(&self, params: &Query) -> Result<(u16, Value)> {
        let q = parse_snapshot_query(params, now_ms())?;
        let (snapshots, truncated) = self.read_snapshots(&q).await;
        let as_of = snapshots
            .last()
            .map(|s| s["ts"].clone())
            .unwrap_or_else(|| json!(now_ms()));
        let mut meta = json!({ "source": "cache", "asOf": as_of, "stale": false });
        if !self.recorder_cfg.enabled {
            meta["reason"] = json!(RECORDER_OFF_REASON);
        }
        let expiry = if q.expiry.is_empty() {
            Value::Null
        } else {
            json!(q.expiry)
        };
        Ok((
            200,
            json!({ "data": { "symbol": q.symbol, "expiry": expiry, "from": q.from, "to": q.to, "snapshots": snapshots, "truncated": truncated }, "meta": meta }),
        ))
    }

    /// `/api/x/snapshots.csv`.
    pub async fn snapshots_csv(&self, params: &Query) -> Result<CsvExport> {
        let q = parse_snapshot_query(params, now_ms())?;
        let (snapshots, truncated) = self.read_snapshots(&q).await;
        let filename = format!(
            "{}{}_snapshots_{}.csv",
            q.symbol,
            if q.expiry.is_empty() {
                String::new()
            } else {
                format!("_{}", q.expiry)
            },
            ist_iso_of(q.from)
        );
        Ok(CsvExport {
            filename,
            truncated,
            text: snapshots_to_csv_text(&snapshots),
        })
    }

    /// `isNseHolidayToday()`: false when the holiday list is unreachable.
    async fn is_nse_holiday_today(self: &Arc<Self>, now: i64) -> bool {
        let q = Query::parse(Some("segment=FO"));
        let Some(Ok((_, body))) = self.handle_x("holidays", &q, Ok(None)).await else {
            return false;
        };
        let today = ist_iso_of(now);
        body["data"].as_array().is_some_and(|rows| {
            rows.iter()
                .any(|h| h["date"].as_str() == Some(today.as_str()))
        })
    }

    /// `recordOnce(now)`: one pass over the configured symbols.
    pub async fn record_once(self: &Arc<Self>, now: i64) {
        let cfg = self.recorder_cfg.clone();
        let Some(dir) = cfg.dir.clone() else { return };
        let today = ist_iso_of(now);
        let prune = {
            let mut s = self.recorder.lock();
            s.last_run_at = Some(now);
            let first_today = s.pruned_on != today;
            if first_today {
                s.pruned_on = today.clone();
            }
            first_today
        };
        if prune {
            let (d, keep) = (dir.clone(), cfg.retention_days);
            tokio::task::spawn_blocking(move || prune_snapshot_files(&d, keep, now));
        }
        if !is_recording_window(now) || self.is_nse_holiday_today(now).await {
            return;
        }
        let creds = env_creds(&self.dhan_env);
        for symbol in &cfg.symbols {
            let r: Result<bool> = async {
                let mut list: Vec<String> = Vec::new();
                if let Some(c) = creds.as_ref().filter(|_| underlying(symbol).is_some()) {
                    if let Ok(v) = self.dhan_expiry_list(symbol, c).await {
                        list = v["data"]
                            .as_array()
                            .map(|a| a.iter().map(|x| js::to_string(Some(x))).collect())
                            .unwrap_or_default();
                    }
                }
                if list.is_empty() && !BSE_ONLY.contains(&symbol.as_str()) {
                    list = self.nse_expiries(symbol).await?;
                }
                let wanted: Vec<String> = list
                    .into_iter()
                    .filter(|e| *e >= today)
                    .take(cfg.expiries as usize)
                    .collect();
                if wanted.is_empty() {
                    return Ok(false); // `continue`: lastError is left as it was
                }
                let res = self
                    .chain_multi(symbol, &wanted.join(","), creds.as_ref())
                    .await?;
                let source = res.source.unwrap_or("unknown");
                let spot = to_num(res.data.get("spot"));
                for e in res.data["expiries"]
                    .as_array()
                    .map(Vec::as_slice)
                    .unwrap_or(&[])
                {
                    let chain = e["chain"].as_array().map(Vec::as_slice).unwrap_or(&[]);
                    if chain.is_empty() {
                        continue;
                    }
                    let expiry = e["expiry"].as_str().unwrap_or("");
                    let line =
                        chain_to_snapshot_line(now_ms(), symbol, expiry, spot, source, chain);
                    if js::length(line.get("rows")) == 0 {
                        continue;
                    }
                    let key = format!("{symbol}|{expiry}");
                    let fp = snapshot_fingerprint(&line);
                    {
                        let mut s = self.recorder.lock();
                        if s.last_fingerprint.get(&key) == Some(&fp) {
                            s.skipped_same += 1;
                            continue;
                        }
                    }
                    let (d, l) = (dir.clone(), line.clone());
                    tokio::task::spawn_blocking(move || append_snapshot_line(&d, &l))
                        .await
                        .map_err(|e| ProxyError::other(e.to_string()))?
                        .map_err(|e| ProxyError::other(e.to_string()))?;
                    let mut s = self.recorder.lock();
                    s.last_fingerprint.insert(key, fp);
                    s.writes += 1;
                    s.last_write_at = line["ts"].as_i64();
                }
                Ok(true)
            }
            .await;
            let mut s = self.recorder.lock();
            match r {
                Ok(true) => s.last_error = None,
                Ok(false) => {}
                Err(e) => {
                    let msg = if e.message().is_empty() {
                        "fetch failed"
                    } else {
                        e.message()
                    };
                    s.last_error = Some(format!("{symbol}: {}", js::truncate(msg, 160)));
                }
            }
        }
    }
}

/// `startRecorder()`: first run after 2 s, then every `intervalSec` after each run finishes.
pub fn start_recorder(st: &Arc<AppState>) {
    if !st.recorder_cfg.enabled {
        return;
    }
    st.recorder.lock().running = true;
    let (st, interval) = (st.clone(), st.recorder_cfg.interval_sec as u64);
    let mut stop = st.shutdown.clone();
    tokio::spawn(async move {
        let mut wait = Duration::from_secs(2);
        loop {
            tokio::select! {
                _ = stop.wait_for(|v| *v) => break,
                _ = tokio::time::sleep(wait) => {}
            }
            st.record_once(now_ms()).await;
            wait = Duration::from_secs(interval);
        }
        st.recorder.lock().running = false;
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn q(s: &str) -> Query {
        Query::parse(Some(s))
    }

    #[test]
    fn settings_normalise_like_parse_record_config() {
        let c = RecorderConfig::from_env_values(
            " nifty,BANKNIFTY,nifty,bad sym,",
            Some("10"),
            Some("2.6"),
            Some("x"),
        );
        let s = RecorderSettings::new(&c, Some(PathBuf::from("/tmp/x")));
        assert_eq!(s.symbols, vec!["NIFTY", "BANKNIFTY"]);
        assert_eq!((s.interval_sec, s.expiries, s.retention_days), (60, 3, 30));
        assert!(s.enabled);
        assert!(!RecorderSettings::new(&c, None).enabled);
        assert!(!RecorderSettings::new(&RecorderConfig::default(), Some("/x".into())).enabled);
    }

    #[test]
    fn recorder_defaults_on_with_dhan_keys() {
        assert_eq!(RecorderConfig::symbols_from_env(None, true), "NIFTY,SENSEX");
        assert_eq!(RecorderConfig::symbols_from_env(None, false), "");
        assert_eq!(RecorderConfig::symbols_from_env(Some(" OFF "), true), "");
        assert_eq!(RecorderConfig::symbols_from_env(Some(""), true), "");
        assert_eq!(
            RecorderConfig::symbols_from_env(Some("banknifty"), false),
            "banknifty"
        );
    }

    #[test]
    fn query_rules() {
        let now = 1_761_041_400_000; // 2025-10-21 15:40 IST
        let p = parse_snapshot_query(&q("symbol=nifty"), now).unwrap();
        assert_eq!(
            (p.symbol.as_str(), p.from, p.to, p.limit),
            ("NIFTY", ist_start_of("2025-10-21"), now, 2000)
        );
        let p = parse_snapshot_query(
            &q("symbol=NIFTY&from=2025-10-20&to=2025-10-21&type=pe&strike=25000&expiry=28-Oct-2025"),
            now,
        )
        .unwrap();
        assert_eq!(p.to, ist_start_of("2025-10-22") - 1);
        assert_eq!(
            (p.side.as_deref(), p.strike, p.expiry.as_str()),
            (Some("PE"), Some(25000.0), "2025-10-28")
        );
        let err = |s: &str| {
            parse_snapshot_query(&q(s), now)
                .err()
                .unwrap()
                .message()
                .to_string()
        };
        assert_eq!(err(""), "Invalid symbol: ");
        assert_eq!(
            err("symbol=NIFTY&from=yesterday"),
            "from/to must be epoch milliseconds or yyyy-mm-dd"
        );
        assert_eq!(
            err("symbol=NIFTY&from=2025-10-22&to=2025-10-21"),
            "from must be before to"
        );
        assert_eq!(
            err("symbol=NIFTY&from=2025-01-01&to=2025-03-01"),
            "Range too long (31 days at most)"
        );
        assert_eq!(err("symbol=NIFTY&strike=-1"), "Invalid strike");
        assert_eq!(err("symbol=NIFTY&type=XX"), "type must be CE or PE");
        assert_eq!(
            err("symbol=NIFTY&limit=0"),
            "Expected an integer between 1 and 5000"
        );
        assert_eq!(
            err("symbol=NIFTY&from=2025-02-30"),
            "Invalid date: 2025-02-30"
        );
        assert_eq!(
            ist_days_in_range(ist_start_of("2025-10-20"), ist_start_of("2025-10-22") - 1),
            vec!["2025-10-20", "2025-10-21"]
        );
    }

    #[test]
    fn line_round_trip_filter_and_csv() {
        let chain = vec![
            json!({ "strikePrice": 25100, "ce": { "ltp": 80.456, "oi": 10, "volume": 5, "iv": 11.111, "bidPrice": 80.4, "askPrice": 80.5, "bidQty": 75, "askQty": 150 }, "pe": { "ltp": 0, "oi": 0, "volume": 0, "iv": 0, "bidPrice": 0, "askPrice": 0 } }),
            json!({ "strikePrice": 25000, "ce": { "ltp": 120, "oi": 1, "volume": 0, "iv": 10, "bidPrice": 0, "askPrice": 0 }, "pe": { "ltp": 60.5, "oi": 2, "volume": 3, "iv": 12, "bidPrice": 60, "askPrice": 61 } }),
            json!({ "strikePrice": 0, "ce": { "ltp": 1 } }),
        ];
        let ts = ist_ms("2025-10-21", 10, 0, 0);
        let line = chain_to_snapshot_line(ts, "NIFTY", "2025-10-28", 25145.123, "nse", &chain);
        let text = js::to_json(&line);
        assert_eq!(
            text,
            format!(
                r#"{{"v":1,"ts":{ts},"symbol":"NIFTY","expiry":"2025-10-28","spot":25145.12,"source":"nse","rows":[[25000,0,120,1,0,10,0,0,null,null],[25000,1,60.5,2,3,12,60,61,null,null],[25100,0,80.46,10,5,11.11,80.4,80.5,75,150]]}}"#
            )
        );
        let snap = decode_snapshot_line(&text).unwrap();
        assert_eq!(snap["id"], format!("NIFTY|2025-10-28|{ts}"));
        assert_eq!(js::length(snap.get("rows")), 3);
        assert!(decode_snapshot_line("{\"v\":2}").is_none());
        assert!(decode_snapshot_line("not json").is_none());

        let mut sq =
            parse_snapshot_query(&q("symbol=NIFTY&from=2025-10-21&type=PE"), ts + 1).unwrap();
        let kept = filter_snapshots(vec![snap.clone()], &sq);
        assert_eq!(js::length(kept[0].get("rows")), 1);
        sq.side = None;
        sq.strike = Some(99.0);
        assert!(filter_snapshots(vec![snap.clone()], &sq).is_empty());

        let csv = snapshots_to_csv_text(&[snap]);
        let mut lines = csv.lines();
        assert_eq!(lines.next(), Some(CSV_HEADER));
        assert_eq!(
            lines.next(),
            Some(
                format!(
                    "2025-10-21 10:00:00,{ts},NIFTY,2025-10-28,25145.12,25000,CE,120,1,0,10,0,0,,"
                )
                .as_str()
            )
        );
        assert_eq!(csv_cell(Some(&json!("a,\"b\""))), "\"a,\"\"b\"\"\"");
    }

    #[test]
    fn store_read_and_prune() {
        let dir =
            std::env::temp_dir().join(format!("proxy-rs-snap-{}-{}", std::process::id(), now_ms()));
        let ts = ist_ms("2025-10-21", 10, 0, 0);
        let chain = [json!({ "strikePrice": 25000, "ce": { "ltp": 120, "oi": 1 } })];
        for i in 0..3 {
            let line = chain_to_snapshot_line(
                ts + i * 60_000,
                "NIFTY",
                "2025-10-28",
                25000.0,
                "dhan",
                &chain,
            );
            append_snapshot_line(&dir, &line).unwrap();
        }
        // A malformed line and CRLF endings are tolerated.
        let f = snapshot_file_for(&dir, "NIFTY", "2025-10-21");
        let mut text = std::fs::read_to_string(&f).unwrap();
        text.push_str("garbage\r\n\r\n");
        std::fs::write(&f, text).unwrap();
        let sq = parse_snapshot_query(&q("symbol=NIFTY&from=2025-10-21&to=2025-10-21&limit=2"), 0)
            .unwrap();
        let (snaps, truncated) = read_recorded_snapshots(&dir, &sq);
        assert_eq!((snaps.len(), truncated), (2, true));
        assert_eq!(snaps[0]["ts"], json!(ts));
        std::fs::write(snapshot_file_for(&dir, "NIFTY", "2025-09-01"), "").unwrap();
        std::fs::write(dir.join("NIFTY").join("notes.txt"), "").unwrap();
        assert_eq!(
            prune_snapshot_files(&dir, 30, ist_ms("2025-10-21", 12, 0, 0)),
            1
        );
        assert!(f.exists());
        assert!(dir.join("NIFTY").join("notes.txt").exists());
        let _ = std::fs::remove_dir_all(dir);
    }
}
