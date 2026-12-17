//! Pure parsers and normalisers behind the `/api/x/*` routes (ports `parseCsv`, `unzipFirst`,
//! `parseParticipantCsv`, `deriveFiiStats`, `parseBanList`, `parseMwplCsv`, `parseLotSizes`,
//! `parseBhavcopyFo`, `normaliseMostActive`, `normaliseOiSpurts`, `normaliseDeals`).
//!
//! Rows are built as JSON objects in the same key order as the Node object literals.

use std::io::Read;
use std::sync::LazyLock;

use regex::Regex;
use serde_json::{json, Map, Value};

use crate::error::{ProxyError, Result};
use crate::js::{self, get, n2, nullish, num, or, to_num, truthy};
use crate::validate::{to_iso, to_iso_value};

/// `parseCsv(text)`: minimal RFC-4180 (quoted fields, escaped quotes, CRLF); blank rows dropped.
pub fn parse_csv(text: &str) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut field = String::new();
    let mut q = false;
    let mut it = text.chars().peekable();
    while let Some(c) = it.next() {
        if q {
            if c == '"' {
                if it.peek() == Some(&'"') {
                    field.push('"');
                    it.next();
                } else {
                    q = false;
                }
            } else {
                field.push(c);
            }
        } else if c == '"' {
            q = true;
        } else if c == ',' {
            row.push(std::mem::take(&mut field));
        } else if c == '\n' || c == '\r' {
            if c == '\r' && it.peek() == Some(&'\n') {
                it.next();
            }
            row.push(std::mem::take(&mut field));
            rows.push(std::mem::take(&mut row));
        } else {
            field.push(c);
        }
    }
    if !field.is_empty() || !row.is_empty() {
        row.push(field);
        rows.push(row);
    }
    rows.retain(|r| r.iter().any(|f| !js::trim(f).is_empty()));
    rows
}

/// `r[i]` of a CSV row as a JS value (`undefined` when out of range or i < 0).
fn cell(r: &[String], i: isize) -> Option<Value> {
    if i < 0 {
        return None;
    }
    r.get(i as usize).map(|s| Value::String(s.clone()))
}

fn cell_num(r: &[String], i: isize) -> f64 {
    to_num(cell(r, i).as_ref())
}

/// `String(r[i] || "")`.
fn cell_str(r: &[String], i: isize) -> String {
    js::str_or_empty(cell(r, i).as_ref())
}

fn index_of(h: &[String], name: &str) -> isize {
    h.iter().position(|c| c == name).map_or(-1, |i| i as isize)
}

fn find_index(h: &[String], f: impl Fn(&str) -> bool) -> isize {
    h.iter().position(|c| f(c)).map_or(-1, |i| i as isize)
}

// ── ZIP ───────────────────────────────────────────────────────────────────────────────────────

fn u16le(b: &[u8], i: usize) -> Result<usize> {
    b.get(i..i + 2)
        .map(|s| u16::from_le_bytes([s[0], s[1]]) as usize)
        .ok_or_else(|| ProxyError::other("Bad ZIP: truncated"))
}

fn u32le(b: &[u8], i: usize) -> Result<usize> {
    b.get(i..i + 4)
        .map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]) as usize)
        .ok_or_else(|| ProxyError::other("Bad ZIP: truncated"))
}

