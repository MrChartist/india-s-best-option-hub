//! Authoritative lot sizes from Dhan's instrument master (ports the parts of
//! `server/lib/instrumentLookup.mjs` the order guard uses). The CSV is downloaded from
//! `<dhan_images_base>/api-data/api-scrip-master.csv`, parsed into a `segment:securityId` index
//! and kept in memory for a day (Node also keeps a copy on disk; this port re-downloads after a
//! restart). Concurrent misses share one download.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use crate::js;

const ONE_DAY_MS: i64 = 24 * 60 * 60 * 1000;

#[derive(Debug, Clone, PartialEq)]
pub struct Instrument {
    pub lot_size: f64,
    pub trading_symbol: String,
    /// `SEM_EXPIRY_DATE` as listed ("" when none): the guard only checks it is non-empty.
    pub expiry: String,
}

pub type Index = HashMap<String, Instrument>;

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
        out.insert(
            format!("{segment}:{security_id}"),
            Instrument {
                lot_size,
                trading_symbol: cell(i_sym).unwrap_or("").to_string(),
                expiry: cell(i_exp).unwrap_or("").to_string(),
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
        }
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
