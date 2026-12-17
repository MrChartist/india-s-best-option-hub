//! Authoritative lot sizes from Dhan's instrument master (ports `server/lib/instrumentLookup.mjs`
//! and the contract lookup of `server/lib/marginContracts.mjs`). The CSV is downloaded from
//! `<dhan_images_base>/api-data/api-scrip-master.csv`, parsed into a `segment:securityId` index
//! and kept in memory for a day (Node also keeps a copy on disk; this port re-downloads after a
//! restart). Concurrent misses share one download.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use indexmap::IndexMap;

use crate::js;

const ONE_DAY_MS: i64 = 24 * 60 * 60 * 1000;

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Instrument {
    pub security_id: String,
    pub exchange_segment: String,
    pub lot_size: f64,
    pub trading_symbol: String,
    /// `SEM_EXPIRY_DATE` as listed ("" when none): the guard only checks it is non-empty.
    pub expiry: String,
    /// `SEM_STRIKE_PRICE` (`parseFloat(…) || 0`).
    pub strike: f64,
    /// `SEM_OPTION_TYPE` ("CE", "PE", "XX", …).
    pub option_type: String,
    /// `SEM_INSTRUMENT_NAME` ("OPTIDX", "FUTIDX", "FUTCOM", …).
    pub instrument_type: String,
    /// `SM_SYMBOL_NAME` when the master has it ("" otherwise).
    pub underlying: String,
}

/// `segment:securityId` → instrument, in first-seen order (a JS object's insertion order).
pub type Index = IndexMap<String, Instrument>;

/// `marginContracts.mjs`' reverse index: `seg|UNDERLYING|yyyy-mm-dd|strike.2f|CE/PE/FUT` →
/// `segment:securityId`.
pub type ContractIndex = HashMap<String, String>;

const BSE_UNDERLYINGS: [&str; 3] = ["SENSEX", "BANKEX", "SENSEX50"];

/// `segmentForSymbol(symbol)`: the exchange segment of an underlying's derivatives.
pub fn segment_for_symbol(symbol: &str) -> &'static str {
    if BSE_UNDERLYINGS.contains(&symbol.to_uppercase().as_str()) {
        "BSE_FNO"
    } else {
        "NSE_FNO"
    }
}

/// `Number.prototype.toFixed(2)` (ties round away from zero, as JS picks the larger n).
pub fn to_fixed2(x: f64) -> String {
    if !x.is_finite() || x.abs() >= 1e21 {
        return js::number_to_string(x);
    }
    let x = x + 0.0; // -0 → 0
    let m = x.abs() * 1000.0;
    let tie = m.fract() == 0.0 && m % 10.0 == 5.0;
    let s = if tie {
        format!("{:.2}", x + x.signum() * 0.001)
    } else {
        format!("{x:.2}")
    };
    if s == "-0.00" {
        "0.00".into()
    } else {
        s
    }
}

/// `strikeKey(k)`: `(Number(k) || 0).toFixed(2)`.
fn strike_key(k: f64) -> String {
    to_fixed2(if k.is_nan() || k == 0.0 { 0.0 } else { k })
}

fn contract_key(seg: &str, sym: &str, expiry: &str, strike: f64, ty: &str) -> String {
    let k = if ty == "FUT" {
        "0.00".to_string()
    } else {
        strike_key(strike)
    };
    format!("{seg}|{sym}|{expiry}|{k}|{ty}")
}

/// `String(s).slice(0, n)` in UTF-16 units.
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

fn is_iso_date(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10
        && b.iter().enumerate().all(|(i, c)| match i {
            4 | 7 => *c == b'-',
            _ => c.is_ascii_digit(),
        })
}

