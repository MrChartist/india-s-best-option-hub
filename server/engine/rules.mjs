/**
 * Validation of the alert rule set the browser syncs to the background engine
 * (POST /api/x/engine/alerts). Mirrors src/lib/alerts/validate.ts for the fields the server reads.
 *
 * Every known rule type is accepted and stored, so the browser's set round-trips. Only the types
 * the proxy can evaluate from its own data (SERVER_RULE_TYPES) run in the background; the rest
 * (flow prints, IV percentile, Premium Tide, portfolio, gamma flip) need browser-side history and
 * are reported back as `browserOnly`.
 */

export const MAX_RULES = 200;
export const ANY_SYMBOL = "ANY";

/** Every rule type the terminal knows (src/lib/alerts/types.ts AlertRuleType). */
export const ALL_RULE_TYPES = new Set([
  "pcr_cross", "oi_change_strike", "ivp_level", "price_level", "atm_iv_spike", "oi_wall_shift",
  "spot_cross_ref", "repeated_hits", "big_opening_print", "ban_entry", "iv_level", "strike_level",
  "premium_tide", "position_pnl", "position_greek",
]);

/** Rule types the proxy evaluates from its chain cache, tick feed and the NSE ban list. */
export const SERVER_RULE_TYPES = new Set([
  "price_level", "pcr_cross", "iv_level", "oi_change_strike", "oi_wall_shift", "strike_level",
  "atm_iv_spike", "ban_entry", "spot_cross_ref",
]);

export class EngineInputError extends Error {
  constructor(message) {
    super(message);
    this.name = "EngineInputError";
  }
}

const ID_RE = /^[A-Za-z0-9:._-]{1,80}$/;
const SYMBOL_RE = /^[A-Z0-9&_-]{1,24}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
const isObj = (x) => !!x && typeof x === "object" && !Array.isArray(x);
const fin = (x) => typeof x === "number" && Number.isFinite(x);

function num(o, key, check, msg) {
  const v = o[key];
  if (!fin(v) || !check(v)) throw new EngineInputError(msg);
  return v;
}
function pick(o, key, list, msg) {
  const v = o[key];
  if (typeof v !== "string" || !list.includes(v)) throw new EngineInputError(msg);
  return v;
}
const positive = (max = Infinity) => (v) => v > 0 && v <= max;
const windowMin = (v) => v >= 1 && v <= 375;
const DIRS = ["above", "below", "either"];
const ZONES = ["above", "below"];
const SIDES = ["CE", "PE", "BOTH"];

/** The type-specific body of a server-evaluated rule (only the fields the evaluator reads). */
function serverBody(o, type) {
  switch (type) {
    case "price_level":
      return { direction: pick(o, "direction", DIRS, "direction"), level: num(o, "level", positive(), "level must be above zero") };
    case "pcr_cross":
      return { direction: pick(o, "direction", DIRS, "direction"), level: num(o, "level", positive(10), "PCR level must be 0–10") };
    case "iv_level":
      return { direction: pick(o, "direction", DIRS, "direction"), level: num(o, "level", positive(300), "IV level must be 0–300") };
    case "oi_change_strike":
      return {
        strike: num(o, "strike", positive(), "strike must be above zero"),
        side: pick(o, "side", SIDES, "side"),
        threshold: num(o, "threshold", positive(), "threshold must be above zero"),
      };
    case "oi_wall_shift":
      return { side: pick(o, "side", SIDES, "side") };
    case "strike_level": {
      const expiry = o.expiry;
      if (typeof expiry !== "string" || !ISO_RE.test(expiry)) throw new EngineInputError("expiry must be yyyy-mm-dd");
      return {
        expiry,
        strike: num(o, "strike", positive(), "strike must be above zero"),
        side: pick(o, "side", ["CE", "PE"], "side"),
        field: pick(o, "field", ["premium", "iv", "oiChange"], "field"),
        op: pick(o, "op", ["gte", "lte"], "op"),
        value: num(o, "value", (v) => Math.abs(v) < 1e12, "value out of range"),
      };
    }
    case "atm_iv_spike":
      return { points: num(o, "points", positive(50), "points must be 0–50"), windowMin: num(o, "windowMin", windowMin, "windowMin must be 1–375") };
    case "spot_cross_ref":
      return { ref: pick(o, "ref", ["max_pain", "gamma_flip"], "ref") };
    case "ban_entry":
      return {};
    default:
      return {};
  }
}

