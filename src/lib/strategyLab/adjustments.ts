/**
 * Strategy adjustments: pure functions that turn an open strategy into an adjusted one. Each
 * adjustment closes the legs it changes at the current market price (booking their P&L) and opens
 * the new legs at the market price, so "after" is the position you would hold and `booked` is the
 * cash already realised on the way. All pricing comes from the caller's `price` (chain quote or
 * Black-76 on the smile) and Greeks come from @/lib/options.
 *
 * Legs are addressed by index into the strategy's leg list (stable across share links).
 */
import { formatDateIST, formatNumberIN, forwardFromSpot, formatINR, formatStrike, greeks76Spot, sideSign, timeToExpiryYears, type Leg, type OptionType } from "@/lib/options";
import { makeLegId, type BuilderLeg } from "@/components/strategy/strategyState";

export type AdjustmentKind = "roll" | "roll-out" | "add-wings" | "shift" | "close" | "hedge";

export type AdjustmentSpec =
  | { kind: "roll"; leg: number; steps: number }
  | { kind: "roll-out"; leg: number }
  | { kind: "add-wings"; width: number }
  | { kind: "shift"; steps: number }
  | { kind: "close"; leg: number }
  | { kind: "hedge"; instrument: "option" | "future" };

export interface Quote {
  premium: number;
  /** Decimal IV, when known. */
  iv?: number;
}

export interface AdjustContext {
  spot: number;
  /** Strike step of the underlying. */
  step: number;
  now: Date;
  r: number;
  q: number;
  /** Decimal ATM IV, the fallback vol for Greeks. */
  atmIv: number;
  /** Listed expiries, ascending. */
  expiries: string[];
  lotSizeFor: (expiry: string) => number;
  /** Price to trade `leg` on its own side (BUY pays the ask side, SELL receives the bid side). */
  price: (leg: Leg) => Quote | null;
}

export type AdjustmentResult =
  | { ok: true; title: string; legs: BuilderLeg[]; booked: number; changes: string[] }
  | { ok: false; reason: string };

export const ADJUSTMENT_LABELS: Record<AdjustmentKind, string> = {
  roll: "Roll strike",
  "roll-out": "Roll to next expiry",
  "add-wings": "Add wings",
  shift: "Shift strikes",
  close: "Close a leg",
  hedge: "Add a hedge",
};

const qtyOf = (l: Leg) => l.lots * l.lotSize;
const opposite = (l: Leg): Leg => ({ ...l, side: l.side === "BUY" ? "SELL" : "BUY" });
const round2 = (x: number) => Math.round(x * 100) / 100;

export function legName(l: Leg): string {
  const side = l.side === "BUY" ? "Buy" : "Sell";
  return l.type === "FUT" ? `${side} ${l.lots} FUT ${formatDateIST(l.expiry)}` : `${side} ${l.lots} × ${formatStrike(l.strike)} ${l.type} ${formatDateIST(l.expiry)}`;
}

/** Cash booked by closing `leg` at `exit` per unit: sign × (exit − entry) × quantity. */
export function bookedOnClose(leg: Leg, exit: number): number {
  return sideSign(leg.side) * (exit - leg.premium) * qtyOf(leg);
}

type Step = { ok: true; booked: number; exit: number } | { ok: false; reason: string };

function closeAtMarket(leg: Leg, ctx: AdjustContext): Step {
  const q = ctx.price(opposite(leg));
  if (!q || !(q.premium > 0)) return { ok: false, reason: `No market price to close ${legName(leg)}.` };
  return { ok: true, exit: q.premium, booked: bookedOnClose(leg, q.premium) };
}

type Open = { ok: true; leg: BuilderLeg } | { ok: false; reason: string };

function openAtMarket(template: Omit<Leg, "premium" | "iv">, ctx: AdjustContext): Open {
  const draft: Leg = { ...template, premium: 0 };
  const q = ctx.price(draft);
  if (!q || !(q.premium > 0)) return { ok: false, reason: `No market price for ${legName(draft)}.` };
  return {
    ok: true,
    leg: { ...draft, id: makeLegId(), enabled: true, premium: round2(q.premium), iv: q.iv, manual: false, requote: false },
  };
}

