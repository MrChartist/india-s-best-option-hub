/**
 * The "Protect" section's editable state (stop-loss, target, trailing stop, move-to-cost, time
 * exit) and how it resolves into engine exit settings for an order or an open position.
 */
import { formatNumberIN, formatTimeIST } from "@/lib/options";
import { effectiveStop, riskSideError, type ExitPatch, type ExitSettings, type PaperPosition, type TrailSpec } from "@/lib/paperTrading";
import { exitToPrice, timeExitEpoch, timeExitNote, type ExitBasis, type ExitUnit } from "./ticketMath";

export interface ExitDraft {
  /** Stop-loss value in `slUnit`; empty means no fixed stop. */
  sl: string;
  slUnit: ExitUnit;
  target: string;
  targetUnit: ExitUnit;
  trailOn: boolean;
  trail: string;
  trailUnit: "pts" | "pct";
  /** Start trailing after +X points (empty: at once). */
  trailAfter: string;
  beOn: boolean;
  /** Move the stop to cost after +X points. */
  beAfter: string;
  timeOn: boolean;
  /** HH:MM IST. */
  time: string;
}

export const EMPTY_EXITS: ExitDraft = {
  sl: "",
  slUnit: "pts",
  target: "",
  targetUnit: "pts",
  trailOn: false,
  trail: "",
  trailUnit: "pts",
  trailAfter: "",
  beOn: false,
  beAfter: "",
  timeOn: false,
  time: "15:15",
};

const num = (t: string) => (t.trim() === "" ? NaN : Number(t));
const pos = (v: number) => Number.isFinite(v) && v > 0;

export interface ResolvedExits {
  exits: ExitSettings;
  /** Problems that block the order, in plain words. */
  errors: string[];
  /** Absolute levels (NaN when off or not resolvable yet). */
  slPrice: number;
  targetPrice: number;
}

/** True when the draft sets any exit at all. */
export function draftHasExits(d: ExitDraft): boolean {
  return d.sl.trim() !== "" || d.target.trim() !== "" || d.trailOn || d.beOn || d.timeOn;
}

/**
 * Turn the draft into exit settings against an expected entry. Relative stops (points, percent, ₹ per
 * lot) need the entry; when it is not known yet (1Cliq before its fill) they resolve to NaN here and
 * the caller resolves them again at the fill price.
 */
export function resolveExits(d: ExitDraft, b: ExitBasis, now: Date = new Date()): ResolvedExits {
  const errors: string[] = [];
  const exits: ExitSettings = {};
  const slPrice = d.sl.trim() ? exitToPrice("sl", num(d.sl), d.slUnit, b) : NaN;
  const targetPrice = d.target.trim() ? exitToPrice("target", num(d.target), d.targetUnit, b) : NaN;
  if (d.sl.trim()) {
    if (!pos(num(d.sl))) errors.push("Stop-loss must be a number above zero.");
    else if (pos(slPrice)) exits.sl = slPrice;
    else if (Number.isFinite(b.entry)) errors.push("That stop-loss would be at or below zero premium.");
  }
  if (d.target.trim()) {
    if (!pos(num(d.target))) errors.push("Target must be a number above zero.");
    else if (pos(targetPrice)) exits.target = targetPrice;
    else if (Number.isFinite(b.entry)) errors.push("That target would be at or below zero premium.");
  }
  const side = riskSideError(b.side, b.checkAt ?? b.entry, exits.sl, exits.target)?.replace("the entry", b.checkAt !== undefined ? "the last price" : "the entry") ?? null;
  if (side) errors.push(side);
  if (d.trailOn) {
    const amount = num(d.trail);
    const after = num(d.trailAfter);
    if (!pos(amount) || (d.trailUnit === "pct" && amount >= 100)) errors.push("Trailing stop needs an amount above zero (under 100%).");
    else if (d.trailAfter.trim() && !pos(after)) errors.push("Start trailing after must be a number of points above zero.");
    else exits.trail = { unit: d.trailUnit, amount, ...(pos(after) ? { activateAfter: after } : {}) } satisfies TrailSpec;
  }
  if (d.beOn) {
    const after = num(d.beAfter);
    if (!pos(after)) errors.push("Move SL to cost needs a profit in points above zero.");
    else exits.beAfter = after;
  }
  if (d.timeOn) {
    const note = timeExitNote(d.time, now);
    if (note) errors.push(`Time exit: ${note}`);
    else exits.timeExit = timeExitEpoch(d.time, now);
  }
  return { exits, errors, slPrice, targetPrice };
}

