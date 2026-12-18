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

// ── Managed exits: trailing stop, move-to-cost (breakeven), time exit, stop entries ──
//
// A position may carry, besides its fixed `sl` and `target` premiums:
// - `trail`: { unit: "pts" | "pct", amount, activateAfter? } — the stop follows the best favourable
//   mark by `amount` points (or percent of that mark), once the position has moved `activateAfter`
//   points in its favour (from the start when unset). Favourable is up for a long, down for a short.
// - `beAfter`: move the stop to the entry price once the position is this many points in profit.
// - `timeExit`: epoch ms; the position squares off at the first quote at or after it.
// The ratchet state lives on the position too: `peak` (best favourable mark seen) and `trailStop`
// with `trailKind` ("trail" | "breakeven"). The stop only ever tightens; editing the exits resets it.
// Both the browser and the proxy call advanceExits with the same mark, so they agree to the paisa.

/** Exit kinds a position can produce, in the order they win when several hit on one mark. */
export const EXIT_KINDS = ["sl", "trail", "breakeven", "target", "time"];

function validTrail(t) {
  if (!t || typeof t !== "object") return null;
  const unit = t.unit === "pct" ? "pct" : t.unit === "pts" ? "pts" : null;
  if (!unit || !isNum(t.amount) || t.amount <= 0 || (unit === "pct" && t.amount >= 100)) return null;
  const act = isNum(t.activateAfter) && t.activateAfter > 0 ? t.activateAfter : undefined;
  return act === undefined ? { unit, amount: t.amount } : { unit, amount: t.amount, activateAfter: act };
}

/** A trailing-stop setting cleaned to its canonical shape, or undefined when unusable. */
export function normaliseTrail(t) {
  return validTrail(t) ?? undefined;
}

/** True when the position carries any exit the engines must watch. */
export function hasManagedExit(p) {
  if (!p) return false;
  return (isNum(p.sl) && p.sl > 0) || (isNum(p.target) && p.target > 0) || !!validTrail(p.trail) || (isNum(p.beAfter) && p.beAfter > 0) || (isNum(p.timeExit) && p.timeExit > 0);
}

/** The tighter of two stops for this direction (higher for a long, lower for a short); NaN-safe. */
export function tighterStop(long, a, b) {
  const okA = isNum(a) && a > 0;
  const okB = isNum(b) && b > 0;
  if (!okA) return okB ? b : undefined;
  if (!okB) return a;
  return long ? Math.max(a, b) : Math.min(a, b);
}

/** Trailing stop for a peak: rounded to the tick away from the market (it never sits closer than asked). */
export function trailStopFor(long, peak, trail) {
  const t = validTrail(trail);
  if (!t || !isNum(peak) || peak <= 0) return NaN;
  const gap = t.unit === "pts" ? t.amount : (peak * t.amount) / 100;
  const raw = long ? peak - gap : peak + gap;
  const v = roundTick(raw, long ? "down" : "up");
  return v > 0 ? v : NaN;
}

/**
 * Advance the ratchet of a position for one mark. Pure. Returns the new `peak`, `trailStop` and
 * `trailKind` (unchanged values when the mark is not usable or nothing moved). `changed` says
 * whether anything moved.
 */
export function advanceExits(p, mark) {
  const prev = { peak: p?.peak, trailStop: p?.trailStop, trailKind: p?.trailKind };
  if (!p || !isNum(mark) || mark <= 0 || !isNum(p.netLots) || p.netLots === 0) return { ...prev, changed: false };
  const long = p.netLots > 0;
  const entry = isNum(p.avgPrice) && p.avgPrice > 0 ? p.avgPrice : mark;
  const startPeak = isNum(p.peak) && p.peak > 0 ? p.peak : entry;
  const peak = long ? Math.max(startPeak, mark) : Math.min(startPeak, mark);
  const favour = long ? peak - entry : entry - peak;
  let stop = isNum(p.trailStop) && p.trailStop > 0 ? p.trailStop : undefined;
  let kind = stop !== undefined ? (p.trailKind === "breakeven" ? "breakeven" : "trail") : undefined;
  const offer = (v, k) => {
    if (!isNum(v) || v <= 0) return;
    const next = tighterStop(long, stop, v);
    if (next !== stop) {
      stop = next;
      kind = k;
    }
  };
  if (isNum(p.beAfter) && p.beAfter > 0 && favour >= p.beAfter - 1e-9) offer(roundTick(entry, long ? "down" : "up"), "breakeven");
  const trail = validTrail(p.trail);
  if (trail && (trail.activateAfter === undefined || favour >= trail.activateAfter - 1e-9)) offer(trailStopFor(long, peak, trail), "trail");
  const next = { peak: round2(peak), trailStop: stop, trailKind: kind };
  const changed = next.peak !== prev.peak || next.trailStop !== prev.trailStop || next.trailKind !== prev.trailKind;
  return { ...next, changed };
}