function enabledLeg(legs: BuilderLeg[], idx: number): BuilderLeg | null {
  const l = legs[idx];
  return l && l.enabled ? l : null;
}

/** Close one leg and open a copy with `patch` applied (roll and roll-out). */
function replaceLeg(legs: BuilderLeg[], idx: number, patch: Partial<Leg>, ctx: AdjustContext, title: string): AdjustmentResult {
  const old = enabledLeg(legs, idx);
  if (!old) return { ok: false, reason: "Pick an enabled leg to adjust." };
  const closed = closeAtMarket(old, ctx);
  if (!closed.ok) return closed;
  const { id: _id, manual: _m, requote: _r, enabled: _e, premium: _p, iv: _iv, ...rest } = old;
  const opened = openAtMarket({ ...rest, ...patch }, ctx);
  if (!opened.ok) return opened;
  const next = legs.map((l, i) => (i === idx ? opened.leg : l));
  return {
    ok: true,
    title,
    legs: next,
    booked: closed.booked,
    changes: [`Close ${legName(old)} at ${formatINR(closed.exit, { decimals: 2 })}`, `Open ${legName(opened.leg)} at ${formatINR(opened.leg.premium, { decimals: 2 })}`],
  };
}

export function rollStrike(legs: BuilderLeg[], idx: number, steps: number, ctx: AdjustContext): AdjustmentResult {
  const old = enabledLeg(legs, idx);
  if (!old) return { ok: false, reason: "Pick an enabled leg to adjust." };
  if (old.type === "FUT") return { ok: false, reason: "A futures leg has no strike to roll." };
  const n = Math.round(steps);
  if (n === 0) return { ok: false, reason: "Choose how many strikes to roll." };
  const strike = old.strike + n * ctx.step;
  if (!(strike > 0)) return { ok: false, reason: "That strike does not exist." };
  return replaceLeg(legs, idx, { strike }, ctx, `Roll ${formatStrike(old.strike)} ${old.type} ${n > 0 ? "up" : "down"} to ${formatStrike(strike)}`);
}

/** The first listed expiry after `expiry`, or null. */
export function nextExpiry(expiry: string, expiries: string[]): string | null {
  return [...expiries].sort().find((e) => e > expiry) ?? null;
}

export function rollOut(legs: BuilderLeg[], idx: number, ctx: AdjustContext): AdjustmentResult {
  const old = enabledLeg(legs, idx);
  if (!old) return { ok: false, reason: "Pick an enabled leg to adjust." };
  const exp = nextExpiry(old.expiry, ctx.expiries);
  if (!exp) return { ok: false, reason: "There is no later expiry to roll to." };
  return replaceLeg(legs, idx, { expiry: exp, lotSize: ctx.lotSizeFor(exp) }, ctx, `Roll ${old.type === "FUT" ? "FUT" : `${formatStrike(old.strike)} ${old.type}`} out to ${formatDateIST(exp)}`);
}

export function closeLeg(legs: BuilderLeg[], idx: number, ctx: AdjustContext): AdjustmentResult {
  const old = enabledLeg(legs, idx);
  if (!old) return { ok: false, reason: "Pick an enabled leg to close." };
  if (legs.filter((l) => l.enabled).length < 2) return { ok: false, reason: "Closing the only leg exits the strategy. Use Clear instead." };
  const closed = closeAtMarket(old, ctx);
  if (!closed.ok) return closed;
  return {
    ok: true,
    title: `Close ${old.type === "FUT" ? "FUT" : `${formatStrike(old.strike)} ${old.type}`}`,
    legs: legs.filter((_, i) => i !== idx),
    booked: closed.booked,
    changes: [`Close ${legName(old)} at ${formatINR(closed.exit, { decimals: 2 })}`],
  };
}

