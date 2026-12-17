//! The trading lock (ports `server/lib/tradingLockState.mjs`): whether a NEW position may be
//! opened right now. Exits (panic close / cancel, order cancels and modifications) never look at it.
//!
//! Five states. The record lives in `<trading dir>/trading-lock.json` (Node:
//! `.cache/trading-lock.json`), same JSON shape, so either proxy reads the other's file:
//! - missing file (ENOENT): first run, written and returned as `unlocked` with
//!   `meta: { reason: "first-run" }`;
//! - unreadable file, corrupt JSON, or an unknown state: fails closed as `locked-by-engine-fault`.

use std::io::ErrorKind;
use std::path::PathBuf;
use std::sync::Mutex;

use serde_json::{json, Map, Value};

use crate::js;

pub const UNLOCKED: &str = "unlocked";
pub const LOCKED_BY_USER: &str = "locked-by-user";
pub const LOCKED_BY_MTM_LOSS: &str = "locked-by-mtm-loss";
pub const LOCKED_BY_DAILY_LOSS_LIMIT: &str = "locked-by-daily-loss-limit";
pub const LOCKED_BY_ENGINE_FAULT: &str = "locked-by-engine-fault";

const VALID_STATES: [&str; 5] = [
    UNLOCKED,
    LOCKED_BY_USER,
    LOCKED_BY_MTM_LOSS,
    LOCKED_BY_DAILY_LOSS_LIMIT,
    LOCKED_BY_ENGINE_FAULT,
];

/// `COOLING_PERIOD_MS`: loss-triggered locks need 10 minutes before an unlock may be attempted.
pub const COOLING_PERIOD_MS: f64 = 10.0 * 60.0 * 1000.0;

pub fn is_valid_state(s: &str) -> bool {
    VALID_STATES.contains(&s)
}

fn is_loss_triggered(s: &str) -> bool {
    s == LOCKED_BY_MTM_LOSS || s == LOCKED_BY_DAILY_LOSS_LIMIT
}

fn fail_closed(reason: &str) -> Value {
    json!({ "state": LOCKED_BY_ENGINE_FAULT, "since": null, "meta": null, "reason": reason })
}

/// The lock file. Every read and write goes through one mutex (Node is single-threaded, so its
/// read-then-write sequences are atomic; `guard()` gives the same to a caller here).
pub struct LockStore {
    path: PathBuf,
    io: Mutex<()>,
}

impl LockStore {
    pub fn new(path: PathBuf) -> Self {
        Self {
            path,
            io: Mutex::new(()),
        }
    }

    /// Hold the store for a read-modify-write sequence (`panic-set-lock`).
    pub fn guard(&self) -> std::sync::MutexGuard<'_, ()> {
        self.io.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// `getLockState()`. The caller holds `guard()`.
    pub fn get_locked(&self, now: i64) -> Value {
        let raw = match std::fs::read(&self.path) {
            Ok(b) => b,
            Err(e) if e.kind() == ErrorKind::NotFound => {
                // First run: start unlocked and persist that. Any other failure fails closed.
                let mut meta = Map::new();
                meta.insert("reason".into(), json!("first-run"));
                return self
                    .set_locked(UNLOCKED, Value::Object(meta), now)
                    .unwrap_or_else(|_| fail_closed("Lock file could not be created."));
            }
            Err(_) => return fail_closed("Lock file unreadable."),
        };
        // readFileSync(…, "utf-8"): invalid sequences become U+FFFD, a BOM is kept (and then
        // JSON.parse rejects it, as here).
        let text = String::from_utf8_lossy(&raw);
        let Ok(parsed) = serde_json::from_str::<Value>(&text) else {
            return fail_closed("Lock file is corrupt JSON.");
        };
        let state = match &parsed {
            Value::Object(m) => m.get("state").and_then(Value::as_str),
            _ => None,
        };
        let Some(state) = state.filter(|s| is_valid_state(s)) else {
            return fail_closed("Lock file does not contain a recognised state.");
        };
        let since = js::get(Some(&parsed), "since")
            .and_then(Value::as_f64)
            .filter(|f| f.is_finite())
            .map_or(Value::Null, js::num);
        let meta = js::get(Some(&parsed), "meta")
            .cloned()
            .unwrap_or(Value::Null);
        json!({ "state": state, "since": since, "meta": meta })
    }

