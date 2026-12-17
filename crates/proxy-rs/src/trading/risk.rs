//! The server-side risk engine (ports `server/lib/riskEngine.mjs`, `riskMath.mjs`,
//! `positionStateMachine.mjs`, `riskArmValidation.mjs` and `deadManSwitch.mjs`).
//!
//! Armed legs carry a spot-referenced SL / target. Every Dhan tick that carries a price (the
//! in-process tick channel, Node's `tickBus`) is evaluated against them; two consecutive ticks
//! past a level fire the exit. ARMED → TRIGGERED is a compare-and-set under the engine's mutex,
//! so two ticks can never both fire one leg. The exit executor is a stub, as in Node: a trigger
//! moves the leg to EXIT_FAILED with "not wired" rather than placing an order (paper only).
//! The dead-man's switch is a 1 s heartbeat plus the age of the last processed tick.

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use indexmap::IndexMap;
use serde_json::{json, Value};

use crate::js::{self, get, number_of, truthy};
use crate::time::now_ms;

/// Two consecutive ticks past a level fire it (one bad print must not exit a real position).
pub const CONFIRM_TICKS: u32 = 2;
const ALIVE_STALE_MS: i64 = 3000;
pub const HEARTBEAT_MS: u64 = 1000;

// ── riskMath.mjs ──

pub fn bias(side: &str, option_type: &str) -> f64 {
    (if side == "BUY" { 1.0 } else { -1.0 }) * (if option_type == "CE" { 1.0 } else { -1.0 })
}

pub fn compute_adv(spot: f64, s0: f64, side: &str, option_type: &str) -> f64 {
    bias(side, option_type) * (spot - s0)
}

pub fn sl_level(s0: f64, side: &str, ot: &str, sl_pts: f64) -> f64 {
    s0 - bias(side, ot) * sl_pts
}

pub fn tgt_level(s0: f64, side: &str, ot: &str, tgt_pts: f64) -> f64 {
    s0 + bias(side, ot) * tgt_pts
}

pub fn should_trigger_sl(adv: f64, sl_pts: f64) -> bool {
    adv <= -sl_pts
}

pub fn should_trigger_target(adv: f64, tgt_pts: f64) -> bool {
    adv >= tgt_pts
}

/// `validateArmConfig`: the target must sit beyond the SL in the favourable direction.
pub fn validate_arm_config(
    s0: f64,
    side: &str,
    ot: &str,
    sl_pts: f64,
    tgt_pts: f64,
) -> Result<(), String> {
    let b = bias(side, ot);
    let sl = sl_level(s0, side, ot, sl_pts);
    let tgt = tgt_level(s0, side, ot, tgt_pts);
    if b * (tgt - sl) <= 0.0 {
        return Err(format!(
            "Invalid SL/Target: target level {} is not beyond SL level {} in the favourable direction for this leg (bias {}).",
            js::number_to_string(tgt),
            js::number_to_string(sl),
            js::number_to_string(b)
        ));
    }
    Ok(())
}

pub const FIXED_POINT: &str = "fixed-point";
pub const PERCENTAGE_GIVEBACK: &str = "percentage-giveback";
pub const STEP_RATCHET: &str = "step-ratchet";

/// `nextStopAdv(mode, params, mfe, currentStopAdv, slPts)`: the ratchet never lowers the stop.
pub fn next_stop_adv(mode: &str, params: &Value, mfe: f64, current: f64, sl_pts: f64) -> f64 {
    let p = |k: &str| number_of(get(Some(params), k));
    let candidate = match mode {
        FIXED_POINT => {
            if mfe >= p("activation") {
                mfe - p("trailPts")
            } else {
                f64::NEG_INFINITY
            }
        }
        PERCENTAGE_GIVEBACK => {
            if mfe > 0.0 {
                mfe * (1.0 - p("p"))
            } else {
                f64::NEG_INFINITY
            }
        }
        STEP_RATCHET => {
            let (a, x, y) = (p("A"), p("stepX"), p("stepY"));
            let steps = if mfe >= a {
                ((mfe - a) / x).floor()
            } else {
                0.0
            };
            -sl_pts + steps * y
        }
        _ => return current,
    };
    if !candidate.is_finite() {
        return current;
    }
    current.max(candidate)
}