/** Close every enabled option leg and reopen it `steps` strikes away. */
export function shiftAll(legs: BuilderLeg[], steps: number, ctx: AdjustContext): AdjustmentResult {
  const n = Math.round(steps);
  if (n === 0) return { ok: false, reason: "Choose how many strikes to shift." };
  const targets = legs.map((l, i) => ({ l, i })).filter(({ l }) => l.enabled && l.type !== "FUT");
  if (targets.length === 0) return { ok: false, reason: "There are no option legs to shift." };
  let booked = 0;
  const changes: string[] = [];
  const next = [...legs];
  for (const { l, i } of targets) {
    const strike = l.strike + n * ctx.step;
    if (!(strike > 0)) return { ok: false, reason: "That shift goes below the lowest strike." };
    const closed = closeAtMarket(l, ctx);
    if (!closed.ok) return closed;
    const { id: _id, manual: _m, requote: _r, enabled: _e, premium: _p, iv: _iv, ...rest } = l;
    const opened = openAtMarket({ ...rest, strike }, ctx);
    if (!opened.ok) return opened;
    booked += closed.booked;
    next[i] = opened.leg;
    changes.push(`${formatStrike(l.strike)} ${l.type} → ${formatStrike(strike)} ${l.type}`);
  }
  return { ok: true, title: `Shift all strikes ${n > 0 ? "up" : "down"} ${Math.abs(n)} step${Math.abs(n) === 1 ? "" : "s"}`, legs: next, booked, changes };
}

/**
 * Buy a protective wing `width` strikes beyond every short option that is not already covered by
 * a long option of the same type and expiry further out of the money. A short straddle becomes an
 * iron fly; a short strangle becomes an iron condor. Nothing is closed, so nothing is booked.
 */
export function addWings(legs: BuilderLeg[], width: number, ctx: AdjustContext): AdjustmentResult {
  const w = Math.max(1, Math.round(width));
  const added: BuilderLeg[] = [];
  const changes: string[] = [];
  // Long lots still free to cover a short, per leg index.
  const free = new Map<number, number>(legs.map((l, i) => [i, l.enabled && l.side === "BUY" && l.type !== "FUT" ? l.lots : 0]));
  for (const short of legs) {
    if (!short.enabled || short.side !== "SELL" || short.type === "FUT") continue;
    let need = short.lots;
    legs.forEach((l, i) => {
      if (need <= 0 || l.type !== short.type || l.expiry !== short.expiry) return;
      const further = short.type === "CE" ? l.strike > short.strike : l.strike < short.strike;
      const avail = free.get(i) ?? 0;
      if (!further || avail <= 0) return;
      const take = Math.min(avail, need);
      free.set(i, avail - take);
      need -= take;
    });
    if (need <= 0) continue;
    const strike = short.type === "CE" ? short.strike + w * ctx.step : short.strike - w * ctx.step;
    if (!(strike > 0)) return { ok: false, reason: "The wing would be below the lowest strike. Use a narrower width." };
    const opened = openAtMarket({ symbol: short.symbol, type: short.type, side: "BUY", strike, expiry: short.expiry, lots: need, lotSize: short.lotSize }, ctx);
    if (!opened.ok) return opened;
    added.push(opened.leg);
    changes.push(`Buy ${need} × ${formatStrike(strike)} ${short.type} at ${formatINR(opened.leg.premium, { decimals: 2 })}`);
  }
  if (added.length === 0) return { ok: false, reason: "Every short option already has a wing." };
  const next = [...legs, ...added];
  return { ok: true, title: wingsTitle(next), legs: next, booked: 0, changes };
}

function wingsTitle(legs: Leg[]): string {
  const on = legs.filter((l) => l.enabled !== false && l.type !== "FUT");
  const shortCE = on.filter((l) => l.side === "SELL" && l.type === "CE");
  const shortPE = on.filter((l) => l.side === "SELL" && l.type === "PE");
  if (shortCE.length === 1 && shortPE.length === 1 && on.length === 4) {
    return shortCE[0].strike === shortPE[0].strike ? "Convert to iron fly" : "Convert to iron condor";
  }
  return "Add wings (turn shorts into spreads)";
}

/** Net position delta (in units of the underlying), from @/lib/options Greeks. */
export function netDelta(legs: Leg[], ctx: Pick<AdjustContext, "spot" | "now" | "r" | "q" | "atmIv">): number {
  let d = 0;
  for (const l of legs) {
    if (l.enabled === false) continue;
    d += sideSign(l.side) * qtyOf(l) * unitDelta(l, ctx);
  }
  return d;
}