/// `unzipFirst(buf, /\.csv$/i)`: the first CSV entry of a ZIP (stored or deflated), read through
/// the central directory, decoded as UTF-8.
pub fn unzip_first(buf: &[u8]) -> Result<String> {
    let is_csv = |n: &str| n.to_ascii_lowercase().ends_with(".csv");
    let mut eocd = None;
    if buf.len() >= 22 {
        let lo = buf.len().saturating_sub(66_000);
        let mut i = buf.len() - 22;
        loop {
            if u32le(buf, i)? == 0x0605_4b50 {
                eocd = Some(i);
                break;
            }
            if i == lo {
                break;
            }
            i -= 1;
        }
    }
    let eocd = eocd.ok_or_else(|| ProxyError::other("Not a ZIP file"))?;
    let entries = u16le(buf, eocd + 10)?;
    let mut p = u32le(buf, eocd + 16)?;
    let mut chosen: Option<(usize, usize, usize, String)> = None;
    for _ in 0..entries {
        if u32le(buf, p)? != 0x0201_4b50 {
            break;
        }
        let method = u16le(buf, p + 10)?;
        let comp_size = u32le(buf, p + 20)?;
        let name_len = u16le(buf, p + 28)?;
        let extra_len = u16le(buf, p + 30)?;
        let comment_len = u16le(buf, p + 32)?;
        let local = u32le(buf, p + 42)?;
        let name = String::from_utf8_lossy(buf.get(p + 46..p + 46 + name_len).unwrap_or_default())
            .into_owned();
        let better = match &chosen {
            None => true,
            Some((_, _, _, prev)) => is_csv(&name) && !is_csv(prev),
        };
        if better {
            chosen = Some((method, comp_size, local, name));
        }
        p += 46 + name_len + extra_len + comment_len;
    }
    let (method, comp_size, lo, _) = chosen.ok_or_else(|| ProxyError::other("Empty ZIP"))?;
    if u32le(buf, lo)? != 0x0403_4b50 {
        return Err(ProxyError::other("Bad ZIP local header"));
    }
    let start = lo + 30 + u16le(buf, lo + 26)? + u16le(buf, lo + 28)?;
    let data = buf
        .get(start.min(buf.len())..(start + comp_size).min(buf.len()))
        .unwrap_or_default();
    match method {
        0 => Ok(js::buffer_to_string(data)),
        8 => {
            let mut out = Vec::new();
            flate2::read::DeflateDecoder::new(data)
                .read_to_end(&mut out)
                .map_err(|e| ProxyError::other(format!("ZIP inflate failed: {e}")))?;
            Ok(js::buffer_to_string(&out))
        }
        m => Err(ProxyError::other(format!(
            "Unsupported ZIP compression method {m}"
        ))),
    }
}

// ── Participant OI / volume ───────────────────────────────────────────────────────────────────

const PARTICIPANT_COLS: [(&str, &str); 8] = [
    ("futIdxLong", "futureindexlong"),
    ("futIdxShort", "futureindexshort"),
    ("futStkLong", "futurestocklong"),
    ("futStkShort", "futurestockshort"),
    ("optIdxCallLong", "optionindexcalllong"),
    ("optIdxPutLong", "optionindexputlong"),
    ("optIdxCallShort", "optionindexcallshort"),
    ("optIdxPutShort", "optionindexputshort"),
];

static CLIENT_TYPE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(&format!("(?i)client{}*type", js::RE_WS)).unwrap());

fn participant_name(s: &str) -> Option<&'static str> {
    match s {
        "CLIENT" => Some("Client"),
        "DII" => Some("DII"),
        "FII" => Some("FII"),
        "PRO" => Some("Pro"),
        _ => None,
    }
}

/// `parseParticipantCsv(text, dateIso)`: fao_participant_oi / fao_participant_vol rows.
pub fn parse_participant_csv(text: &str, date_iso: &str) -> Result<Vec<Value>> {
    let rows = parse_csv(text);
    let hi = rows
        .iter()
        .position(|r| CLIENT_TYPE_RE.is_match(&cell_str(r, 0)))
        .ok_or_else(|| ProxyError::other("Participant file has no header row"))?;
    let norm = |s: &str| {
        s.to_lowercase()
            .chars()
            .filter(|c| c.is_ascii_lowercase())
            .collect::<String>()
    };
    let header: Vec<String> = rows[hi].iter().map(|s| norm(s)).collect();
    let cols: Vec<(&str, isize)> = PARTICIPANT_COLS
        .iter()
        .map(|(k, n)| (*k, index_of(&header, n)))
        .collect();
    if cols.iter().any(|(_, i)| *i < 0) {
        return Err(ProxyError::other(
            "Participant file is missing expected columns",
        ));
    }
    let mut out = Vec::new();
    for r in &rows[hi + 1..] {
        let Some(p) = participant_name(&js::trim(&cell_str(r, 0)).to_uppercase()) else {
            continue;
        };
        let mut row = Map::new();
        row.insert("date".into(), json!(date_iso));
        row.insert("participant".into(), json!(p));
        for (k, i) in &cols {
            row.insert((*k).into(), num(cell_num(r, *i)));
        }
        out.push(Value::Object(row));
    }
    if out.is_empty() {
        return Err(ProxyError::other(
            "Participant file has no participant rows",
        ));
    }
    Ok(out)
}