/**
 * One rule from the wire. Throws EngineInputError with the reason. Returns the stored shape:
 * base fields plus the body fields the server reads (browser-only types keep only the base).
 */
export function parseServerRule(x) {
  if (!isObj(x)) throw new EngineInputError("rule must be an object");
  if (typeof x.id !== "string" || !ID_RE.test(x.id)) throw new EngineInputError("rule id is missing or malformed");
  if (typeof x.type !== "string" || !ALL_RULE_TYPES.has(x.type)) throw new EngineInputError(`unknown rule type ${String(x.type).slice(0, 30)}`);
  const symbol = typeof x.symbol === "string" ? x.symbol.trim().toUpperCase() : "";
  if (!SYMBOL_RE.test(symbol)) throw new EngineInputError("symbol is missing or malformed");
  const rule = {
    id: x.id,
    type: x.type,
    symbol,
    enabled: x.enabled !== false,
    cooldownMin: fin(x.cooldownMin) ? Math.min(1440, Math.max(0, x.cooldownMin)) : 15,
  };
  if (typeof x.label === "string" && x.label.trim()) rule.label = x.label.trim().slice(0, 80);
  if (fin(x.snoozeUntil)) rule.snoozeUntil = x.snoozeUntil;
  if (isObj(x.channels)) {
    const ch = {};
    for (const k of ["webhook", "telegram"]) if (typeof x.channels[k] === "boolean") ch[k] = x.channels[k];
    if (Object.keys(ch).length) rule.channels = ch;
  }
  if (SERVER_RULE_TYPES.has(rule.type)) {
    if (rule.type !== "ban_entry" && rule.symbol === ANY_SYMBOL) throw new EngineInputError(`${rule.type} needs an underlying, not ANY`);
    Object.assign(rule, serverBody(x, rule.type));
  }
  return rule;
}

/** True when the background engine evaluates this rule (gamma-flip crossings need browser Greeks). */
export function isServerEvaluable(rule) {
  if (!SERVER_RULE_TYPES.has(rule.type)) return false;
  if (rule.type === "spot_cross_ref") return rule.ref === "max_pain";
  return true;
}

/**
 * Validate a synced rule set. Throws EngineInputError when the payload itself is unusable (not a
 * list, too many rules, duplicate ids). Individual bad rules are dropped and listed in `rejected`.
 */
export function validateRuleSet(list) {
  if (!Array.isArray(list)) throw new EngineInputError("rules must be an array");
  if (list.length > MAX_RULES) throw new EngineInputError(`at most ${MAX_RULES} rules can run in the background`);
  const rules = [];
  const rejected = [];
  const seen = new Set();
  for (const x of list) {
    try {
      const r = parseServerRule(x);
      if (seen.has(r.id)) throw new EngineInputError("duplicate rule id");
      seen.add(r.id);
      rules.push(r);
    } catch (e) {
      rejected.push({ id: isObj(x) && typeof x.id === "string" ? x.id.slice(0, 80) : null, reason: e.message });
    }
  }
  const evaluable = rules.filter(isServerEvaluable);
  return {
    rules,
    rejected,
    evaluated: evaluable.length,
    browserOnly: rules.filter((r) => !isServerEvaluable(r)).map((r) => r.id),
  };
}

/** Underlyings the enabled server rules need a chain for. */
export function chainSymbolsFor(rules) {
  const out = new Set();
  for (const r of rules) {
    if (!r.enabled || !isServerEvaluable(r) || r.type === "ban_entry" || r.symbol === ANY_SYMBOL) continue;
    out.add(r.symbol);
  }
  return [...out].sort();
}
