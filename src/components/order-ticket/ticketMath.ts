/**
 * Pure helpers behind the shared order ticket: tick snapping, the price ladder, stop / target unit
 * conversion, reward:risk, the trailing-stop example line, the submit label and inline validation.
 * No React here, so every rule is unit-tested on its own.
 */
import { DASH, formatINR, formatNumberIN, formatStrike, istDateString, toISTDate } from "@/lib/options";
import type { OptionType, Side } from "@/lib/options";
import { trailStopFor, type TrailSpec } from "@/lib/paperTrading";

export const DEFAULT_TICK = 0.05;

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const round2 = (v: number) => Math.round(v * 100) / 100;

/** Snap a price to the nearest tick (NaN stays NaN). */
export function snapToTick(v: number, tick: number = DEFAULT_TICK): number {
  if (!isNum(v)) return NaN;
  const t = tick > 0 ? tick : DEFAULT_TICK;
  return round2(Math.round(v / t + 1e-9) * t);
}

/** One tick up or down from `v`, snapped; never below one tick. */
export function nudgeTick(v: number, dir: 1 | -1, tick: number = DEFAULT_TICK): number {
  const t = tick > 0 ? tick : DEFAULT_TICK;
  const base = isNum(v) && v > 0 ? snapToTick(v, t) : t;
  return Math.max(t, round2(base + dir * t));
}

/** Text for a price input: two decimals, or empty for NaN. */
export function priceText(v: number): string {
  return isNum(v) && v > 0 ? v.toFixed(2) : "";
}

// ── Stop-loss and target units ──

/** pts: premium points from entry · pct: percent of entry · rs: ₹ per lot · price: absolute premium. */
export type ExitUnit = "pts" | "pct" | "rs" | "price";

export const EXIT_UNIT_LABEL: Record<ExitUnit, string> = { pts: "Pts", pct: "%", rs: "₹/lot", price: "Price" };
export const EXIT_UNIT_NAME: Record<ExitUnit, string> = { pts: "points", pct: "percent", rs: "rupees per lot", price: "premium price" };

export interface ExitBasis {
  side: Side;
  /** Expected entry premium (NaN when not known yet, e.g. a 1Cliq order before its fill). */
  entry: number;
  lotSize: number;
  tick?: number;
  /** Price the stop and target must sit either side of (defaults to the entry; an open position uses its mark). */
  checkAt?: number;
}

/** Distance in premium points that `value` in `unit` stands for (NaN when it needs an unknown entry). */
function distancePts(value: number, unit: ExitUnit, b: ExitBasis): number {
  if (!isNum(value) || value <= 0) return NaN;
  if (unit === "pts") return value;
  if (unit === "pct") return isNum(b.entry) && b.entry > 0 ? (b.entry * value) / 100 : NaN;
  if (unit === "rs") return b.lotSize > 0 ? value / b.lotSize : NaN;
  return NaN;
}

/**
 * The absolute premium level of a stop-loss or target entered in `unit`. A stop sits against the
 * position (below the entry for a buy, above it for a sell); a target sits with it. Snapped to the tick.
 */
export function exitToPrice(kind: "sl" | "target", value: number, unit: ExitUnit, b: ExitBasis): number {
  if (!isNum(value) || value <= 0) return NaN;
  if (unit === "price") return snapToTick(value, b.tick);
  const d = distancePts(value, unit, b);
  if (!isNum(d) || !isNum(b.entry) || b.entry <= 0) return NaN;
  const against = b.side === "BUY" ? -1 : 1;
  const dir = kind === "sl" ? against : -against;
  return snapToTick(b.entry + dir * d, b.tick);
}

/** The same level expressed in another unit (for switching units without losing the value). */
export function priceToExit(kind: "sl" | "target", price: number, unit: ExitUnit, b: ExitBasis): number {
  if (!isNum(price) || price <= 0) return NaN;
  if (unit === "price") return price;
  if (!isNum(b.entry) || b.entry <= 0) return NaN;
  const against = b.side === "BUY" ? -1 : 1;
  const dir = kind === "sl" ? against : -against;
  const pts = (price - b.entry) * dir;
  if (unit === "pts") return round2(pts);
  if (unit === "pct") return round2((pts / b.entry) * 100);
  return round2(pts * b.lotSize);
}