/// `deriveFiiStats(oiRows, volRows)`: FII long/short by segment.
pub fn derive_fii_stats(oi_rows: &[Value], vol_rows: Option<&[Value]>) -> Result<Vec<Value>> {
    let is_fii = |r: &&Value| r.get("participant").and_then(Value::as_str) == Some("FII");
    let fii = oi_rows
        .iter()
        .find(is_fii)
        .ok_or_else(|| ProxyError::other("No FII row in participant OI"))?;
    let vol = vol_rows.and_then(|v| v.iter().find(is_fii));
    let seg = |segment: &str, l: &str, s: &str| {
        let long_oi = to_num(fii.get(l));
        let short_oi = to_num(fii.get(s));
        let buy = vol.map(|v| to_num(v.get(l)));
        let sell = vol.map(|v| to_num(v.get(s)));
        let long_pct = if long_oi + short_oi > 0.0 {
            js::round((long_oi / (long_oi + short_oi)) * 10_000.0) / 100.0
        } else {
            0.0
        };
        json!({
            "date": fii.get("date"), "segment": segment, "longOi": num(long_oi), "shortOi": num(short_oi), "netOi": num(long_oi - short_oi),
            "longPct": num(long_pct),
            "buyVol": buy.map(num), "sellVol": sell.map(num),
            "netVol": match (buy, sell) { (Some(b), Some(s)) => num(b - s), _ => Value::Null },
        })
    };
    Ok(vec![
        seg("Index Futures", "futIdxLong", "futIdxShort"),
        seg("Index Calls", "optIdxCallLong", "optIdxCallShort"),
        seg("Index Puts", "optIdxPutLong", "optIdxPutShort"),
        seg("Stock Futures", "futStkLong", "futStkShort"),
    ])
}

// ── Ban list, MWPL, lot sizes ─────────────────────────────────────────────────────────────────

static BAN_DATE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!(
        "(?i)trade date{}*([0-9]{{1,2}}-[A-Za-z]{{3}}-[0-9]{{4}})",
        js::RE_WS
    ))
    .unwrap()
});
static BAN_LINE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!(
        r"^{ws}*[0-9]+{ws}*,{ws}*([A-Z0-9&-]+){ws}*$",
        ws = js::RE_WS
    ))
    .unwrap()
});

/// `parseBanList(text)` → `{ date, symbols }`.
pub fn parse_ban_list(text: &str) -> Value {
    let date = BAN_DATE_RE
        .captures(text)
        .map(|m| to_iso(&m[1]))
        .unwrap_or_default();
    let symbols: Vec<String> = text
        .split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l))
        .filter_map(|l| BAN_LINE_RE.captures(l).map(|m| m[1].to_string()))
        .collect();
    json!({ "date": date, "symbols": symbols })
}

/// `parseMwplCsv(text)`: market-wide position limits, highest utilisation first.
pub fn parse_mwpl_csv(text: &str) -> Result<Vec<Value>> {
    let rows = parse_csv(text);
    let has = |r: &[String], pat: &str| r.iter().any(|c| c.to_lowercase().contains(pat));
    let hi = rows
        .iter()
        .position(|r| has(r, "mwpl") && has(r, "symbol"))
        .ok_or_else(|| ProxyError::other("MWPL file has no header row"))?;
    let h: Vec<String> = rows[hi]
        .iter()
        .map(|c| js::trim(c).to_lowercase())
        .collect();
    let i_nse = find_index(&h, |c| c.contains("nse symbol"));
    let i_sym = if i_nse >= 0 {
        i_nse
    } else {
        find_index(&h, |c| c.contains("symbol"))
    };
    let i_mwpl = find_index(&h, |c| c == "mwpl" || c.starts_with("mwpl"));
    let i_oi = find_index(&h, |c| c.contains("open interest"));
    let i_limit = find_index(&h, |c| c.contains("limit"));
    let mut out: Vec<(f64, Value)> = Vec::new();
    for r in &rows[hi + 1..] {
        let symbol = js::trim(&cell_str(r, i_sym)).to_uppercase();
        let mwpl = cell_num(r, i_mwpl);
        let oi = cell_num(r, i_oi);
        if symbol.is_empty() || mwpl <= 0.0 || mwpl.is_nan() {
            continue;
        }
        let pct = js::round((oi / mwpl) * 10_000.0) / 100.0;
        let mut row = Map::new();
        row.insert("symbol".into(), json!(symbol));
        row.insert("mwplPct".into(), num(pct));
        row.insert("mwpl".into(), num(mwpl));
        row.insert("oi".into(), num(oi));
        if i_limit >= 0 {
            row.insert("limitNextDay".into(), num(cell_num(r, i_limit)));
        }
        out.push((pct, Value::Object(row)));
    }
    out.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    Ok(out.into_iter().map(|(_, v)| v).collect())
}