    /// `getLockState()`.
    pub fn get(&self, now: i64) -> Value {
        let _g = self.guard();
        self.get_locked(now)
    }

    /// `setLockState(state, meta, now)`: write `{ state, since, meta }` and return it. The caller
    /// holds `guard()`.
    pub fn set_locked(&self, state: &str, meta: Value, now: i64) -> std::io::Result<Value> {
        if !is_valid_state(state) {
            return Err(std::io::Error::new(
                ErrorKind::InvalidInput,
                format!("Unknown trading lock state: {state}"),
            ));
        }
        let record = json!({ "state": state, "since": now, "meta": meta });
        if let Some(dir) = self.path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        std::fs::write(&self.path, js::to_json(&record))?;
        Ok(record)
    }
}

/// `normaliseFigure(value)`: a rupee figure rounded to paise, or `None`.
fn normalise_figure(value: Option<&Value>) -> Option<f64> {
    match value {
        Some(Value::Number(n)) => {
            let f = n.as_f64()?;
            f.is_finite().then(|| js::round(f * 100.0) / 100.0)
        }
        Some(Value::String(s)) => {
            let cleaned: String = s
                .chars()
                .filter(|c| *c != '₹' && *c != ',' && !js::is_js_space(*c))
                .collect();
            let body = cleaned.strip_prefix('-').unwrap_or(&cleaned);
            let (int, frac) = match body.split_once('.') {
                Some((i, f)) => (i, Some(f)),
                None => (body, None),
            };
            let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
            if !digits(int) || frac.is_some_and(|f| !digits(f)) {
                return None;
            }
            Some(js::round(js::parse_float(&cleaned) * 100.0) / 100.0)
        }
        _ => None,
    }
}