/** Convert a typed value from one unit to another through its premium level (NaN when that needs an unknown entry). */
export function convertExitValue(kind: "sl" | "target", value: number, from: ExitUnit, to: ExitUnit, b: ExitBasis): number {
  if (from === to) return value;
  if (isNum(b.entry) && b.entry > 0) return priceToExit(kind, exitToPrice(kind, value, from, b), to, b);
  // No entry yet: only points and rupees per lot convert (through the lot size).
  const pts = from === "pts" ? value : from === "rs" && b.lotSize > 0 ? value / b.lotSize : NaN;
  if (!isNum(pts)) return NaN;
  return to === "pts" ? round2(pts) : to === "rs" ? round2(pts * b.lotSize) : NaN;
}

/** ₹ at risk and ₹ to gain for the whole position, and reward per unit of risk. */
export function rewardRisk(b: ExitBasis & { lots: number }, sl: number, target: number): { risk: number; reward: number; ratio: number } {
  const qty = b.lots * b.lotSize;
  const long = b.side === "BUY";
  const risk = isNum(sl) && isNum(b.entry) ? (long ? b.entry - sl : sl - b.entry) * qty : NaN;
  const reward = isNum(target) && isNum(b.entry) ? (long ? target - b.entry : b.entry - target) * qty : NaN;
  const ratio = risk > 0 && reward > 0 ? reward / risk : NaN;
  return { risk: risk > 0 ? round2(risk) : NaN, reward: reward > 0 ? round2(reward) : NaN, ratio };
}

/** "1 : 2.4" */
export function formatRatio(r: number): string {
  return isNum(r) && r > 0 ? `1 : ${formatNumberIN(r, r >= 10 ? 0 : 1, { minDecimals: 0 })}` : DASH;
}

// ── Trailing stop ──

/** Points a trail amount stands for at a premium (percent trails scale with the price). */
export function trailGapPts(trail: TrailSpec, at: number): number {
  return trail.unit === "pts" ? trail.amount : (at * trail.amount) / 100;
}

/**
 * The example line under the trailing stop: once the premium moves `max(activation, gap)` in your
 * favour, where the stop will be. Null when it cannot be worked out (no entry, or a short whose
 * example would need a premium at or below zero).
 */
export function trailExample(side: Side, entry: number, trail: TrailSpec | undefined): { reach: number; stop: number } | null {
  if (!trail || !(trail.amount > 0) || !isNum(entry) || entry <= 0) return null;
  const long = side === "BUY";
  const step = Math.max(trail.activateAfter ?? 0, trailGapPts(trail, entry));
  const reach = snapToTick(long ? entry + step : entry - step);
  if (!(reach > 0)) return null;
  const stop = trailStopFor(long, reach, trail);
  return isNum(stop) && stop > 0 ? { reach, stop } : null;
}

// ── Labels ──

export function lotsLabel(lots: number): string {
  return `${formatNumberIN(lots)} ${lots === 1 ? "lot" : "lots"}`;
}

/** "Buy 2 lots NIFTY 24,300 CE" */
export function submitLabel(o: { side: Side; lots: number; symbol: string; strike: number; type: OptionType }): string {
  const verb = o.side === "BUY" ? "Buy" : "Sell";
  const lots = isNum(o.lots) && o.lots > 0 ? lotsLabel(o.lots) : "";
  const strike = isNum(o.strike) ? formatStrike(o.strike) : "";
  return [verb, lots, o.symbol, strike, o.type].filter(Boolean).join(" ");
}

// ── Inline validation ──

export interface LadderQuote {
  bid: number;
  ask: number;
  ltp: number;
}