/// `parseLotSizes(text)`: fo_mktlots.csv.
pub fn parse_lot_sizes(text: &str) -> Result<Vec<Value>> {
    let rows = parse_csv(text);
    let hi = rows
        .iter()
        .position(|r| js::trim(&cell_str(r, 1)).to_uppercase() == "SYMBOL")
        .ok_or_else(|| ProxyError::other("Lot size file has no header row"))?;
    let months: Vec<String> = rows[hi]
        .iter()
        .skip(2)
        .map(|m| js::trim(m).to_string())
        .filter(|m| !m.is_empty())
        .collect();
    let mut out = Vec::new();
    for r in &rows[hi + 1..] {
        let symbol = js::trim(&cell_str(r, 1)).to_uppercase();
        if symbol.is_empty() || symbol == "SYMBOL" {
            continue;
        }
        let by_month: Vec<(String, f64)> = months
            .iter()
            .enumerate()
            .map(|(i, m)| (m.clone(), cell_num(r, i as isize + 2)))
            .filter(|(_, l)| *l > 0.0)
            .collect();
        if by_month.is_empty() {
            continue;
        }
        out.push(json!({
            "symbol": symbol,
            "underlying": js::trim(&cell_str(r, 0)),
            "lotSize": num(by_month[0].1),
            "byMonth": by_month.iter().map(|(m, l)| json!({ "month": m, "lotSize": num(*l) })).collect::<Vec<_>>(),
        }));
    }
    Ok(out)
}

// ── Bhavcopy (UDiFF F&O) ──────────────────────────────────────────────────────────────────────

/// `parseBhavcopyFo(text)`: futures and options rows of the UDiFF F&O bhavcopy.
pub fn parse_bhavcopy_fo(text: &str) -> Result<Vec<Value>> {
    let mut rows = parse_csv(text);
    let h: Vec<String> = if rows.is_empty() {
        Vec::new()
    } else {
        rows.remove(0)
            .iter()
            .map(|c| js::trim(c).to_string())
            .collect()
    };
    let i = |n: &str| index_of(&h, n);
    let (sym, exp, strike, opt, tp) = (
        i("TckrSymb"),
        i("XpryDt"),
        i("StrkPric"),
        i("OptnTp"),
        i("FinInstrmTp"),
    );
    let (close, settle, oi, chg, vol, und) = (
        i("ClsPric"),
        i("SttlmPric"),
        i("OpnIntrst"),
        i("ChngInOpnIntrst"),
        i("TtlTradgVol"),
        i("UndrlygPric"),
    );
    if sym < 0 || exp < 0 {
        return Err(ProxyError::other(
            "Bhavcopy header not recognised (expected UDiFF format)",
        ));
    }
    let mut out = Vec::new();
    for r in &rows {
        let tpv = js::trim(&cell_str(r, tp)).to_uppercase();
        let optv = js::trim(&cell_str(r, opt)).to_uppercase();
        let ty = if optv == "CE" || optv == "PE" {
            optv
        } else if tpv.ends_with('F') {
            "FUT".to_string()
        } else {
            continue;
        };
        out.push(json!({
            "symbol": js::trim(&cell_str(r, sym)).to_uppercase(),
            "expiry": to_iso_value(cell(r, exp).as_ref()),
            "strike": num(if ty == "FUT" { 0.0 } else { cell_num(r, strike) }),
            "type": ty,
            "close": num(cell_num(r, close)),
            "settle": num(cell_num(r, settle)),
            "oi": num(cell_num(r, oi)),
            "chgOi": num(cell_num(r, chg)),
            "volume": num(cell_num(r, vol)),
            "underlyingClose": num(cell_num(r, und)),
        }));
    }
    Ok(out)
}

// ── NSE JSON lists ────────────────────────────────────────────────────────────────────────────

fn opt_num(v: Option<f64>) -> Option<Value> {
    v.map(num)
}

fn null_err(d: &Value, prop: &str) -> Result<()> {
    if d.is_null() {
        return Err(ProxyError::other(format!(
            "Cannot read properties of null (reading '{prop}')"
        )));
    }
    Ok(())
}