function unitDelta(l: Leg, ctx: Pick<AdjustContext, "spot" | "now" | "r" | "q" | "atmIv">): number {
  if (l.type === "FUT") return 1;
  const T = timeToExpiryYears(l.expiry, ctx.now);
  if (!(T > 0)) return 0;
  const F = forwardFromSpot(ctx.spot, T, ctx.r, ctx.q);
  return greeks76Spot({ F, K: l.strike, T, r: ctx.r, sigma: Math.max(l.iv ?? ctx.atmIv, 0.001), type: l.type }, ctx.spot).delta;
}

/** Target |Δ| of the protective option a hedge buys. */
const HEDGE_DELTA = 0.35;

/**
 * Bring net delta near zero: buy futures against it, or buy ~0.35Δ options on the other side
 * (puts against a long delta, calls against a short delta). Lots are rounded, so a small residual
 * delta can remain.
 */
export function addHedge(legs: BuilderLeg[], instrument: "option" | "future", ctx: AdjustContext): AdjustmentResult {
  const on = legs.filter((l) => l.enabled);
  if (on.length === 0) return { ok: false, reason: "Add legs before hedging." };
  const delta = netDelta(on, ctx);
  const front = on.map((l) => l.expiry).sort()[0];
  const lotSize = ctx.lotSizeFor(front) || on[0].lotSize;
  if (Math.abs(delta) < 0.25 * lotSize) return { ok: false, reason: "Net delta is already within a quarter lot of zero." };
  const symbol = on[0].symbol;
  if (instrument === "future") {
    const lots = Math.round(Math.abs(delta) / lotSize);
    if (lots < 1) return { ok: false, reason: "Net delta is smaller than one futures lot." };
    const opened = openAtMarket({ symbol, type: "FUT", side: delta > 0 ? "SELL" : "BUY", strike: 0, expiry: front, lots, lotSize }, ctx);
    if (!opened.ok) return opened;
    return { ok: true, title: `Hedge delta with ${lots} futures lot${lots === 1 ? "" : "s"}`, legs: [...legs, opened.leg], booked: 0, changes: [`${legName(opened.leg)} at ${formatINR(opened.leg.premium, { decimals: 2 })}`] };
  }
  const type: OptionType = delta > 0 ? "PE" : "CE";
  const atm = Math.round(ctx.spot / ctx.step) * ctx.step;
  let best: { strike: number; d: number } | null = null;
  for (let k = 0; k <= 20; k++) {
    const strike = type === "PE" ? atm - k * ctx.step : atm + k * ctx.step;
    if (!(strike > 0)) break;
    const q = ctx.price({ symbol, type, side: "BUY", strike, expiry: front, lots: 1, lotSize, premium: 0 });
    const d = Math.abs(unitDelta({ symbol, type, side: "BUY", strike, expiry: front, lots: 1, lotSize, premium: 0, iv: q?.iv }, ctx));
    if (!(d > 0)) continue;
    if (!best || Math.abs(d - HEDGE_DELTA) < Math.abs(best.d - HEDGE_DELTA)) best = { strike, d };
  }
  if (!best) return { ok: false, reason: "No hedge strike could be priced." };
  const lots = Math.max(1, Math.round(Math.abs(delta) / (best.d * lotSize)));
  const opened = openAtMarket({ symbol, type, side: "BUY", strike: best.strike, expiry: front, lots, lotSize }, ctx);
  if (!opened.ok) return opened;
  return {
    ok: true,
    title: `Hedge delta with ${lots} × ${formatStrike(best.strike)} ${type}`,
    legs: [...legs, opened.leg],
    booked: 0,
    changes: [`${legName(opened.leg)} at ${formatINR(opened.leg.premium, { decimals: 2 })} (about ${formatNumberIN(best.d, 2)}Δ each)`],
  };
}

