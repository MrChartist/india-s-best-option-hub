/**
 * Paper-trading pricing and stop/target checks shared by the browser ledger (src/lib/paperTrading.ts)
 * and the proxy's background engine (server/engine/paper.mjs). Pure: no I/O, never throws.
 *
 * - Market orders fill at mid ± slippage (percent of mid, rounded to the 0.05 tick against you).
 * - Limit orders fill when the slippage-adjusted market price is at or better than the limit.
 * - A stop-loss or target triggers on the mark (LTP when traded, else mid).
 */

export const TICK = 0.05;

const isNum = (x) => typeof x === "number" && Number.isFinite(x);
const round2 = (v) => Math.round(v * 100) / 100;

/** Mid of a two-sided quote, else LTP; NaN when neither is usable. */
export function quoteMid(q) {
  if (!q) return NaN;
  if (q.bid > 0 && q.ask > 0 && q.ask >= q.bid) return (q.bid + q.ask) / 2;
  return q.ltp > 0 ? q.ltp : NaN;
}

/** Mark price for MTM: LTP when traded, else mid. */
export function quoteMark(q) {
  if (!q) return NaN;
  return q.ltp > 0 ? q.ltp : quoteMid(q);
}

function roundTick(v, dir) {
  const n = v / TICK;
  const k = dir === "up" ? Math.ceil(n - 1e-9) : Math.floor(n + 1e-9);
  return round2(k * TICK);
}

/** Market fill: mid × (1 ± slippage%) rounded to the tick against the trader; never below one tick. */
export function marketFillPrice(q, side, slippagePct) {
  const mid = quoteMid(q);
  if (!isNum(mid) || mid <= 0) return NaN;
  const slip = Math.max(0, isNum(slippagePct) ? slippagePct : 0) / 100;
  const raw = side === "BUY" ? mid * (1 + slip) : mid * (1 - slip);
  return Math.max(TICK, roundTick(raw, side === "BUY" ? "up" : "down"));
}

/** Limit fill price, or NaN when the order is not marketable yet. Marketable limits fill at the (better) market price. */
export function limitFillPrice(q, side, limit, slippagePct) {
  const fp = marketFillPrice(q, side, slippagePct);
  if (!isNum(fp) || !isNum(limit) || limit <= 0) return NaN;
  if (side === "BUY") return fp <= limit + 1e-9 ? fp : NaN;
  return fp >= limit - 1e-9 ? fp : NaN;
}

/**
 * Which exit a mark triggers for a position: "sl", "target" or null. A long stops at or below its
 * stop and takes profit at or above its target; a short is the mirror image. The stop wins a tie.
 */
export function stopTargetHit(netLots, mark, sl, target) {
  if (!isNum(mark) || !isNum(netLots) || netLots === 0) return null;
  const long = netLots > 0;
  const hasSl = isNum(sl) && sl > 0;
  const hasTg = isNum(target) && target > 0;
  if (hasSl && (long ? mark <= sl : mark >= sl)) return "sl";
  if (hasTg && (long ? mark >= target : mark <= target)) return "target";
  return null;
}