// ── riskArmValidation.mjs ──

/// `trailingParamError(mode, params)`.
pub fn trailing_param_error(mode: &str, params: &Value) -> Option<String> {
    let raw = |k: &str| get(Some(params), k);
    let num = |k: &str| number_of(raw(k));
    let bad = |k: &str, rule: &str| {
        Some(format!(
            "Trailing {mode}: {k} must be {rule} (got {}).",
            js::to_string(raw(k))
        ))
    };
    match mode {
        FIXED_POINT => {
            if !num("activation").is_finite() || num("activation") < 0.0 {
                return bad("activation", "a number ≥ 0");
            }
            if !num("trailPts").is_finite() || num("trailPts") <= 0.0 {
                return bad("trailPts", "a number > 0");
            }
        }
        PERCENTAGE_GIVEBACK => {
            let v = num("p");
            if !v.is_finite() || v <= 0.0 || v >= 1.0 {
                return bad("p", "between 0 and 1");
            }
        }
        STEP_RATCHET => {
            if !num("A").is_finite() || num("A") < 0.0 {
                return bad("A", "a number ≥ 0");
            }
            if !num("stepX").is_finite() || num("stepX") <= 0.0 {
                return bad("stepX", "a number > 0");
            }
            if !num("stepY").is_finite() || num("stepY") <= 0.0 {
                return bad("stepY", "a number > 0");
            }
        }
        _ => {}
    }
    None
}

fn finite(v: Option<&Value>) -> Option<f64> {
    v.and_then(Value::as_f64).filter(|f| f.is_finite())
}

/// `validateArmRequest(config)`.
pub fn validate_arm_request(c: &Value) -> Result<(), String> {
    let f = |k: &str| get(Some(c), k);
    let sec = f("securityId");
    if !truthy(f("exchangeSegment"))
        || matches!(sec, None | Some(Value::Null))
        || sec == Some(&json!(""))
    {
        return Err(
            "Missing exchangeSegment/securityId for the underlying this leg's SL/Target reference."
                .into(),
        );
    }
    let side = f("side");
    if !matches!(side.and_then(Value::as_str), Some("BUY" | "SELL")) {
        return Err(format!(
            "Invalid side: {}. Must be BUY or SELL.",
            js::to_string(side)
        ));
    }
    let ot = f("optionType");
    if !matches!(ot.and_then(Value::as_str), Some("CE" | "PE")) {
        return Err(format!(
            "Invalid optionType: {}. Must be CE or PE.",
            js::to_string(ot)
        ));
    }
    let Some(s0) = finite(f("s0")) else {
        return Err("s0 (anchor spot price) must be a finite number.".into());
    };
    let Some(sl) = finite(f("slPts")).filter(|v| *v > 0.0) else {
        return Err("slPts must be a positive number.".into());
    };
    let Some(tgt) = finite(f("tgtPts")).filter(|v| *v > 0.0) else {
        return Err("tgtPts must be a positive number.".into());
    };
    // `trailing = null` default: only `undefined` becomes null.
    if let Some(t) = f("trailing").filter(|t| !t.is_null()) {
        let mode = get(Some(t), "mode");
        let mode_ok = matches!(
            mode.and_then(Value::as_str),
            Some(FIXED_POINT | PERCENTAGE_GIVEBACK | STEP_RATCHET)
        );
        if !truthy(Some(t)) || !mode_ok {
            let shown = if truthy(Some(t)) { mode } else { None };
            return Err(format!("Invalid trailing mode: {}", js::to_string(shown)));
        }
        let params = get(Some(t), "params");
        if !truthy(params) || !matches!(params, Some(Value::Object(_) | Value::Array(_))) {
            return Err("Trailing config requires a params object.".into());
        }
        let mode = mode.and_then(Value::as_str).unwrap_or("");
        if let Some(e) = trailing_param_error(mode, params.unwrap_or(&Value::Null)) {
            return Err(e);
        }
    }
    let s = |v: Option<&Value>| v.and_then(Value::as_str).unwrap_or("").to_string();
    validate_arm_config(s0, &s(side), &s(ot), sl, tgt)
}

