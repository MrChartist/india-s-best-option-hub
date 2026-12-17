//! Input whitelists (ports `vSymbol`, `vExpiry`, `vDate`, `vInt`, `vEnum`, `toIso`, `isoToNse`).

use std::sync::LazyLock;

use regex::Regex;

use crate::error::{ProxyError, Result};
use crate::js::{self, truncate};
use crate::time::is_real_date;

static SYMBOL_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[A-Z0-9&-]{1,20}$").unwrap());
static ISO_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$").unwrap());
static NSE_DATE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[0-9]{1,2}-[A-Za-z]{3}-[0-9]{4}$").unwrap());
static TO_ISO_1: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^([0-9]{4})-([0-9]{2})-([0-9]{2})").unwrap());
static TO_ISO_2: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!(
        r"^([0-9]{{1,2}})(?:-|{ws})([A-Za-z]{{3}})[A-Za-z]*(?:-|{ws})([0-9]{{4}})$",
        ws = js::RE_WS
    ))
    .unwrap()
});
static TO_ISO_3: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^([0-9]{2})-([0-9]{2})-([0-9]{4})$").unwrap());

pub const MON_NAMES: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

fn month_of(name: &str) -> Option<usize> {
    let l = name.to_ascii_lowercase();
    MON_NAMES
        .iter()
        .position(|m| m.to_ascii_lowercase() == l)
        .map(|i| i + 1)
}

/// `truncate(v, n)` of a raw query value (`null` → "").
fn raw(v: Option<&str>, n: usize) -> String {
    truncate(v.unwrap_or(""), n)
}

/// `vSymbol(v, fallback)`.
pub fn v_symbol(v: Option<&str>, fallback: Option<&str>) -> Result<String> {
    let s = js::trim(v.or(fallback).unwrap_or("")).to_uppercase();
    if !SYMBOL_RE.is_match(&s) {
        return Err(ProxyError::Input(format!("Invalid symbol: {}", raw(v, 30))));
    }
    Ok(s)
}

/// `toIso(input)`: "21-Oct-2025" | "2025-10-21" | "21-10-2025" → "2025-10-21"; "" when unparseable.
pub fn to_iso(input: &str) -> String {
    let s = js::trim(input);
    if let Some(m) = TO_ISO_1.captures(s) {
        return format!("{}-{}-{}", &m[1], &m[2], &m[3]);
    }
    if let Some(m) = TO_ISO_2.captures(s) {
        if let Some(mon) = month_of(&m[2]) {
            return format!("{}-{mon:02}-{:0>2}", &m[3], &m[1]);
        }
    }
    if let Some(m) = TO_ISO_3.captures(s) {
        return format!("{}-{}-{}", &m[3], &m[2], &m[1]);
    }
    String::new()
}

/// `toIso(v)` for a JSON value (`String(input ?? "")`).
pub fn to_iso_value(v: Option<&serde_json::Value>) -> String {
    to_iso(&js::str_nullish(v))
}

/// `isoToNse("2025-10-21")` → "21-Oct-2025" (out-of-range months print "undefined", as in JS).
pub fn iso_to_nse(iso: &str) -> String {
    let mut parts = iso.split('-').map(js::number_from_str);
    let y = parts.next().unwrap_or(f64::NAN);
    let mo = parts.next().unwrap_or(f64::NAN);
    let d = parts.next().unwrap_or(f64::NAN);
    let mon = if (1.0..=12.0).contains(&mo) && mo.fract() == 0.0 {
        MON_NAMES[mo as usize - 1]
    } else {
        "undefined"
    };
    format!(
        "{:0>2}-{mon}-{}",
        js::number_to_string(d),
        js::number_to_string(y)
    )
}

