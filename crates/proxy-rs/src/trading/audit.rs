//! Append-only audit trail (ports `server/lib/auditLog.mjs` and `makeSafeAuditWriter` in
//! proxy-server.mjs): one NDJSON line per event in `<trading dir>/audit/<IST yyyy-mm-dd>.ndjson`
//! (Node: `.cache/audit/`). Lines already on disk are never read back or rewritten.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde_json::{Map, Value};

use crate::js;
use crate::time::{iso_of_days, DAY_MS};

const IST_OFFSET_MS: i64 = 19_800_000;

/// `istDayKey(new Date(ts))`.
pub fn ist_day_key(ts_ms: f64) -> String {
    let t = ts_ms.floor() as i64 + IST_OFFSET_MS;
    iso_of_days(t.div_euclid(DAY_MS))
}

pub struct AuditLog {
    dir: PathBuf,
    io: Mutex<()>,
}

impl AuditLog {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            io: Mutex::new(()),
        }
    }

    /// `appendAuditEvent(event)`: `{ ...event, ts, payload }` (ts defaults to now, payload to null).
    pub fn append(&self, event: Map<String, Value>, now: i64) -> Result<(), String> {
        if !js::truthy(event.get("intentId")) {
            return Err("appendAuditEvent requires event.intentId".into());
        }
        if !js::truthy(event.get("type")) {
            return Err("appendAuditEvent requires event.type".into());
        }
        let ts = event
            .get("ts")
            .and_then(Value::as_f64)
            .filter(|f| f.is_finite())
            .unwrap_or(now as f64);
        let mut record = event;
        record.insert("ts".into(), js::num(ts));
        let payload = record.get("payload").cloned().unwrap_or(Value::Null);
        record.insert("payload".into(), payload);
        let line = format!("{}\n", js::to_json(&Value::Object(record)));
        let _g = self.io.lock().unwrap_or_else(|p| p.into_inner());
        write_line(&self.dir, &ist_day_key(ts), &line).map_err(|e| e.to_string())
    }
}

fn write_line(dir: &Path, day: &str, line: &str) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join(format!("{day}.ndjson")))?;
    f.write_all(line.as_bytes())
}

/// `{ intentId, type, payload }`, the shape every caller builds.
pub fn event(intent_id: &str, kind: &str, payload: Value) -> Map<String, Value> {
    let mut m = Map::new();
    m.insert("intentId".into(), Value::String(intent_id.to_string()));
    m.insert("type".into(), Value::String(kind.to_string()));
    m.insert("payload".into(), payload);
    m
}

/// `makeSafeAuditWriter()`: on the panic paths a failed audit write never stops the exit; the
/// failures are reported in the answer (`auditFailures`) and on stderr instead.
pub struct SafeAudit<'a> {
    log: &'a AuditLog,
    now: Box<dyn Fn() -> i64 + Send + Sync + 'a>,
    failures: Mutex<Vec<Value>>,
}

impl<'a> SafeAudit<'a> {
    pub fn new(log: &'a AuditLog, now: impl Fn() -> i64 + Send + Sync + 'a) -> Self {
        Self {
            log,
            now: Box::new(now),
            failures: Mutex::new(Vec::new()),
        }
    }

    pub fn write(&self, intent_id: &str, kind: &str, payload: Value) {
        if let Err(reason) = self
            .log
            .append(event(intent_id, kind, payload), (self.now)())
        {
            let reason = js::truncate(&reason, 160);
            eprintln!(
                "  proxy-rs: audit log write failed during panic ({kind}): {reason}. Continuing the exit."
            );
            let mut f = Map::new();
            f.insert("type".into(), Value::String(kind.to_string()));
            f.insert("reason".into(), Value::String(reason));
            self.failures
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .push(Value::Object(f));
        }
    }

    pub fn failures(&self) -> Vec<Value> {
        self.failures
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn ist_day_boundaries() {
        // 18:29:59.999 UTC is still the same IST day; 18:30 UTC is the next one.
        assert_eq!(ist_day_key(1_761_071_399_999.0), "2025-10-21");
        assert_eq!(ist_day_key(1_761_071_400_000.0), "2025-10-22");
    }

    #[test]
    fn appends_lines_with_ts_and_payload() {
        let dir = std::env::temp_dir().join(format!(
            "proxy-rs-audit-{}-{}",
            std::process::id(),
            crate::time::now_ms()
        ));
        let log = AuditLog::new(dir.clone());
        log.append(event("i1", "A", json!({ "x": 1 })), 1_761_021_000_000)
            .unwrap();
        let mut e = Map::new();
        e.insert("intentId".into(), json!("i2"));
        e.insert("type".into(), json!("B"));
        log.append(e, 1_761_021_000_001).unwrap();
        let text = std::fs::read_to_string(dir.join("2025-10-21.ndjson")).unwrap();
        assert_eq!(
            text,
            "{\"intentId\":\"i1\",\"type\":\"A\",\"payload\":{\"x\":1},\"ts\":1761021000000}\n{\"intentId\":\"i2\",\"type\":\"B\",\"ts\":1761021000001,\"payload\":null}\n"
        );
        assert_eq!(
            log.append(event("", "A", Value::Null), 1).unwrap_err(),
            "appendAuditEvent requires event.intentId"
        );
        assert_eq!(
            log.append(event("i", "", Value::Null), 1).unwrap_err(),
            "appendAuditEvent requires event.type"
        );
        let _ = std::fs::remove_dir_all(&dir);

        // A file where the directory should be: the safe writer records the failure and goes on.
        let blocked = std::env::temp_dir().join(format!(
            "proxy-rs-audit-blocked-{}-{}",
            std::process::id(),
            crate::time::now_ms()
        ));
        std::fs::write(&blocked, "x").unwrap();
        let bad = AuditLog::new(blocked.clone());
        let safe = SafeAudit::new(&bad, || 1_761_021_000_000);
        safe.write("i", "PANIC_X", Value::Null);
        let f = safe.failures();
        assert_eq!(f.len(), 1);
        assert_eq!(f[0]["type"], "PANIC_X");
        let _ = std::fs::remove_file(&blocked);
    }
}
