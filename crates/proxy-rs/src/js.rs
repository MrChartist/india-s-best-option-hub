//! JavaScript-compatible primitives, so responses match the Node proxy byte for byte.
//!
//! The Node proxy builds its answers with JavaScript semantics: `JSON.stringify` number formatting
//! and key order, `||` / `??` truthiness, `String(v)`, `parseFloat`, `Math.round`, `.trim()`,
//! `encodeURIComponent` and `.length` counted in UTF-16 code units. Everything here reproduces
//! those rules for `serde_json::Value`, so the ported handlers can be written as a direct
//! transliteration of the Node code.

use serde_json::{Map, Value};

// ── JSON.stringify ────────────────────────────────────────────────────────────────────────────

/// `JSON.stringify(value)`: JS number formatting, JS property order (array-index keys first, in
/// ascending order, then insertion order) and JS string escaping.
pub fn to_json(v: &Value) -> String {
    let mut out = String::with_capacity(256);
    write_json(v, &mut out);
    out
}

fn write_json(v: &Value, out: &mut String) {
    match v {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Number(n) => {
            let f = n.as_f64().unwrap_or(f64::NAN);
            if f.is_finite() {
                out.push_str(&number_to_string(f));
            } else {
                out.push_str("null");
            }
        }
        Value::String(s) => write_json_str(s, out),
        Value::Array(a) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_json(x, out);
            }
            out.push(']');
        }
        Value::Object(m) => {
            out.push('{');
            for (i, (k, x)) in entries(m).into_iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_json_str(k, out);
                out.push(':');
                write_json(x, out);
            }
            out.push('}');
        }
    }
}

fn write_json_str(s: &str, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{8}' => out.push_str("\\b"),
            '\u{c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
}

/// Whether a property key is an array index (JS orders those first, ascending).
fn array_index(k: &str) -> Option<u32> {
    if k.is_empty()
        || k.len() > 10
        || (k.len() > 1 && k.starts_with('0'))
        || !k.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let n: u64 = k.parse().ok()?;
    (n < u64::from(u32::MAX)).then_some(n as u32)
}

/// `Object.entries(obj)`: array-index keys first (ascending), then the rest in insertion order.
pub fn entries(m: &Map<String, Value>) -> Vec<(&String, &Value)> {
    let mut idx: Vec<(u32, &String, &Value)> = Vec::new();
    let mut rest: Vec<(&String, &Value)> = Vec::with_capacity(m.len());
    for (k, v) in m {
        match array_index(k) {
            Some(n) => idx.push((n, k, v)),
            None => rest.push((k, v)),
        }
    }
    if idx.is_empty() {
        return rest;
    }
    idx.sort_by_key(|(n, _, _)| *n);
    idx.into_iter()
        .map(|(_, k, v)| (k, v))
        .chain(rest)
        .collect()
}

/// `Number.prototype.toString()` for a finite double (ECMA-262 Number::toString, radix 10).
pub fn number_to_string(x: f64) -> String {
    if x.is_nan() {
        return "NaN".into();
    }
    if x == 0.0 {
        return "0".into(); // also -0
    }
    if x.is_infinite() {
        return if x > 0.0 { "Infinity" } else { "-Infinity" }.into();
    }
    // Rust's `{:e}` gives the shortest round-tripping digits, like V8.
    let sci = format!("{:e}", x.abs());
    let (mant, exp) = sci.split_once('e').unwrap_or((&sci, "0"));
    let exp: i32 = exp.parse().unwrap_or(0);
    let digits: String = mant.chars().filter(|c| *c != '.').collect();
    let k = digits.len() as i32;
    let n = exp + 1;
    let body = if k <= n && n <= 21 {
        format!("{digits}{}", "0".repeat((n - k) as usize))
    } else if 0 < n && n <= 21 {
        format!("{}.{}", &digits[..n as usize], &digits[n as usize..])
    } else if -6 < n && n <= 0 {
        format!("0.{}{digits}", "0".repeat((-n) as usize))
    } else {
        let e = n - 1;
        let sign = if e >= 0 { '+' } else { '-' };
        if k == 1 {
            format!("{digits}e{sign}{}", e.abs())
        } else {
            format!("{}.{}e{sign}{}", &digits[..1], &digits[1..], e.abs())
        }
    };
    if x < 0.0 {
        format!("-{body}")
    } else {
        body
    }
}