/// `reverseIndex(index)` of marginContracts.mjs (later rows win on a duplicate key).
pub fn contract_index(index: &Index) -> ContractIndex {
    let mut map = ContractIndex::new();
    for (key, inst) in index {
        if inst.exchange_segment.is_empty() {
            continue;
        }
        let opt = inst.option_type.to_uppercase();
        let ty = if opt == "CE" || opt == "PE" {
            opt
        } else if inst.instrument_type.to_uppercase().starts_with("FUT") {
            "FUT".to_string()
        } else {
            continue;
        };
        let expiry = slice_utf16(&inst.expiry, 10);
        if !is_iso_date(&expiry) {
            continue;
        }
        let u = js::trim(&inst.underlying).to_uppercase();
        let underlying = if !u.is_empty() && u != "NA" {
            u
        } else {
            js::trim(inst.trading_symbol.split('-').next().unwrap_or("")).to_uppercase()
        };
        map.insert(
            contract_key(
                &inst.exchange_segment,
                &underlying,
                &expiry,
                inst.strike,
                &ty,
            ),
            key.clone(),
        );
    }
    map
}

/// `findContract(index, { symbol, expiry, strike, optionType, exchangeSegment })`.
pub fn find_contract<'a>(
    index: &'a Index,
    contracts: &ContractIndex,
    symbol: &str,
    expiry: &str,
    strike: f64,
    option_type: &str,
    exchange_segment: &str,
) -> Option<&'a Instrument> {
    let seg = if exchange_segment.is_empty() {
        segment_for_symbol(symbol)
    } else {
        exchange_segment
    };
    let key = contract_key(
        seg,
        &symbol.to_uppercase(),
        &slice_utf16(expiry, 10),
        strike,
        option_type,
    );
    contracts.get(&key).and_then(|k| index.get(k))
}

/// CSV exchange+segment → the segment names the feed and order APIs use (`SEGMENT_MAP`).
fn segment_of(exch: &str, seg: &str) -> Option<&'static str> {
    Some(match (exch, seg) {
        ("NSE", "E") => "NSE_EQ",
        ("NSE", "D") => "NSE_FNO",
        ("NSE", "I") | ("BSE", "I") => "IDX_I",
        ("NSE", "C") => "NSE_CUR",
        ("BSE", "E") => "BSE_EQ",
        ("BSE", "D") => "BSE_FNO",
        ("MCX", "M") => "MCX_COMM",
        _ => return None,
    })
}

/// `splitCsvLine(line)`: double-quoted fields, `""` escapes, no trimming.
fn split_csv_line(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut quoted = false;
    let mut chars = line.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '"' {
            if quoted && chars.peek() == Some(&'"') {
                cur.push('"');
                chars.next();
            } else {
                quoted = !quoted;
            }
        } else if ch == ',' && !quoted {
            out.push(std::mem::take(&mut cur));
        } else {
            cur.push(ch);
        }
    }
    out.push(cur);
    out
}