// ── positionStateMachine.mjs (the edges the engine uses, plus the full table) ──

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    Idle,
    Armed,
    Triggered,
    Orphaned,
    ExitSubmitted,
    ExitConfirmed,
    Partial,
    ExitFailed,
    Reconciling,
    NeedsAttention,
}

impl Status {
    pub fn as_str(self) -> &'static str {
        match self {
            Status::Idle => "IDLE",
            Status::Armed => "ARMED",
            Status::Triggered => "TRIGGERED",
            Status::Orphaned => "ORPHANED",
            Status::ExitSubmitted => "EXIT_SUBMITTED",
            Status::ExitConfirmed => "EXIT_CONFIRMED",
            Status::Partial => "PARTIAL",
            Status::ExitFailed => "EXIT_FAILED",
            Status::Reconciling => "RECONCILING",
            Status::NeedsAttention => "NEEDS_ATTENTION",
        }
    }
}

pub const RETRY_BUDGET: u32 = 2;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Fsm {
    pub status: Status,
    pub attempts: u32,
}

/// `transition(state, event, context)`: every undrawn edge is refused.
pub fn transition(s: Fsm, event: &str, reconcile_confirmed_no_fill: bool) -> Result<Fsm, String> {
    use Status::*;
    let to = |status, attempts| Ok(Fsm { status, attempts });
    let a = s.attempts;
    match (s.status, event) {
        (Idle, "arm") => to(Armed, 0),
        (Armed, "disarm") => to(Idle, 0),
        (Armed, "trigger") => to(Triggered, a),
        (Armed, "orphan") => to(Orphaned, a),
        (Triggered, "submit_ok") => to(ExitSubmitted, a),
        (Triggered, "submit_error") => to(ExitFailed, a),
        (ExitSubmitted, "confirm") => to(ExitConfirmed, a),
        (ExitSubmitted, "partial") => to(Partial, a),
        (ExitSubmitted, "reject") => to(ExitFailed, a),
        (ExitSubmitted, "timeout") => to(Reconciling, a),
        (Partial, "re_arm") => to(Armed, 0),
        (ExitFailed, "retry") => {
            if a < RETRY_BUDGET && reconcile_confirmed_no_fill {
                to(Triggered, a + 1)
            } else {
                to(NeedsAttention, a)
            }
        }
        (st, ev) => Err(format!(
            "Illegal transition: '{ev}' is not valid from {}",
            st.as_str()
        )),
    }
}

// ── riskEngine.mjs ──

struct Managed {
    spot_key: String,
    s0: f64,
    side: String,
    option_type: String,
    sl_pts: f64,
    tgt_pts: f64,
    trailing: Option<(String, Value)>,
    mfe: f64,
    stop_adv: f64,
    sl_streak: u32,
    tgt_streak: u32,
    fsm: Fsm,
}

/// What a trigger hands the exit executor (`{ id, reason, adv, side, optionType, spotKey, s0, order }`).
pub type ExitExecutor = dyn Fn(Value) -> Result<(), String> + Send + Sync;

pub const NOT_WIRED_MESSAGE: &str = "riskEngine: no exitExecutor configured — live order placement is not wired into this engine yet (1CLIQ-TRADE-SPEC.md §3/§4; Phase 3 wires the real placeOrder path). Pass one via configureRiskEngine({ exitExecutor }).";

struct Engine {
    positions: IndexMap<String, (Managed, Value)>,
    next_id: u64,
}