/// A JSON number from a double (non-finite becomes `null`, as `JSON.stringify` does).
pub fn num(x: f64) -> Value {
    serde_json::Number::from_f64(x)
        .map(Value::Number)
        .unwrap_or(Value::Null)
}

// ── Property access, truthiness and coercion ──────────────────────────────────────────────────

/// `v?.[key]` for a JSON value: object properties and array indices. `None` is `undefined`.
pub fn get<'a>(v: Option<&'a Value>, key: &str) -> Option<&'a Value> {
    match v? {
        Value::Object(m) => m.get(key),
        Value::Array(a) => array_index(key).and_then(|i| a.get(i as usize)),
        _ => None,
    }
}

/// `v?.[i]` for an array.
pub fn idx(v: Option<&Value>, i: usize) -> Option<&Value> {
    match v? {
        Value::Array(a) => a.get(i),
        Value::Object(m) => m.get(&i.to_string()),
        _ => None,
    }
}

/// JS truthiness (`undefined` is `None`).
pub fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// `a || b`.
pub fn or<'a>(a: Option<&'a Value>, b: Option<&'a Value>) -> Option<&'a Value> {
    if truthy(a) {
        a
    } else {
        b
    }
}

/// `a ?? b`.
pub fn nullish<'a>(a: Option<&'a Value>, b: Option<&'a Value>) -> Option<&'a Value> {
    match a {
        None | Some(Value::Null) => b,
        _ => a,
    }
}

/// `String(v)` (`undefined` → "undefined").
pub fn to_string(v: Option<&Value>) -> String {
    match v {
        None => "undefined".into(),
        Some(Value::Null) => "null".into(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Number(n)) => number_to_string(n.as_f64().unwrap_or(f64::NAN)),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(a)) => a
            .iter()
            .map(|x| match x {
                Value::Null => String::new(),
                other => to_string(Some(other)),
            })
            .collect::<Vec<_>>()
            .join(","),
        Some(Value::Object(_)) => "[object Object]".into(),
    }
}

/// `String(v || "")`.
pub fn str_or_empty(v: Option<&Value>) -> String {
    if truthy(v) {
        to_string(v)
    } else {
        String::new()
    }
}

/// `String(v ?? "")`.
pub fn str_nullish(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) => String::new(),
        other => to_string(other),
    }
}

/// `x.length` when it is truthy (arrays and strings), else 0.
pub fn length(v: Option<&Value>) -> usize {
    match v {
        Some(Value::Array(a)) => a.len(),
        Some(Value::String(s)) => utf16_len(s),
        _ => 0,
    }
}

/// `{ ...v }` as an object (arrays and strings spread to index keys, primitives to `{}`).
pub fn spread(v: &Value) -> Map<String, Value> {
    match v {
        Value::Object(m) => m.clone(),
        Value::Array(a) => a
            .iter()
            .enumerate()
            .map(|(i, x)| (i.to_string(), x.clone()))
            .collect(),
        Value::String(s) => s
            .chars()
            .enumerate()
            .map(|(i, c)| (i.to_string(), Value::String(c.to_string())))
            .collect(),
        _ => Map::new(),
    }
}

/// Clone of an optional value, `undefined` (None) included: for `{ key: v }` where an undefined
/// `v` drops the key.
pub fn set_opt(m: &mut Map<String, Value>, key: &str, v: Option<Value>) {
    match v {
        Some(v) => {
            m.insert(key.to_string(), v);
        }
        None => {
            // `{ ...r, key: undefined }` keeps the slot but JSON.stringify skips it: same as removing.
            m.shift_remove(key);
        }
    }
}

// ── Numbers ───────────────────────────────────────────────────────────────────────────────────

/// `toNum(v)` from proxy-server.mjs: numbers pass if finite, everything else goes through
/// `parseFloat(String(v ?? "").replace(/,/g, "").trim())`, and NaN becomes 0.
pub fn to_num(v: Option<&Value>) -> f64 {
    if let Some(Value::Number(n)) = v {
        let f = n.as_f64().unwrap_or(0.0);
        return if f.is_finite() { f } else { 0.0 };
    }
    let s = str_nullish(v).replace(',', "");
    let n = parse_float(trim(&s));
    if n.is_finite() {
        n
    } else {
        0.0
    }
}