/// `normaliseMostActive(items)`.
pub fn normalise_most_active(items: &[Value]) -> Result<Vec<Value>> {
    items
        .iter()
        .map(|d| {
            null_err(d, "optionType")?;
            let d = Some(d);
            let ot = js::str_or_empty(get(d, "optionType")).to_lowercase();
            let inst = js::str_or_empty(or(get(d, "instrumentType"), get(d, "instrument")));
            let option_type = if ot.starts_with('c') {
                json!("CE")
            } else if ot.starts_with('p') {
                json!("PE")
            } else if inst.to_uppercase().starts_with("FUT") {
                json!("FUT")
            } else {
                Value::Null
            };
            let strike = to_num(get(d, "strikePrice"));
            Ok(json!({
                "symbol": js::str_or_empty(or(get(d, "underlying"), get(d, "symbol"))).to_uppercase(),
                "instrument": inst,
                "expiry": to_iso_value(Some(or(get(d, "expiryDate"), None).cloned().unwrap_or(json!(""))).as_ref()),
                "strike": if strike > 0.0 { num(strike) } else { Value::Null },
                "optionType": option_type,
                "ltp": num(n2(get(d, "lastPrice"))),
                "pChange": num(n2(get(d, "pChange"))),
                "contracts": num(to_num(nullish(get(d, "numberOfContractsTraded"), get(d, "volume")))),
                "turnoverLakh": num(n2(get(d, "totalTurnover"))),
                "premiumTurnoverLakh": if get(d, "premiumTurnover").is_some() { num(n2(get(d, "premiumTurnover"))) } else { Value::Null },
                "oi": num(to_num(get(d, "openInterest"))),
                "underlyingValue": num(n2(get(d, "underlyingValue"))),
            }))
        })
        .collect()
}

/// `SPURT_CATEGORY[k] || k`.
fn spurt_category(k: &str) -> String {
    match k {
        "Rise-in-OI-Rise" => "Long build-up",
        "Rise-in-OI-Slide" => "Short build-up",
        "Slide-in-OI-Rise" => "Short covering",
        "Slide-in-OI-Slide" => "Long unwinding",
        other => other,
    }
    .to_string()
}

fn spurt_row(d: &Value, category: Option<String>) -> Result<Value> {
    null_err(d, "latestOI")?;
    let d = Some(d);
    let latest_oi = to_num(nullish(get(d, "latestOI"), get(d, "latestOi")));
    let prev_oi = to_num(nullish(
        nullish(get(d, "prevOI"), get(d, "previousOI")),
        get(d, "prevOi"),
    ));
    let chg_oi = if get(d, "changeInOI").is_some() {
        to_num(get(d, "changeInOI"))
    } else if get(d, "oiChange").is_some() {
        to_num(get(d, "oiChange"))
    } else {
        latest_oi - prev_oi
    };
    let ot = js::str_or_empty(get(d, "optionType")).to_uppercase();
    let instrument = get(d, "instrument");
    let option_type = if ot == "CE" || ot == "PE" {
        Some(ot.clone())
    } else if ot.starts_with('C') {
        Some("CE".into())
    } else if ot.starts_with('P') {
        Some("PE".into())
    } else if truthy(instrument) && js::to_string(instrument).starts_with("FUT") {
        Some("FUT".into())
    } else {
        None
    };
    let strike = to_num(get(d, "strikePrice"));
    let ltp = if get(d, "ltp").is_some() {
        Some(n2(get(d, "ltp")))
    } else if get(d, "lastPrice").is_some() {
        Some(n2(get(d, "lastPrice")))
    } else {
        None
    };
    let mut row = Map::new();
    row.insert(
        "symbol".into(),
        json!(js::str_or_empty(or(get(d, "symbol"), get(d, "underlying"))).to_uppercase()),
    );
    js::set_opt(
        &mut row,
        "instrument",
        or(or(instrument, get(d, "instrumentType")), None).cloned(),
    );
    js::set_opt(
        &mut row,
        "expiry",
        truthy(get(d, "expiryDate")).then(|| json!(to_iso_value(get(d, "expiryDate")))),
    );
    js::set_opt(&mut row, "strike", (strike > 0.0).then(|| num(strike)));
    js::set_opt(&mut row, "optionType", option_type.map(Value::String));
    js::set_opt(&mut row, "category", category.map(Value::String));
    js::set_opt(&mut row, "ltp", opt_num(ltp));
    js::set_opt(
        &mut row,
        "pChange",
        opt_num(get(d, "pChange").map(|_| n2(get(d, "pChange")))),
    );
    row.insert("latestOi".into(), num(latest_oi));
    row.insert("prevOi".into(), num(prev_oi));
    row.insert("chgOi".into(), num(chg_oi));
    let pct = if prev_oi > 0.0 {
        js::round((chg_oi / prev_oi) * 10_000.0) / 100.0
    } else {
        n2(nullish(get(d, "avgInOI"), get(d, "pctChange")))
    };
    row.insert("chgOiPct".into(), num(pct));
    row.insert(
        "volume".into(),
        num(to_num(nullish(
            get(d, "volume"),
            get(d, "totalTradedVolume"),
        ))),
    );
    js::set_opt(
        &mut row,
        "underlyingValue",
        opt_num(get(d, "underlyingValue").map(|_| n2(get(d, "underlyingValue")))),
    );
    Ok(Value::Object(row))
}