pub struct RiskEngine {
    engine: Mutex<Engine>,
    exit: Arc<ExitExecutor>,
    last_heartbeat: AtomicI64,
    last_tick_at: AtomicI64,
}

const NONE: i64 = i64::MIN;

impl Default for RiskEngine {
    fn default() -> Self {
        Self::with_executor(Arc::new(|_| Err(NOT_WIRED_MESSAGE.to_string())))
    }
}

impl RiskEngine {
    pub fn with_executor(exit: Arc<ExitExecutor>) -> Self {
        Self {
            engine: Mutex::new(Engine {
                positions: IndexMap::new(),
                next_id: 1,
            }),
            exit,
            last_heartbeat: AtomicI64::new(NONE),
            last_tick_at: AtomicI64::new(NONE),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Engine> {
        self.engine.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// `armPosition(config)`: `{ ok: true, id }` or the validation reason.
    pub fn arm(&self, c: &Value) -> Result<Value, String> {
        validate_arm_request(c)?;
        let f = |k: &str| get(Some(c), k);
        let num = |k: &str| f(k).and_then(Value::as_f64).unwrap_or(0.0);
        let s = |k: &str| f(k).and_then(Value::as_str).unwrap_or("").to_string();
        let trailing = f("trailing").filter(|t| !t.is_null()).map(|t| {
            (
                js::to_string(get(Some(t), "mode")),
                get(Some(t), "params").cloned().unwrap_or(Value::Null),
            )
        });
        let fsm = transition(
            Fsm {
                status: Status::Idle,
                attempts: 0,
            },
            "arm",
            false,
        )?;
        let mut e = self.lock();
        let id = e.next_id.to_string();
        e.next_id += 1;
        let sl_pts = num("slPts");
        let m = Managed {
            spot_key: format!(
                "{}:{}",
                js::to_string(f("exchangeSegment")),
                js::to_string(f("securityId"))
            ),
            s0: num("s0"),
            side: s("side"),
            option_type: s("optionType"),
            sl_pts,
            tgt_pts: num("tgtPts"),
            trailing,
            mfe: f64::NEG_INFINITY,
            stop_adv: -sl_pts,
            sl_streak: 0,
            tgt_streak: 0,
            fsm,
        };
        e.positions
            .insert(id.clone(), (m, f("order").cloned().unwrap_or(Value::Null)));
        Ok(json!({ "ok": true, "id": id }))
    }

    /// `disarmPosition(id)`: ARMED → IDLE (and forgotten); anything else is refused.
    pub fn disarm(&self, id: Option<&Value>) -> Result<Value, String> {
        let mut e = self.lock();
        let key = id.and_then(Value::as_str);
        let Some((m, _)) = key.and_then(|k| e.positions.get(k)) else {
            return Err(format!("Unknown position id: {}", js::to_string(id)));
        };
        transition(m.fsm, "disarm", false)?;
        if let Some(k) = key {
            e.positions.shift_remove(k);
        }
        Ok(json!({ "ok": true }))
    }

    #[cfg(test)]
    /// The status of one managed leg ("IDLE"… "NEEDS_ATTENTION").
    pub fn status_of(&self, id: &str) -> Option<&'static str> {
        self.lock()
            .positions
            .get(id)
            .map(|(m, _)| m.fsm.status.as_str())
    }

    /// `handleTick(tick)`: evaluate one tick against every ARMED leg on that key.
    pub fn handle_tick(&self, tick: &serde_json::Map<String, Value>) {
        let (Some(key), Some(ltp)) = (
            tick.get("key").and_then(Value::as_str),
            tick.get("ltp")
                .and_then(Value::as_f64)
                .filter(|f| f.is_finite()),
        ) else {
            return;
        };
        self.last_tick_at.store(now_ms(), Ordering::SeqCst);
        let mut fired: Vec<Value> = Vec::new();
        let mut e = self.lock();
        for (id, (pos, order)) in e.positions.iter_mut() {
            if pos.fsm.status != Status::Armed || pos.spot_key != key {
                continue;
            }
            let adv = compute_adv(ltp, pos.s0, &pos.side, &pos.option_type);
            if let Some((mode, params)) = &pos.trailing {
                pos.mfe = pos.mfe.max(adv);
                pos.stop_adv = next_stop_adv(mode, params, pos.mfe, pos.stop_adv, pos.sl_pts);
            }
            let sl_hit = should_trigger_sl(adv, -pos.stop_adv);
            let tgt_hit = should_trigger_target(adv, pos.tgt_pts);
            pos.sl_streak = if sl_hit { pos.sl_streak + 1 } else { 0 };
            pos.tgt_streak = if tgt_hit { pos.tgt_streak + 1 } else { 0 };
            let reason = if pos.sl_streak >= CONFIRM_TICKS {
                "SL"
            } else if pos.tgt_streak >= CONFIRM_TICKS {
                "TARGET"
            } else {
                continue;
            };
            // THE compare-and-set: under the engine lock, so no second tick sees ARMED again.
            let Ok(next) = transition(pos.fsm, "trigger", false) else {
                continue;
            };
            pos.fsm = next;
            let payload = json!({
                "id": id, "reason": reason, "adv": js::num(adv), "side": pos.side,
                "optionType": pos.option_type, "spotKey": pos.spot_key, "s0": js::num(pos.s0),
                "order": order,
            });
            let ev = match (self.exit)(payload.clone()) {
                Ok(()) => "submit_ok",
                Err(_) => "submit_error",
            };
            if let Ok(s) = transition(pos.fsm, ev, false) {
                pos.fsm = s;
            }
            fired.push(payload);
        }
        drop(e);
        for p in fired {
            eprintln!(
                "  proxy-rs: risk engine fired {} for leg {} (paper only: exits are not wired)",
                p["reason"].as_str().unwrap_or(""),
                p["id"].as_str().unwrap_or("")
            );
        }
    }

    pub fn beat(&self, now: i64) {
        self.last_heartbeat.store(now, Ordering::SeqCst);
    }

    /// `getStatus()`: `{ alive, lastTickAgeMs, armedCount }`.
    pub fn status(&self, now: i64) -> Value {
        let hb = self.last_heartbeat.load(Ordering::SeqCst);
        let tick = self.last_tick_at.load(Ordering::SeqCst);
        let armed = self
            .lock()
            .positions
            .values()
            .filter(|(m, _)| m.fsm.status == Status::Armed)
            .count();
        json!({
            "alive": hb != NONE && now - hb < ALIVE_STALE_MS,
            "lastTickAgeMs": if tick == NONE { Value::Null } else { json!(now - tick) },
            "armedCount": armed,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    fn tick(key: &str, ltp: f64) -> serde_json::Map<String, Value> {
        json!({ "key": key, "ltp": ltp })
            .as_object()
            .unwrap()
            .clone()
    }

    #[test]
    fn maths_signs_for_all_four_legs() {
        assert_eq!(bias("BUY", "CE"), 1.0);
        assert_eq!(bias("BUY", "PE"), -1.0);
        assert_eq!(bias("SELL", "CE"), -1.0);
        assert_eq!(bias("SELL", "PE"), 1.0);
        assert_eq!(compute_adv(25_050.0, 25_000.0, "SELL", "CE"), -50.0);
        assert_eq!(sl_level(25_000.0, "SELL", "CE", 40.0), 25_040.0);
        assert_eq!(tgt_level(25_000.0, "BUY", "PE", 60.0), 24_940.0);
        assert!(validate_arm_config(1.0, "BUY", "CE", 1.0, 1.0).is_ok());
        assert_eq!(
            validate_arm_config(100.0, "BUY", "CE", -5.0, 2.0).unwrap_err(),
            "Invalid SL/Target: target level 102 is not beyond SL level 105 in the favourable direction for this leg (bias 1)."
        );
        // Ratchet never lowers.
        let fp = json!({ "activation": 10, "trailPts": 5 });
        assert_eq!(next_stop_adv(FIXED_POINT, &fp, 9.0, -20.0, 20.0), -20.0);
        assert_eq!(next_stop_adv(FIXED_POINT, &fp, 12.0, -20.0, 20.0), 7.0);
        assert_eq!(next_stop_adv(FIXED_POINT, &fp, 11.0, 7.0, 20.0), 7.0);
        assert_eq!(
            next_stop_adv(PERCENTAGE_GIVEBACK, &json!({ "p": 0.5 }), 40.0, -20.0, 20.0),
            20.0
        );
        let sr = json!({ "A": 10, "stepX": 10, "stepY": 5 });
        assert_eq!(next_stop_adv(STEP_RATCHET, &sr, 35.0, -20.0, 20.0), -10.0);
        assert_eq!(
            next_stop_adv(
                STEP_RATCHET,
                &json!({ "A": 0, "stepX": 0, "stepY": 5 }),
                1.0,
                -20.0,
                20.0
            ),
            -20.0
        );
    }

    #[test]
    fn arm_validation_messages() {
        let ok = json!({ "exchangeSegment": "IDX_I", "securityId": 13, "s0": 25000, "side": "SELL", "optionType": "CE", "slPts": 40, "tgtPts": 60 });
        assert!(validate_arm_request(&ok).is_ok());
        let with = |k: &str, v: Value| {
            let mut c = ok.clone();
            c[k] = v;
            validate_arm_request(&c).unwrap_err()
        };
        assert_eq!(
            with("securityId", json!("")),
            "Missing exchangeSegment/securityId for the underlying this leg's SL/Target reference."
        );
        assert_eq!(
            with("side", json!("SHORT")),
            "Invalid side: SHORT. Must be BUY or SELL."
        );
        assert_eq!(
            with("optionType", Value::Null),
            "Invalid optionType: null. Must be CE or PE."
        );
        assert_eq!(
            with("s0", json!("25000")),
            "s0 (anchor spot price) must be a finite number."
        );
        assert_eq!(with("slPts", json!(0)), "slPts must be a positive number.");
        assert_eq!(
            with("tgtPts", json!(-1)),
            "tgtPts must be a positive number."
        );
        assert_eq!(
            with("trailing", json!(false)),
            "Invalid trailing mode: undefined"
        );
        assert_eq!(
            with("trailing", json!({ "mode": "wild" })),
            "Invalid trailing mode: wild"
        );
        assert_eq!(
            with("trailing", json!({ "mode": "fixed-point" })),
            "Trailing config requires a params object."
        );
        assert_eq!(
            with(
                "trailing",
                json!({ "mode": "step-ratchet", "params": { "A": 0, "stepX": 0, "stepY": 1 } })
            ),
            "Trailing step-ratchet: stepX must be a number > 0 (got 0)."
        );
        assert_eq!(
            with(
                "trailing",
                json!({ "mode": "percentage-giveback", "params": {} })
            ),
            "Trailing percentage-giveback: p must be between 0 and 1 (got undefined)."
        );
        let mut c = ok.clone();
        c["trailing"] = Value::Null;
        assert!(validate_arm_request(&c).is_ok());
    }

    #[test]
    fn state_machine_edges() {
        let s = |status| Fsm {
            status,
            attempts: 0,
        };
        assert_eq!(
            transition(s(Status::Idle), "arm", false).unwrap().status,
            Status::Armed
        );
        assert_eq!(
            transition(s(Status::Triggered), "trigger", false).unwrap_err(),
            "Illegal transition: 'trigger' is not valid from TRIGGERED"
        );
        let failed = Fsm {
            status: Status::ExitFailed,
            attempts: 1,
        };
        assert_eq!(
            transition(failed, "retry", true).unwrap(),
            Fsm {
                status: Status::Triggered,
                attempts: 2
            }
        );
        assert_eq!(
            transition(failed, "retry", false).unwrap().status,
            Status::NeedsAttention
        );
        let spent = Fsm {
            status: Status::ExitFailed,
            attempts: 2,
        };
        assert_eq!(
            transition(spent, "retry", true).unwrap().status,
            Status::NeedsAttention
        );
        assert!(transition(s(Status::ExitConfirmed), "confirm", false).is_err());
        assert_eq!(
            transition(s(Status::Partial), "re_arm", false)
                .unwrap()
                .status,
            Status::Armed
        );
    }

    #[test]
    fn two_confirming_ticks_fire_once() {
        let calls = Arc::new(AtomicUsize::new(0));
        let c = calls.clone();
        let eng = RiskEngine::with_executor(Arc::new(move |_| {
            c.fetch_add(1, Ordering::SeqCst);
            Ok(())
        }));
        let id = eng
            .arm(&json!({ "exchangeSegment": "IDX_I", "securityId": "13", "s0": 25000, "side": "BUY", "optionType": "CE", "slPts": 40, "tgtPts": 60 }))
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string();
        assert_eq!(id, "1");
        assert_eq!(eng.status(now_ms())["armedCount"], 1);
        eng.handle_tick(&tick("IDX_I:13", 24_959.0)); // one bad print past the SL
        eng.handle_tick(&tick("IDX_I:13", 24_970.0)); // back inside: streak resets
        eng.handle_tick(&tick("IDX_I:13", 24_960.0));
        assert_eq!(eng.status_of(&id), Some("ARMED"));
        eng.handle_tick(&tick("IDX_I:25", 1.0)); // another key
        eng.handle_tick(&tick("IDX_I:13", 24_950.0)); // second consecutive: fires
        assert_eq!(eng.status_of(&id), Some("EXIT_SUBMITTED"));
        eng.handle_tick(&tick("IDX_I:13", 24_900.0));
        eng.handle_tick(&tick("IDX_I:13", 24_900.0));
        assert_eq!(calls.load(Ordering::SeqCst), 1, "never fires twice");
        assert_eq!(
            eng.disarm(Some(&json!(id))).unwrap_err(),
            "Illegal transition: 'disarm' is not valid from EXIT_SUBMITTED"
        );
        assert!(eng.status(now_ms())["lastTickAgeMs"].is_number());
    }

    #[test]
    fn default_executor_is_not_wired_and_disarm_rules() {
        let eng = RiskEngine::default();
        let leg = json!({ "exchangeSegment": "IDX_I", "securityId": 13, "s0": 100, "side": "SELL", "optionType": "PE", "slPts": 5, "tgtPts": 5, "trailing": { "mode": "fixed-point", "params": { "activation": 1, "trailPts": 1 } } });
        let id = eng.arm(&leg).unwrap()["id"].as_str().unwrap().to_string();
        // SELL PE profits from a rise: target at 105.
        eng.handle_tick(&tick("IDX_I:13", 106.0));
        // Trailing: mfe 6 → stop at adv 5; a fall back to 104 (adv 4) is past the trailed stop.
        eng.handle_tick(&tick("IDX_I:13", 104.0));
        eng.handle_tick(&tick("IDX_I:13", 104.0));
        assert_eq!(eng.status_of(&id), Some("EXIT_FAILED"));
        let id2 = eng.arm(&leg).unwrap()["id"].as_str().unwrap().to_string();
        assert_eq!(id2, "2");
        assert_eq!(
            eng.disarm(Some(&json!(2))).unwrap_err(),
            "Unknown position id: 2"
        );
        assert_eq!(
            eng.disarm(None).unwrap_err(),
            "Unknown position id: undefined"
        );
        assert_eq!(
            eng.disarm(Some(&json!("2"))).unwrap(),
            json!({ "ok": true })
        );
        assert_eq!(eng.status_of("2"), None);
        let st = eng.status(0);
        assert_eq!(st["alive"], false);
        eng.beat(1000);
        assert_eq!(eng.status(3999)["alive"], true);
        assert_eq!(eng.status(4000)["alive"], false);
    }
}