/// The parsing half of `downloadInstrumentIndex()`.
pub fn parse_index(text: &str) -> Result<Index, String> {
    let lines: Vec<&str> = text.split('\n').collect();
    let header: Vec<String> = split_csv_line(lines[0])
        .iter()
        .map(|h| js::trim(h).to_string())
        .collect();
    let idx = |name: &str| header.iter().position(|h| h == name);
    let (i_exch, i_seg, i_sec, i_lot, i_sym, i_exp) = (
        idx("SEM_EXM_EXCH_ID"),
        idx("SEM_SEGMENT"),
        idx("SEM_SMST_SECURITY_ID"),
        idx("SEM_LOT_UNITS"),
        idx("SEM_TRADING_SYMBOL"),
        idx("SEM_EXPIRY_DATE"),
    );
    let (i_strike, i_opt, i_instr, i_under) = (
        idx("SEM_STRIKE_PRICE"),
        idx("SEM_OPTION_TYPE"),
        idx("SEM_INSTRUMENT_NAME"),
        idx("SM_SYMBOL_NAME"),
    );
    let (Some(i_sec), Some(i_lot)) = (i_sec, i_lot) else {
        return Err(
            "Dhan instrument master is missing SEM_SMST_SECURITY_ID / SEM_LOT_UNITS".into(),
        );
    };
    let mut out = Index::new();
    for line in lines.iter().skip(1) {
        if js::utf16_len(line) < 10 {
            continue;
        }
        let cols = split_csv_line(line);
        // `cols[i]?.trim()`: undefined for a missing column.
        let cell = |i: Option<usize>| i.and_then(|i| cols.get(i)).map(|c| js::trim(c));
        let Some(security_id) = cell(Some(i_sec)).filter(|s| !s.is_empty()) else {
            continue;
        };
        let (exch, seg) = (
            cell(i_exch).unwrap_or("undefined"),
            cell(i_seg).unwrap_or("undefined"),
        );
        let Some(segment) = segment_of(exch, seg) else {
            continue;
        };
        let lot = js::parse_float(cell(Some(i_lot)).unwrap_or(""));
        let lot_size = js::round(if lot.is_nan() || lot == 0.0 { 0.0 } else { lot });
        // `parseFloat(cols[i]?.trim()) || 0`.
        let strike = js::parse_float(cell(i_strike).unwrap_or(""));
        out.insert(
            format!("{segment}:{security_id}"),
            Instrument {
                security_id: security_id.to_string(),
                exchange_segment: segment.to_string(),
                lot_size,
                trading_symbol: cell(i_sym).unwrap_or("").to_string(),
                expiry: cell(i_exp).unwrap_or("").to_string(),
                strike: if strike.is_nan() || strike == 0.0 {
                    0.0
                } else {
                    strike
                },
                option_type: cell(i_opt).unwrap_or("").to_string(),
                instrument_type: cell(i_instr).unwrap_or("").to_string(),
                underlying: cell(i_under).unwrap_or("").to_string(),
            },
        );
    }
    if out.is_empty() {
        return Err("Dhan instrument master parsed to zero instruments".into());
    }
    Ok(out)
}

/// The day-cached index (`getInstrumentIndex()`).
pub struct InstrumentIndex {
    url: String,
    http: reqwest::Client,
    cached: tokio::sync::Mutex<Option<(i64, Arc<Index>)>>,
    /// The contract reverse index, built once per downloaded index.
    contracts: Mutex<Option<(Arc<Index>, Arc<ContractIndex>)>>,
}

impl InstrumentIndex {
    pub fn new(images_base: &str, http: reqwest::Client) -> Self {
        Self {
            url: format!(
                "{}/api-data/api-scrip-master.csv",
                images_base.trim_end_matches('/')
            ),
            http,
            cached: tokio::sync::Mutex::new(None),
            contracts: Mutex::new(None),
        }
    }

    /// The index and its contract reverse index (built once per index, like Node's WeakMap).
    pub async fn with_contracts(&self) -> Result<(Arc<Index>, Arc<ContractIndex>), String> {
        let idx = self.get().await?;
        let mut slot = self.contracts.lock().unwrap_or_else(|p| p.into_inner());
        if let Some((i, c)) = slot.as_ref() {
            if Arc::ptr_eq(i, &idx) {
                return Ok((idx, c.clone()));
            }
        }
        let c = Arc::new(contract_index(&idx));
        *slot = Some((idx.clone(), c.clone()));
        Ok((idx, c))
    }

    /// The whole index, downloading it when the cached copy is missing or a day old. The lock is
    /// held through the download, so concurrent callers share it (Node's in-flight de-dup).
    pub async fn get(&self) -> Result<Arc<Index>, String> {
        let mut slot = self.cached.lock().await;
        let now = crate::time::now_ms();
        if let Some((at, idx)) = slot.as_ref() {
            if now - at < ONE_DAY_MS {
                return Ok(idx.clone());
            }
        }
        let res = self
            .http
            .get(&self.url)
            .timeout(Duration::from_secs(120))
            .send()
            .await
            .map_err(|_| "fetch failed".to_string())?;
        if !res.status().is_success() {
            return Err(format!(
                "Failed to download Dhan instrument master: {}",
                res.status().as_u16()
            ));
        }
        let bytes = res.bytes().await.map_err(|_| "fetch failed".to_string())?;
        let idx = Arc::new(parse_index(&js::decode_text(&bytes))?);
        eprintln!(
            "  proxy-rs: instrument index built: {} instruments",
            idx.len()
        );
        *slot = Some((now, idx.clone()));
        Ok(idx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_the_scrip_master_fixture() {
        let text = std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/tests/fixtures/dhan_scrip_master.csv"
        ))
        .unwrap();
        let idx = parse_index(&text).unwrap();
        let opt = &idx["NSE_FNO:35001"];
        assert_eq!(opt.lot_size, 75.0);
        assert_eq!(opt.trading_symbol, "NIFTY-Oct2025-25000-CE");
        assert_eq!(opt.expiry, "2025-10-28 14:30:00");
        assert_eq!(idx["NSE_EQ:2885"].lot_size, 1.0);
        assert_eq!(idx["IDX_I:13"].expiry, "");
        assert!(idx.contains_key("MCX_COMM:114"));
        assert_eq!(
            (
                opt.strike,
                opt.option_type.as_str(),
                opt.instrument_type.as_str()
            ),
            (25000.0, "CE", "OPTIDX")
        );
        assert_eq!(idx["NSE_EQ:2885"].strike, -0.01);
        assert_eq!(idx["IDX_I:13"].strike, 0.0);
    }

