/**
 * Snapshot recorder settings saved from Broker settings (POST /api/x/recorder/config).
 *
 * The saved file lives in the proxy cache dir (.cache/recorder-config.json, or RECORDER_CONFIG_PATH).
 * Environment variables stay the override: a RECORD_* variable that is set locks its field, the saved
 * value is ignored for it and the settings card shows it as locked.
 *
 *   RECORD_SYMBOLS        → enabled + symbols
 *   RECORD_INTERVAL_SEC   → intervalSec
 *   RECORD_EXPIRIES       → expiries
 *   RECORD_RETENTION_DAYS → retentionDays
 */
import { promises as fsp } from "node:fs";
import { dirname, join } from "node:path";

const SYMBOL_RE = /^[A-Z0-9&-]{1,20}$/;
export const RECORDER_CONFIG_BODY_LIMIT = 4096;
export const RECORDER_LIMITS = {
  symbols: { max: 10 },
  intervalSec: { min: 60, max: 180 },
  expiries: { min: 1, max: 3 },
  retentionDays: { min: 1, max: 365 },
};
export const RECORDER_ENV_VARS = {
  enabled: "RECORD_SYMBOLS",
  symbols: "RECORD_SYMBOLS",
  intervalSec: "RECORD_INTERVAL_SEC",
  expiries: "RECORD_EXPIRIES",
  retentionDays: "RECORD_RETENTION_DAYS",
};

const isSet = (v) => v !== undefined && v !== null && String(v).trim() !== "";

/** Which fields an environment variable pins. RECORD_SYMBOLS="" counts as set (it means off). */
export function recorderLocks(env = process.env) {
  const sym = env.RECORD_SYMBOLS !== undefined;
  return {
    enabled: sym,
    symbols: sym,
    intervalSec: isSet(env.RECORD_INTERVAL_SEC),
    expiries: isSet(env.RECORD_EXPIRIES),
    retentionDays: isSet(env.RECORD_RETENTION_DAYS),
  };
}

export class RecorderConfigError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * Validate a (partial) settings body. Unknown keys and wrong types are refused, never coerced.
 * Returns only the fields that were sent.
 */
export function validateRecorderConfigBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new RecorderConfigError(400, "INVALID", "Send a JSON object");
  const known = new Set(["enabled", "symbols", "intervalSec", "expiries", "retentionDays"]);
  for (const k of Object.keys(body)) if (!known.has(k)) throw new RecorderConfigError(400, "INVALID", `Unknown field: ${String(k).slice(0, 30)}`);
  const out = {};
  if ("enabled" in body) {
    if (typeof body.enabled !== "boolean") throw new RecorderConfigError(400, "INVALID", "enabled must be true or false");
    out.enabled = body.enabled;
  }
  if ("symbols" in body) {
    if (!Array.isArray(body.symbols) || body.symbols.some((s) => typeof s !== "string")) throw new RecorderConfigError(400, "INVALID", "symbols must be a list of symbols");
    const list = [...new Set(body.symbols.map((s) => s.trim().toUpperCase()).filter(Boolean))];
    const bad = list.find((s) => !SYMBOL_RE.test(s));
    if (bad) throw new RecorderConfigError(400, "INVALID", `Invalid symbol: ${bad.slice(0, 30)}`);
    if (list.length > RECORDER_LIMITS.symbols.max) throw new RecorderConfigError(400, "INVALID", `At most ${RECORDER_LIMITS.symbols.max} symbols`);
    out.symbols = list;
  }
  for (const k of ["intervalSec", "expiries", "retentionDays"]) {
    if (!(k in body)) continue;
    const { min, max } = RECORDER_LIMITS[k];
    const v = body[k];
    if (!Number.isInteger(v) || v < min || v > max) throw new RecorderConfigError(400, "INVALID", `${k} must be an integer between ${min} and ${max}`);
    out[k] = v;
  }
  if (out.enabled === true && out.symbols && out.symbols.length === 0) throw new RecorderConfigError(400, "INVALID", "Pick at least one symbol to record");
  return out;
}

/**
 * The effective recorder config: the environment-derived config (`base`, from parseRecordConfig),
 * with saved values applied to every field no environment variable locks.
 */
export function effectiveRecorderConfig(base, saved, env = process.env) {
  const locks = recorderLocks(env);
  const cfg = { ...base, symbols: [...base.symbols] };
  if (saved && typeof saved === "object") {
    if (!locks.symbols) {
      if (Array.isArray(saved.symbols)) cfg.symbols = saved.symbols.filter((s) => SYMBOL_RE.test(s)).slice(0, RECORDER_LIMITS.symbols.max);
      cfg.enabled = typeof saved.enabled === "boolean" ? saved.enabled && cfg.symbols.length > 0 : cfg.symbols.length > 0;
    }
    for (const k of ["intervalSec", "expiries", "retentionDays"]) {
      const { min, max } = RECORDER_LIMITS[k];
      if (!locks[k] && Number.isInteger(saved[k]) && saved[k] >= min && saved[k] <= max) cfg[k] = saved[k];
    }
  }
  return cfg;
}

/** Fields of `patch` that try to change a locked value. */
export function lockedConflicts(patch, current, env = process.env) {
  const locks = recorderLocks(env);
  return Object.keys(patch).filter((k) => locks[k] && JSON.stringify(patch[k]) !== JSON.stringify(current[k]));
}

export async function readSavedRecorderConfig(file) {
  try {
    const o = JSON.parse(await fsp.readFile(file, "utf8"));
    return o && typeof o === "object" && !Array.isArray(o) ? o : null;
  } catch {
    return null;
  }
}

export async function writeSavedRecorderConfig(file, cfg, now = Date.now()) {
  const out = { v: 1, enabled: cfg.enabled, symbols: cfg.symbols, intervalSec: cfg.intervalSec, expiries: cfg.expiries, retentionDays: cfg.retentionDays, savedAt: now };
  await fsp.mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(out, null, 2), { encoding: "utf8", mode: 0o600 });
  await fsp.rename(tmp, file);
  return out;
}

/** Bytes and day files the recorder holds on disk, per symbol. */
export async function recorderDiskUsage(dir) {
  const out = { bytes: 0, files: 0, symbols: [] };
  let syms = [];
  try { syms = await fsp.readdir(dir); } catch { return out; }
  for (const sym of syms.sort()) {
    if (!SYMBOL_RE.test(sym)) continue;
    let files = [];
    try { files = await fsp.readdir(join(dir, sym)); } catch { continue; }
    const days = files.filter((f) => /^\d{4}-\d{2}-\d{2}\.ndjson$/.test(f)).sort();
    let bytes = 0;
    for (const f of days) {
      try { bytes += (await fsp.stat(join(dir, sym, f))).size; } catch { /* removed meanwhile */ }
    }
    if (!days.length) continue;
    out.symbols.push({ symbol: sym, bytes, files: days.length, from: days[0].slice(0, 10), to: days[days.length - 1].slice(0, 10) });
    out.bytes += bytes;
    out.files += days.length;
  }
  return out;
}

/**
 * Who may read or change the recorder settings: trusted clients only (loopback or
 * PROXY_TRUSTED_NETS), and a request without an Origin header only from loopback.
 * Returns a refusal reason, or null when allowed.
 */
export function recorderAccessDenial({ trusted, loopback, origin }) {
  if (!trusted) return "Recorder settings accept only trusted clients (loopback or PROXY_TRUSTED_NETS)";
  if (!origin && !loopback) return "Recorder settings accept non-browser clients only from loopback";
  return null;
}
