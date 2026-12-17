/**
 * Find a derivative contract in the Dhan instrument master by its terms (underlying, expiry, strike,
 * CE/PE/FUT) for the margin-calc endpoint. The Strategy Builder and Optimizer hold legs by their terms,
 * not by securityId; this maps them onto the exchange's own ids instead of guessing.
 *
 * The master's compact CSV has no underlying column, so the underlying is the trading symbol's first
 * part ("NIFTY-Dec2026-24000-CE", "GOLD-Dec2025-FUT"). The reverse index is built once per master
 * object (the master itself is cached for a day by instrumentLookup.mjs).
 */

const BSE_UNDERLYINGS = new Set(["SENSEX", "BANKEX", "SENSEX50"]);

/** Exchange segment for an underlying's derivatives. */
export function segmentForSymbol(symbol) {
  return BSE_UNDERLYINGS.has(String(symbol).toUpperCase()) ? "BSE_FNO" : "NSE_FNO";
}

const strikeKey = (k) => (Number(k) || 0).toFixed(2);
const keyOf = (seg, sym, expiry, strike, type) => `${seg}|${sym}|${expiry}|${type === "FUT" ? "0.00" : strikeKey(strike)}|${type}`;

const built = new WeakMap();

function underlyingOf(inst) {
  const u = String(inst.underlying || "").trim().toUpperCase();
  if (u && u !== "NA") return u;
  return String(inst.tradingSymbol || "").split("-")[0].trim().toUpperCase();
}

function typeOf(inst) {
  const opt = String(inst.optionType || "").toUpperCase();
  if (opt === "CE" || opt === "PE") return opt;
  return String(inst.instrumentType || "").toUpperCase().startsWith("FUT") ? "FUT" : null;
}

function reverseIndex(index) {
  let map = built.get(index);
  if (map) return map;
  map = new Map();
  for (const inst of Object.values(index || {})) {
    if (!inst || !inst.exchangeSegment) continue;
    const type = typeOf(inst);
    const expiry = String(inst.expiry || "").slice(0, 10);
    if (!type || !/^\d{4}-\d{2}-\d{2}$/.test(expiry)) continue;
    map.set(keyOf(inst.exchangeSegment, underlyingOf(inst), expiry, inst.strike, type), inst);
  }
  built.set(index, map);
  return map;
}

/**
 * The instrument for `{ symbol, expiry, strike, optionType, exchangeSegment }`, or null.
 * `index` is instrumentLookup.getInstrumentIndex()'s securityId-keyed object.
 */
export function findContract(index, { symbol, expiry, strike, optionType, exchangeSegment }) {
  if (!index || typeof index !== "object") return null;
  const seg = exchangeSegment || segmentForSymbol(symbol);
  return reverseIndex(index).get(keyOf(seg, String(symbol).toUpperCase(), String(expiry).slice(0, 10), strike, optionType)) ?? null;
}