    #[test]
    fn finds_contracts_by_their_terms() {
        let text = std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/tests/fixtures/dhan_scrip_master.csv"
        ))
        .unwrap();
        let idx = parse_index(&text).unwrap();
        let c = contract_index(&idx);
        let find = |sym: &str, exp: &str, k: f64, t: &str, seg: &str| {
            find_contract(&idx, &c, sym, exp, k, t, seg).map(|i| i.security_id.clone())
        };
        assert_eq!(
            find("nifty", "2025-10-28", 25000.0, "CE", "").as_deref(),
            Some("35001")
        );
        assert_eq!(find("NIFTY", "2025-10-28", 25100.0, "CE", ""), None);
        assert_eq!(
            find("SENSEX", "2025-10-30", 80000.0, "PE", "").as_deref(),
            Some("8001")
        );
        assert_eq!(find("SENSEX", "2025-10-30", 80000.0, "PE", "NSE_FNO"), None);
        assert_eq!(
            find("GOLD", "2025-12-05", 0.0, "FUT", "MCX_COMM").as_deref(),
            Some("114")
        );
        // An equity row (XX, EQUITY) and an index are never contracts.
        assert_eq!(c.len(), 3);
        assert_eq!(segment_for_symbol("bankex"), "BSE_FNO");
        assert_eq!(segment_for_symbol("NIFTY"), "NSE_FNO");
    }

    #[test]
    fn to_fixed_matches_js() {
        assert_eq!(to_fixed2(24000.0), "24000.00");
        assert_eq!(to_fixed2(0.125), "0.13");
        assert_eq!(to_fixed2(-0.125), "-0.13");
        assert_eq!(to_fixed2(1.005), "1.00"); // 1.00499999… in binary
        assert_eq!(to_fixed2(-0.0), "0.00");
        assert_eq!(to_fixed2(-0.01), "-0.01");
        assert_eq!(to_fixed2(1e21), "1e+21");
    }

    #[test]
    fn csv_lines_and_failures() {
        assert_eq!(
            split_csv_line(r#"a,"b, ""c""",,d"#),
            vec!["a", r#"b, "c""#, "", "d"]
        );
        assert_eq!(
            parse_index("A,B\n1,2,3,4,5,6,7,8\n").unwrap_err(),
            "Dhan instrument master is missing SEM_SMST_SECURITY_ID / SEM_LOT_UNITS"
        );
        assert_eq!(
            parse_index(
                "SEM_SMST_SECURITY_ID,SEM_LOT_UNITS,SEM_EXM_EXCH_ID,SEM_SEGMENT\n1,75,XYZ,Q\n"
            )
            .unwrap_err(),
            "Dhan instrument master parsed to zero instruments"
        );
        let idx = parse_index(
            "SEM_SMST_SECURITY_ID,SEM_LOT_UNITS,SEM_EXM_EXCH_ID,SEM_SEGMENT\r\n 7 ,abc,NSE,D\r\n",
        )
        .unwrap();
        assert_eq!(idx["NSE_FNO:7"].lot_size, 0.0);
    }
}