/** A sensible first adjustment: wings when there is an uncovered short, else roll the first leg. */
export function defaultAdjustment(legs: Leg[]): AdjustmentSpec {
  const shorts = legs.filter((l) => l.enabled !== false && l.side === "SELL" && l.type !== "FUT");
  const longs = legs.filter((l) => l.enabled !== false && l.side === "BUY" && l.type !== "FUT");
  if (shorts.length && longs.length < shorts.length) return { kind: "add-wings", width: 4 };
  const first = Math.max(0, legs.findIndex((l) => l.enabled !== false));
  return { kind: "roll", leg: first, steps: 1 };
}

/** Run one adjustment spec. */
export function applyAdjustment(legs: BuilderLeg[], spec: AdjustmentSpec, ctx: AdjustContext): AdjustmentResult {
  switch (spec.kind) {
    case "roll":
      return rollStrike(legs, spec.leg, spec.steps, ctx);
    case "roll-out":
      return rollOut(legs, spec.leg, ctx);
    case "add-wings":
      return addWings(legs, spec.width, ctx);
    case "shift":
      return shiftAll(legs, spec.steps, ctx);
    case "close":
      return closeLeg(legs, spec.leg, ctx);
    case "hedge":
      return addHedge(legs, spec.instrument, ctx);
  }
}

/**
 * Two futures legs whose P&L is a constant `cash` at every price and date: BUY at 0 and SELL at
 * `cash` (or the mirror for a negative amount). Lets the shared payoff maths include P&L already
 * booked by an adjustment without a special case.
 */
export function cashLegs(cash: number, symbol: string, expiry: string): Leg[] {
  if (!Number.isFinite(cash) || Math.abs(cash) < 0.005 || !expiry) return [];
  const c = round2(Math.abs(cash));
  const base = { symbol, type: "FUT" as const, strike: 0, expiry, lots: 1, lotSize: 1, enabled: true };
  return cash > 0
    ? [{ ...base, side: "BUY", premium: 0 }, { ...base, side: "SELL", premium: c }]
    : [{ ...base, side: "BUY", premium: c }, { ...base, side: "SELL", premium: 0 }];
}

// ───────────────────────────── Share links ─────────────────────────────

const KINDS: readonly AdjustmentKind[] = ["roll", "roll-out", "add-wings", "shift", "close", "hedge"];

/** Compact, URL-safe form of a spec: "roll.2.-1", "hedge.option". */
export function encodeAdjustment(spec: AdjustmentSpec): string {
  switch (spec.kind) {
    case "roll":
      return `roll.${spec.leg}.${spec.steps}`;
    case "roll-out":
    case "close":
      return `${spec.kind}.${spec.leg}`;
    case "add-wings":
      return `add-wings.${spec.width}`;
    case "shift":
      return `shift.${spec.steps}`;
    case "hedge":
      return `hedge.${spec.instrument}`;
  }
}

const int = (s: string | undefined, min: number, max: number): number | null => {
  if (s === undefined || !/^-?\d{1,3}$/.test(s)) return null;
  const n = Number(s);
  return n >= min && n <= max ? n : null;
};

/** Parse encodeAdjustment's output. Anything malformed returns null (never throws). */
export function decodeAdjustment(raw: string | null | undefined): AdjustmentSpec | null {
  if (typeof raw !== "string" || raw.length > 40) return null;
  const [kind, a, b, extra] = raw.split(".");
  if (!(KINDS as readonly string[]).includes(kind) || extra !== undefined) return null;
  switch (kind as AdjustmentKind) {
    case "roll": {
      const leg = int(a, 0, 39);
      const steps = int(b, -50, 50);
      return leg !== null && steps !== null && steps !== 0 ? { kind: "roll", leg, steps } : null;
    }
    case "roll-out":
    case "close": {
      const leg = int(a, 0, 39);
      return leg !== null && b === undefined ? { kind: kind as "roll-out" | "close", leg } : null;
    }
    case "add-wings": {
      const width = int(a, 1, 50);
      return width !== null && b === undefined ? { kind: "add-wings", width } : null;
    }
    case "shift": {
      const steps = int(a, -50, 50);
      return steps !== null && steps !== 0 && b === undefined ? { kind: "shift", steps } : null;
    }
    case "hedge":
      return (a === "option" || a === "future") && b === undefined ? { kind: "hedge", instrument: a } : null;
  }
}