/// `normaliseOiSpurts(json, type)`: one row per underlying, or per contract with its category.
pub fn normalise_oi_spurts(json: &Value, ty: &str) -> Result<Vec<Value>> {
    let data = or(get(Some(json), "data"), None);
    let list: &[Value] = match data {
        None => &[],
        Some(Value::Array(a)) => a,
        Some(_) => {
            return Err(ProxyError::other(
                "(json?.data || []).map is not a function",
            ))
        }
    };
    if ty == "underlyings" {
        return list.iter().map(|d| spurt_row(d, None)).collect();
    }
    let mut out = Vec::new();
    for block in list {
        let entries: Map<String, Value> = if truthy(Some(block)) {
            js::spread(block)
        } else {
            Map::new()
        };
        for (k, l) in js::entries(&entries) {
            let Value::Array(items) = l else { continue };
            for d in items {
                out.push(spurt_row(d, Some(spurt_category(k)))?);
            }
        }
    }
    Ok(out)
}

static SELL_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new("(?i)sell").unwrap());

/// `normaliseDeals(list)`: bulk / block deals.
pub fn normalise_deals(list: &[Value]) -> Result<Vec<Value>> {
    list.iter()
        .map(|d| {
            null_err(d, "date")?;
            let d = Some(d);
            let remarks = get(d, "remarks");
            let mut row = Map::new();
            row.insert(
                "date".into(),
                json!(to_iso_value(
                    Some(or(get(d, "date"), None).cloned().unwrap_or(json!(""))).as_ref()
                )),
            );
            row.insert(
                "symbol".into(),
                json!(js::str_or_empty(get(d, "symbol")).to_uppercase()),
            );
            row.insert(
                "name".into(),
                or(get(d, "name"), None).cloned().unwrap_or(json!("")),
            );
            row.insert(
                "client".into(),
                or(get(d, "clientName"), None).cloned().unwrap_or(json!("")),
            );
            let side = if SELL_RE.is_match(&js::str_or_empty(get(d, "buySell"))) {
                "SELL"
            } else {
                "BUY"
            };
            row.insert("side".into(), json!(side));
            row.insert("qty".into(), num(to_num(get(d, "qty"))));
            row.insert(
                "price".into(),
                num(n2(nullish(get(d, "watp"), get(d, "tradePrice")))),
            );
            let keep = truthy(remarks) && remarks != Some(&json!("-"));
            js::set_opt(
                &mut row,
                "remarks",
                keep.then(|| remarks.cloned()).flatten(),
            );
            Ok(Value::Object(row))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn csv_quotes_and_blank_rows() {
        let rows = parse_csv("a,\"b,\"\"c\"\"\"\r\n\r\n , \n1,2");
        assert_eq!(
            rows,
            vec![
                vec!["a".to_string(), "b,\"c\"".to_string()],
                vec!["1".to_string(), "2".to_string()]
            ]
        );
    }

    #[test]
    fn zip_stored_and_deflated() {
        let csv = "SYMBOL,MWPL\nABC,10\n";
        let stored = crate::testutil::zip_one("x.csv", csv.as_bytes(), false);
        assert_eq!(unzip_first(&stored).unwrap(), csv);
        let deflated = crate::testutil::zip_one("x.csv", csv.as_bytes(), true);
        assert_eq!(unzip_first(&deflated).unwrap(), csv);
        assert_eq!(
            unzip_first(b"nope").unwrap_err().message(),
            "Not a ZIP file"
        );
    }

    #[test]
    fn deals() {
        let rows = normalise_deals(&[json!({"date": "21-Oct-2025", "symbol": "abc", "clientName": "X", "buySell": "SELL", "qty": "1,000", "watp": 12.345, "remarks": "-"})]).unwrap();
        assert_eq!(
            js::to_json(&Value::Array(rows)),
            r#"[{"date":"2025-10-21","symbol":"ABC","name":"","client":"X","side":"SELL","qty":1000,"price":12.35}]"#
        );
    }
}