/** Plain-language note on a limit price against the touch: taker fills, or far from the market. */
export function limitNote(side: Side, limit: number, q: LadderQuote | null): { tone: "info" | "warning"; text: string } | null {
  if (!isNum(limit) || limit <= 0 || !q) return null;
  if (side === "BUY" && q.ask > 0 && limit >= q.ask) return { tone: "info", text: `Limit at or above the ask (${formatNumberIN(q.ask, 2)}) will fill immediately as taker.` };
  if (side === "SELL" && q.bid > 0 && limit <= q.bid) return { tone: "info", text: `Limit at or below the bid (${formatNumberIN(q.bid, 2)}) will fill immediately as taker.` };
  const ref = q.bid > 0 && q.ask > 0 ? (q.bid + q.ask) / 2 : q.ltp;
  if (ref > 0 && Math.abs(limit - ref) / ref > 0.2) return { tone: "warning", text: `Limit is ${formatNumberIN((Math.abs(limit - ref) / ref) * 100, 0)}% away from the market; it may not fill today.` };
  return null;
}

/** Trigger on the wrong side of the last price for a stop entry. */
export function triggerNote(side: Side, trigger: number, ltp: number): string | null {
  if (!isNum(trigger) || trigger <= 0 || !isNum(ltp) || ltp <= 0) return null;
  if (side === "BUY" && trigger <= ltp) return `A buy stop triggers when the price rises: set the trigger above the last price (${formatNumberIN(ltp, 2)}).`;
  if (side === "SELL" && trigger >= ltp) return `A sell stop triggers when the price falls: set the trigger below the last price (${formatNumberIN(ltp, 2)}).`;
  return null;
}

/** Exchange freeze-quantity warning, from the instrument registry (no number is invented). */
export function freezeNote(lots: number, lotSize: number, freezeQty: number | undefined, exchange: string): string | null {
  if (!isNum(freezeQty) || freezeQty <= 0 || !(lots > 0) || !(lotSize > 0)) return null;
  const qty = lots * lotSize;
  if (qty <= freezeQty) return null;
  const slices = Math.ceil(qty / freezeQty);
  return `${formatNumberIN(qty)} qty is above the ${exchange} freeze limit of ${formatNumberIN(freezeQty)} per order. A broker would need ${slices} orders (iceberg or slicing).`;
}

/** Whole lots the free funds cover at a per-lot cost (premium + charges for a buy, margin for a sell). */
export function maxAffordableLots(available: number, perLot: number, cap = 500): number {
  if (!isNum(available) || !isNum(perLot) || available <= 0 || perLot <= 0) return 0;
  return Math.max(0, Math.min(cap, Math.floor(available / perLot)));
}

/** Underlying level where the option breaks even at expiry: strike ± premium. */
export function expiryBreakeven(type: OptionType, strike: number, premium: number): number {
  if (!isNum(strike) || !isNum(premium) || premium <= 0) return NaN;
  return type === "CE" ? strike + premium : strike - premium;
}

// ── Time exit ──

/** Epoch ms of HH:MM IST today, or NaN for a malformed time. */
export function timeExitEpoch(hhmm: string, now: Date = new Date()): number {
  if (!/^\d{1,2}:\d{2}$/.test(hhmm)) return NaN;
  const [h, m] = hhmm.split(":").map(Number);
  if (h > 23 || m > 59) return NaN;
  return toISTDate(istDateString(now), hhmm).getTime();
}

/** Note for a time exit: passed, outside market hours, or null when fine. */
export function timeExitNote(hhmm: string, now: Date = new Date()): string | null {
  const t = timeExitEpoch(hhmm, now);
  if (!isNum(t)) return "Enter a time as HH:MM (IST).";
  if (t <= now.getTime()) return "That time has already passed today.";
  const mins = Number(hhmm.slice(0, hhmm.indexOf(":"))) * 60 + Number(hhmm.slice(hhmm.indexOf(":") + 1));
  if (mins < 9 * 60 + 15 || mins > 15 * 60 + 30) return "Pick a time inside market hours (09:15 to 15:30 IST).";
  return null;
}

/** "₹1,250" with no decimals, for preview figures. */
export function rupees(v: number): string {
  return formatINR(v, { decimals: 0 });
}