/// `parseFloat(s)`: the longest numeric prefix after leading whitespace; NaN when none.
pub fn parse_float(s: &str) -> f64 {
    let s = s.trim_start_matches(is_js_space);
    let b = s.as_bytes();
    let mut i = 0;
    if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
        i += 1;
    }
    if s[i..].starts_with("Infinity") {
        return if b.first() == Some(&b'-') {
            f64::NEG_INFINITY
        } else {
            f64::INFINITY
        };
    }
    let int_start = i;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    let mut digits = i - int_start;
    if i < b.len() && b[i] == b'.' {
        let frac_start = i + 1;
        let mut j = frac_start;
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
        }
        if digits > 0 || j > frac_start {
            digits += j - frac_start;
            i = j;
        }
    }
    if digits == 0 {
        return f64::NAN;
    }
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        let mut j = i + 1;
        if j < b.len() && (b[j] == b'+' || b[j] == b'-') {
            j += 1;
        }
        let exp_start = j;
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
        }
        if j > exp_start {
            i = j;
        }
    }
    let mut lit = s[..i].to_string();
    if lit.ends_with('.') {
        lit.pop();
    }
    lit.parse::<f64>().unwrap_or(f64::NAN)
}

/// `Number(s)` for a string (used for Retry-After).
pub fn number_from_str(s: &str) -> f64 {
    let t = trim(s);
    if t.is_empty() {
        return 0.0;
    }
    for (prefix, radix) in [
        ("0x", 16),
        ("0X", 16),
        ("0o", 8),
        ("0O", 8),
        ("0b", 2),
        ("0B", 2),
    ] {
        if let Some(rest) = t.strip_prefix(prefix) {
            return u64::from_str_radix(rest, radix)
                .map(|n| n as f64)
                .unwrap_or(f64::NAN);
        }
    }
    let unsigned = t.trim_start_matches(['+', '-']);
    if unsigned == "Infinity" && t.len() - unsigned.len() <= 1 {
        return if t.starts_with('-') {
            f64::NEG_INFINITY
        } else {
            f64::INFINITY
        };
    }
    let valid = {
        let body = if t.len() - unsigned.len() <= 1 {
            unsigned
        } else {
            "x"
        };
        let (mant, exp) = match body.find(['e', 'E']) {
            Some(p) => (&body[..p], Some(&body[p + 1..])),
            None => (body, None),
        };
        let mut parts = mant.splitn(2, '.');
        let int = parts.next().unwrap_or("");
        let frac = parts.next();
        let mant_ok = int.bytes().all(|c| c.is_ascii_digit())
            && frac.is_none_or(|f| f.bytes().all(|c| c.is_ascii_digit()))
            && (!int.is_empty() || frac.is_some_and(|f| !f.is_empty()));
        let exp_ok = exp.is_none_or(|e| {
            let e = e.strip_prefix(['+', '-']).unwrap_or(e);
            !e.is_empty() && e.bytes().all(|c| c.is_ascii_digit())
        });
        mant_ok && exp_ok
    };
    if !valid {
        return f64::NAN;
    }
    t.parse::<f64>().unwrap_or(f64::NAN)
}

/// `Number(v)` for a JSON value (`undefined` → NaN, `null` → 0, arrays via `String(v)`).
pub fn number_of(v: Option<&Value>) -> f64 {
    match v {
        None | Some(Value::Object(_)) => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(b)) => f64::from(u8::from(*b)),
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => number_from_str(s),
        Some(a @ Value::Array(_)) => number_from_str(&to_string(Some(a))),
    }
}

/// `Math.round(x)`: halves round towards +∞.
pub fn round(x: f64) -> f64 {
    if !x.is_finite() {
        return x;
    }
    let f = x.floor();
    if x - f >= 0.5 {
        f + 1.0
    } else {
        f
    }
}

/// `Math.round(toNum(v) * 100) / 100` (`n2` / `r2` in proxy-server.mjs).
pub fn n2(v: Option<&Value>) -> f64 {
    round(to_num(v) * 100.0) / 100.0
}

// ── Strings ───────────────────────────────────────────────────────────────────────────────────

/// JS `\s` / `String.prototype.trim` whitespace (WhiteSpace + LineTerminator).
pub fn is_js_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200a}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202f}'
                | '\u{205f}'
                | '\u{3000}'
                | '\u{feff}'
    )
}

/// The same class for the `regex` crate (its `\s` differs from JS: U+0085 in, U+FEFF out).
pub const RE_WS: &str = r"[\t\n\x0B\x0C\r \x{A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]";