/// `vExpiry(v)` (optional).
pub fn v_expiry(v: Option<&str>) -> Result<String> {
    let Some(v) = v.filter(|s| !s.is_empty()) else {
        return Ok(String::new());
    };
    let s = js::trim(v);
    let bad = || ProxyError::Input(format!("Invalid expiry: {}", truncate(v, 30)));
    if !ISO_RE.is_match(s) && !NSE_DATE_RE.is_match(s) {
        return Err(bad());
    }
    let iso = to_iso(s);
    if iso.is_empty() {
        return Err(bad());
    }
    Ok(iso)
}

/// `vDate(v)` (optional).
pub fn v_date(v: Option<&str>) -> Result<String> {
    let Some(v) = v.filter(|s| !s.is_empty()) else {
        return Ok(String::new());
    };
    let s = js::trim(v);
    if !ISO_RE.is_match(s) {
        return Err(ProxyError::Input(format!(
            "Invalid date (use yyyy-mm-dd): {}",
            truncate(v, 30)
        )));
    }
    if !is_real_date(s) {
        return Err(ProxyError::Input(format!("Invalid date: {s}")));
    }
    Ok(s.to_string())
}

/// `vInt(v, { min, max, fallback })`.
pub fn v_int(v: Option<&str>, min: i64, max: i64, fallback: i64) -> Result<i64> {
    let Some(v) = v.filter(|s| !s.is_empty()) else {
        return Ok(fallback);
    };
    let n = js::number_from_str(v);
    if n.fract() != 0.0 || !n.is_finite() || n < min as f64 || n > max as f64 {
        return Err(ProxyError::Input(format!(
            "Expected an integer between {min} and {max}"
        )));
    }
    Ok(n as i64)
}

/// `vEnum(v, set, fallback, label)`.
pub fn v_enum(v: Option<&str>, set: &[&str], fallback: &str, label: &str) -> Result<String> {
    let s = match v {
        None | Some("") => fallback,
        Some(s) => s,
    };
    if !set.contains(&s) {
        return Err(ProxyError::Input(format!(
            "Invalid {label}: {}",
            truncate(v.unwrap_or(""), 20)
        )));
    }
    Ok(s.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_conversions() {
        assert_eq!(to_iso("21-Oct-2025"), "2025-10-21");
        assert_eq!(to_iso("1 October 2025"), "2025-10-01");
        assert_eq!(to_iso("2025-10-21T00:00"), "2025-10-21");
        assert_eq!(to_iso("21-10-2025"), "2025-10-21");
        assert_eq!(to_iso("21-Foo-2025"), "");
        assert_eq!(iso_to_nse("2025-10-07"), "07-Oct-2025");
        assert_eq!(iso_to_nse("2025-13-45"), "45-undefined-2025");
    }

    #[test]
    fn validators() {
        assert_eq!(v_symbol(Some(" nifty "), None).unwrap(), "NIFTY");
        assert_eq!(v_symbol(None, Some("NIFTY")).unwrap(), "NIFTY");
        assert_eq!(
            v_symbol(Some("bad sym"), None).unwrap_err().message(),
            "Invalid symbol: bad sym"
        );
        assert_eq!(
            v_symbol(None, None).unwrap_err().message(),
            "Invalid symbol: "
        );
        assert_eq!(v_expiry(Some("21-Oct-2025")).unwrap(), "2025-10-21");
        assert_eq!(
            v_expiry(Some("x")).unwrap_err().message(),
            "Invalid expiry: x"
        );
        assert_eq!(
            v_date(Some("2025-02-30")).unwrap_err().message(),
            "Invalid date: 2025-02-30"
        );
        assert_eq!(v_int(Some("10"), 1, 60, 20).unwrap(), 10);
        assert_eq!(
            v_int(Some("1.5"), 1, 60, 20).unwrap_err().message(),
            "Expected an integer between 1 and 60"
        );
        assert_eq!(
            v_enum(Some("W"), &["1", "D"], "D", "interval")
                .unwrap_err()
                .message(),
            "Invalid interval: W"
        );
        assert_eq!(v_enum(None, &["1", "D"], "D", "interval").unwrap(), "D");
    }
}