/** The stop in force: the tighter of the fixed stop and the ratchet stop, with which one it is. */
export function effectiveStop(p) {
  if (!p || !isNum(p.netLots) || p.netLots === 0) return { stop: undefined, kind: null };
  const long = p.netLots > 0;
  const fixed = isNum(p.sl) && p.sl > 0 ? p.sl : undefined;
  const ratchet = isNum(p.trailStop) && p.trailStop > 0 ? p.trailStop : undefined;
  const stop = tighterStop(long, fixed, ratchet);
  if (stop === undefined) return { stop: undefined, kind: null };
  // A tie goes to the fixed stop the trader typed.
  const kind = stop === fixed ? "sl" : p.trailKind === "breakeven" ? "breakeven" : "trail";
  return { stop, kind };
}

/**
 * One evaluation of a position's managed exits at a mark and time: advances the ratchet, then
 * checks the stop in force, the target and the time exit (in that order: the stop wins a tie).
 * Returns { ratchet: {peak, trailStop, trailKind, changed}, hit: kind | null, trigger }.
 */
export function evaluateExits(p, mark, now) {
  const ratchet = advanceExits(p, mark);
  if (!isNum(mark) || mark <= 0 || !isNum(p?.netLots) || p.netLots === 0) return { ratchet, hit: null, trigger: NaN };
  const long = p.netLots > 0;
  const next = { ...p, peak: ratchet.peak, trailStop: ratchet.trailStop, trailKind: ratchet.trailKind };
  const { stop, kind } = effectiveStop(next);
  if (stop !== undefined && (long ? mark <= stop : mark >= stop)) return { ratchet, hit: kind, trigger: stop };
  if (isNum(p.target) && p.target > 0 && (long ? mark >= p.target : mark <= p.target)) return { ratchet, hit: "target", trigger: p.target };
  if (isNum(p.timeExit) && p.timeExit > 0 && isNum(now) && now >= p.timeExit) return { ratchet, hit: "time", trigger: mark };
  return { ratchet, hit: null, trigger: NaN };
}

/**
 * Merge two ratchet states of the same position (the browser's and the proxy's): the better peak
 * and the tighter stop win, so a stale copy can never loosen a stop.
 */
export function mergeRatchet(netLots, a, b) {
  const long = netLots > 0;
  const pk = (x) => (x && isNum(x.peak) && x.peak > 0 ? x.peak : undefined);
  const pa = pk(a);
  const pb = pk(b);
  const peak = pa === undefined ? pb : pb === undefined ? pa : long ? Math.max(pa, pb) : Math.min(pa, pb);
  const sa = a && isNum(a.trailStop) && a.trailStop > 0 ? a.trailStop : undefined;
  const sb = b && isNum(b.trailStop) && b.trailStop > 0 ? b.trailStop : undefined;
  const trailStop = tighterStop(long, sa, sb);
  const trailKind = trailStop === undefined ? undefined : trailStop === sa ? a.trailKind : b.trailKind;
  return { peak, trailStop, trailKind: trailKind === "breakeven" ? "breakeven" : trailStop === undefined ? undefined : "trail" };
}

/**
 * Stop entry orders (SL and SL-M): a buy stop triggers when the mark rises to the trigger, a sell
 * stop when it falls to it. Once triggered, SL-M fills at market and SL rests as a limit.
 */
export function stopTriggered(side, mark, trigger) {
  if (!isNum(mark) || !isNum(trigger) || trigger <= 0) return false;
  return side === "BUY" ? mark >= trigger - 1e-9 : mark <= trigger + 1e-9;
}

/**
 * Fill price for an entry order at a quote, or NaN when it does not fill yet. `o` has orderType
 * ("LIMIT" | "SL" | "SL-M"), side, limitPrice, triggerPrice and `triggered`. Returns the price and
 * whether the order is (now) triggered, so the caller can persist the trigger.
 */
export function entryFill(o, q, slippagePct) {
  const type = o.orderType ?? "LIMIT";
  if (type === "LIMIT") return { price: limitFillPrice(q, o.side, o.limitPrice, slippagePct), triggered: false };
  const triggered = o.triggered === true || stopTriggered(o.side, quoteMark(q), o.triggerPrice);
  if (!triggered) return { price: NaN, triggered: false };
  if (type === "SL-M") return { price: marketFillPrice(q, o.side, slippagePct), triggered: true };
  return { price: limitFillPrice(q, o.side, o.limitPrice, slippagePct), triggered: true };
}