/// `s.trim()`.
pub fn trim(s: &str) -> &str {
    s.trim_matches(is_js_space)
}

/// String length in UTF-16 code units (JS `.length`).
pub fn utf16_len(s: &str) -> usize {
    s.chars().map(char::len_utf16).sum()
}

/// `truncate(s, n)` from proxy-server.mjs: at most `n` UTF-16 units, then "…".
pub fn truncate(s: &str, n: usize) -> String {
    if utf16_len(s) <= n {
        return s.to_string();
    }
    let mut out = String::new();
    let mut used = 0;
    for c in s.chars() {
        if used + c.len_utf16() > n {
            break;
        }
        used += c.len_utf16();
        out.push(c);
    }
    out.push('…');
    out
}

/// `encodeURIComponent(s)`.
pub fn encode_uri_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// `res.text()`: UTF-8 with replacement characters and a leading BOM removed.
pub fn decode_text(bytes: &[u8]) -> String {
    let s = String::from_utf8_lossy(bytes);
    s.strip_prefix('\u{feff}').unwrap_or(&s).to_string()
}

/// `buf.toString("utf8")`: like `decode_text` but a BOM is kept.
pub fn buffer_to_string(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn numbers_format_like_v8() {
        let cases: &[(f64, &str)] = &[
            (0.0, "0"),
            (-0.0, "0"),
            (1.0, "1"),
            (100.0, "100"),
            (-12.5, "-12.5"),
            (0.1, "0.1"),
            (0.000001, "0.000001"),
            (0.0000001, "1e-7"),
            (1e21, "1e+21"),
            (1.5e21, "1.5e+21"),
            (123456789012345680000.0, "123456789012345680000"),
            (1797512962997.0, "1797512962997"),
            (25321.35, "25321.35"),
            (0.30000000000000004, "0.30000000000000004"),
            (4.015380418, "4.015380418"),
        ];
        for (x, want) in cases {
            assert_eq!(number_to_string(*x), *want, "{x}");
        }
    }

    #[test]
    fn json_matches_stringify() {
        let v: Value = serde_json::from_str(
            r#"{"b":1.0,"10":2,"a":"x\u0001\"/é","2":[1e2,null,true],"x":12345678901234567890}"#,
        )
        .unwrap();
        assert_eq!(
            to_json(&v),
            r#"{"2":[100,null,true],"10":2,"b":1,"a":"x\u0001\"/é","x":12345678901234567000}"#
        );
    }

    #[test]
    fn parse_float_prefixes() {
        assert_eq!(parse_float("12.5abc"), 12.5);
        assert_eq!(parse_float("  -3e2x"), -300.0);
        assert_eq!(parse_float(".5"), 0.5);
        assert_eq!(parse_float("5."), 5.0);
        assert_eq!(parse_float("1e"), 1.0);
        assert!(parse_float("abc").is_nan());
        assert!(parse_float("-").is_nan());
        assert_eq!(to_num(Some(&json!("1,234.50"))), 1234.5);
        assert_eq!(to_num(Some(&json!([5]))), 5.0);
        assert_eq!(to_num(Some(&json!(null))), 0.0);
        assert_eq!(to_num(None), 0.0);
        assert_eq!(to_num(Some(&json!("-"))), 0.0);
    }

    #[test]
    fn number_parses_like_js() {
        assert_eq!(number_from_str(" 5 "), 5.0);
        assert_eq!(number_from_str("0x10"), 16.0);
        assert!(number_from_str("5s").is_nan());
        assert!(number_from_str("Wed, 21 Oct 2015 07:28:00 GMT").is_nan());
        assert_eq!(number_from_str("1e3"), 1000.0);
    }

    #[test]
    fn rounding_and_strings() {
        assert_eq!(round(2.5), 3.0);
        assert_eq!(round(-2.5), -2.0);
        assert_eq!(round(0.49999999999999994), 0.0);
        assert_eq!(n2(Some(&json!(1.005))), 1.0); // 100.49999999999999 → 100
        assert_eq!(truncate("abcdef", 3), "abc…");
        assert_eq!(truncate("abc", 3), "abc");
        assert_eq!(encode_uri_component("^NSEI M&M"), "%5ENSEI%20M%26M");
        assert_eq!(trim("\u{feff} x \u{a0}"), "x");
        assert_eq!(to_string(Some(&json!([1, null, "a"]))), "1,,a");
    }
}