/// `requestUnlock(currentState, typedFigure, actualRealisedLoss, coolingElapsedMs)`: pure check,
/// `Ok(())` or the refusal reason.
pub fn request_unlock(
    current_state: &str,
    typed_figure: Option<&Value>,
    actual_realised_loss: Option<&Value>,
    cooling_elapsed_ms: f64,
    required_cooling_ms: f64,
) -> Result<(), String> {
    if current_state == UNLOCKED || current_state == LOCKED_BY_USER {
        return Ok(());
    }
    if !is_loss_triggered(current_state) {
        return Err(format!(
            "{current_state} cannot be cleared with requestUnlock — it needs operator intervention."
        ));
    }
    let elapsed = if cooling_elapsed_ms.is_finite() {
        cooling_elapsed_ms
    } else {
        0.0
    };
    if elapsed < required_cooling_ms {
        let remaining = required_cooling_ms - elapsed;
        return Err(format!(
            "Cooling period not elapsed — {}s remaining.",
            js::number_to_string((remaining / 1000.0).ceil())
        ));
    }
    match (
        normalise_figure(typed_figure),
        normalise_figure(actual_realised_loss),
    ) {
        (Some(t), Some(a)) if t == a => Ok(()),
        _ => Err("Typed figure does not match the realised loss — unlock refused.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!(
            "proxy-rs-lock-{tag}-{}-{}",
            std::process::id(),
            crate::time::now_ms()
        ));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn missing_file_is_first_run_unlocked_and_persisted() {
        let dir = temp("first");
        let s = LockStore::new(dir.join("sub").join("trading-lock.json"));
        let v = s.get(1_700_000_000_000);
        assert_eq!(
            js::to_json(&v),
            r#"{"state":"unlocked","since":1700000000000,"meta":{"reason":"first-run"}}"#
        );
        let on_disk = std::fs::read_to_string(dir.join("sub/trading-lock.json")).unwrap();
        assert_eq!(on_disk, js::to_json(&v));
        // A second read returns the stored record, not a new first-run.
        assert_eq!(s.get(1)["since"].as_f64(), Some(1_700_000_000_000.0));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupt_unreadable_or_unknown_fail_closed() {
        let dir = temp("bad");
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("trading-lock.json");
        let s = LockStore::new(p.clone());
        for (content, reason) in [
            ("{not json", "Lock file is corrupt JSON."),
            ("", "Lock file is corrupt JSON."),
            (
                r#"{"state":"maybe"}"#,
                "Lock file does not contain a recognised state.",
            ),
            (
                r#"["unlocked"]"#,
                "Lock file does not contain a recognised state.",
            ),
            ("null", "Lock file does not contain a recognised state."),
        ] {
            std::fs::write(&p, content).unwrap();
            let v = s.get(5);
            assert_eq!(
                js::to_json(&v),
                format!(
                    r#"{{"state":"locked-by-engine-fault","since":null,"meta":null,"reason":"{reason}"}}"#
                ),
                "{content}"
            );
        }
        // A directory where the file should be: unreadable, not first-run.
        std::fs::remove_file(&p).unwrap();
        std::fs::create_dir_all(&p).unwrap();
        assert_eq!(s.get(5)["reason"], "Lock file unreadable.");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn valid_records_round_trip() {
        let dir = temp("ok");
        let s = LockStore::new(dir.join("trading-lock.json"));
        let _g = s.guard();
        let rec = s
            .set_locked(LOCKED_BY_USER, json!({ "by": "C1" }), 42)
            .unwrap();
        assert_eq!(
            js::to_json(&rec),
            r#"{"state":"locked-by-user","since":42,"meta":{"by":"C1"}}"#
        );
        assert_eq!(js::to_json(&s.get_locked(0)), js::to_json(&rec));
        std::fs::write(
            dir.join("trading-lock.json"),
            r#"{"state":"unlocked","since":"x"}"#,
        )
        .unwrap();
        assert_eq!(
            js::to_json(&s.get_locked(0)),
            r#"{"state":"unlocked","since":null,"meta":null}"#
        );
        assert!(s.set_locked("open", Value::Null, 1).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn unlock_ritual() {
        let n = |x: f64| json!(x);
        assert!(request_unlock(UNLOCKED, None, None, 0.0, COOLING_PERIOD_MS).is_ok());
        assert!(request_unlock(LOCKED_BY_USER, None, None, 0.0, COOLING_PERIOD_MS).is_ok());
        assert_eq!(
            request_unlock(LOCKED_BY_ENGINE_FAULT, None, None, 1e9, COOLING_PERIOD_MS).unwrap_err(),
            "locked-by-engine-fault cannot be cleared with requestUnlock — it needs operator intervention."
        );
        assert_eq!(
            request_unlock(
                LOCKED_BY_MTM_LOSS,
                Some(&n(1.0)),
                Some(&n(1.0)),
                1000.5,
                COOLING_PERIOD_MS
            )
            .unwrap_err(),
            "Cooling period not elapsed — 599s remaining."
        );
        assert_eq!(
            request_unlock(LOCKED_BY_MTM_LOSS, None, None, f64::NAN, COOLING_PERIOD_MS)
                .unwrap_err(),
            "Cooling period not elapsed — 600s remaining."
        );
        let ok = |typed: Value, actual: Value| {
            request_unlock(
                LOCKED_BY_DAILY_LOSS_LIMIT,
                Some(&typed),
                Some(&actual),
                COOLING_PERIOD_MS,
                COOLING_PERIOD_MS,
            )
        };
        assert!(ok(json!("₹12,345.50"), json!(12345.5)).is_ok());
        assert!(ok(json!(" -12 345 "), json!("-12345")).is_ok());
        assert!(ok(json!(100.004), json!("100")).is_ok());
        assert_eq!(
            ok(json!("12,345.5x"), json!(12345.5)).unwrap_err(),
            "Typed figure does not match the realised loss — unlock refused."
        );
        assert!(ok(json!("1e3"), json!(1000)).is_err());
        assert!(ok(json!(".5"), json!(0.5)).is_err());
        assert!(ok(json!(5), Value::Null).is_err());
        assert!(ok(json!(true), json!(1)).is_err());
    }
}