/** One-line summary for the collapsed Protect header: "SL 140 · Target 180 · Trail 10 pts". */
export function draftSummary(d: ExitDraft, r: Pick<ResolvedExits, "slPrice" | "targetPrice">): string {
  const parts: string[] = [];
  const lvl = (raw: string, unit: ExitUnit, px: number) => (Number.isFinite(px) ? formatNumberIN(px, 2) : `${raw} ${unit === "pct" ? "%" : unit === "rs" ? "₹/lot" : "pts"}`);
  if (d.sl.trim()) parts.push(`SL ${lvl(d.sl, d.slUnit, r.slPrice)}`);
  if (d.target.trim()) parts.push(`Target ${lvl(d.target, d.targetUnit, r.targetPrice)}`);
  if (d.trailOn && d.trail.trim()) parts.push(`Trail ${d.trail}${d.trailUnit === "pct" ? "%" : " pts"}`);
  if (d.beOn && d.beAfter.trim()) parts.push(`Cost after +${d.beAfter}`);
  if (d.timeOn) parts.push(`Exit ${d.time}`);
  return parts.join(" · ");
}

/** A draft that shows an open position's current exits (absolute stop and target levels). */
export function draftFromPosition(p: Pick<PaperPosition, "sl" | "target" | "trail" | "beAfter" | "timeExit">): ExitDraft {
  return {
    ...EMPTY_EXITS,
    sl: p.sl !== undefined ? String(p.sl) : "",
    slUnit: "price",
    target: p.target !== undefined ? String(p.target) : "",
    targetUnit: "price",
    trailOn: !!p.trail,
    trail: p.trail ? String(p.trail.amount) : "",
    trailUnit: p.trail?.unit ?? "pts",
    trailAfter: p.trail?.activateAfter !== undefined ? String(p.trail.activateAfter) : "",
    beOn: p.beAfter !== undefined,
    beAfter: p.beAfter !== undefined ? String(p.beAfter) : "",
    timeOn: p.timeExit !== undefined,
    time: p.timeExit !== undefined ? formatTimeIST(p.timeExit).slice(0, 5) : EMPTY_EXITS.time,
  };
}

/**
 * The live exit state of a position in a few words: "Trail 10 pts · SL 142.50 ↑ · Target 180".
 * The arrow shows the stop has been raised (lowered for a short) by the trail or move-to-cost.
 */
export function positionExitState(p: PaperPosition): { text: string; moved: boolean; none: boolean } {
  const parts: string[] = [];
  const { stop, kind } = effectiveStop(p);
  const long = p.netLots > 0;
  const moved = kind === "trail" || kind === "breakeven";
  if (p.trail) parts.push(`Trail ${formatNumberIN(p.trail.amount, p.trail.amount % 1 ? 2 : 0)}${p.trail.unit === "pct" ? "%" : " pts"}${p.trail.activateAfter && !p.trailStop ? ` after +${formatNumberIN(p.trail.activateAfter, 0)}` : ""}`);
  if (stop !== undefined) parts.push(`${kind === "breakeven" ? "SL at cost" : "SL"} ${formatNumberIN(stop, 2)}${moved ? (long ? " ↑" : " ↓") : ""}`);
  if (p.beAfter && kind !== "breakeven") parts.push(`Cost after +${formatNumberIN(p.beAfter, 0)}`);
  if (p.target !== undefined) parts.push(`Target ${formatNumberIN(p.target, 2)}`);
  if (p.timeExit !== undefined) parts.push(`Exit ${formatTimeIST(p.timeExit).slice(0, 5)}`);
  return { text: parts.join(" · "), moved, none: parts.length === 0 };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The patch that turns the position's exits into the draft's (only the fields that changed). */
export function exitPatchFor(p: PaperPosition, d: ExitDraft, now: Date = new Date()): { patch: ExitPatch; errors: string[] } {
  const long = p.netLots > 0;
  const r = resolveExits(d, { side: long ? "BUY" : "SELL", entry: p.avgPrice, lotSize: p.lotSize, checkAt: p.ltp ?? p.avgPrice }, now);
  // An existing time exit that has already passed today is kept as it is rather than flagged.
  const errors = r.errors.filter((e) => !(e.startsWith("Time exit") && p.timeExit !== undefined && d.timeOn));
  const patch: ExitPatch = {};
  const next = r.exits;
  if (!same(next.sl, p.sl)) patch.sl = next.sl ?? null;
  if (!same(next.target, p.target)) patch.target = next.target ?? null;
  if (!same(next.trail, p.trail)) patch.trail = next.trail ?? null;
  if (!same(next.beAfter, p.beAfter)) patch.beAfter = next.beAfter ?? null;
  const time = d.timeOn ? (next.timeExit ?? p.timeExit) : undefined;
  if (!same(time, p.timeExit)) patch.timeExit = time ?? null;
  return { patch, errors };
}
