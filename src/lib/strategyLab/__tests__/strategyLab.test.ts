import { describe, expect, it } from "vitest";
import {
  black76Price,
  forwardFromSpot,
  maxProfitLoss,
  strategyPayoffAtExpiry,
  timeToExpiryYears,
  toISTDate,
  type Leg,
} from "@/lib/options";
import { toBuilderLegs, type BuilderLeg } from "@/components/strategy/strategyState";
import {
  addHedge,
  addWings,
  applyAdjustment,
  bookedOnClose,
  cashLegs,
  closeLeg,
  decodeAdjustment,
  encodeAdjustment,
  netDelta,
  nextExpiry,
  rollOut,
  rollStrike,
  shiftAll,
  type AdjustContext,
  type AdjustmentSpec,
} from "../adjustments";
import { bestIndexes, compareMetrics, metricDelta, METRIC_ROWS, strategyMetrics, type StrategyMetrics } from "../metrics";
import { heatCellColor, pnlHeatGrid } from "../heatmap";
import { canRedo, canUndo, createHistory, historyKey, pushHistory, redoHistory, undoHistory } from "../history";
import { loadReplay, replayLabel, type ReplayReader } from "../replay";
import { overlaySeries } from "../overlay";
import { addPin, makePin, MAX_PINS, pinLegs, removePin } from "../compare";
import type { ChainSnapshot } from "@/lib/snapshotStore";

const NOW = new Date("2026-10-19T05:00:00Z"); // Mon 19 Oct 2026, 10:30 IST
const EXP1 = "2026-10-27";
const EXP2 = "2026-11-03";
const SPOT = 25000;
const LOT = 65;
const R = 0.065;
const SIGMA = 0.14;

/** Flat-vol Black-76 at the mid: the same price both ways, so closes are easy to check by hand. */
function model(l: Leg): number {
  if (l.type === "FUT") return Math.round(forwardFromSpot(SPOT, timeToExpiryYears(l.expiry, NOW), R, 0) * 100) / 100;
  const T = timeToExpiryYears(l.expiry, NOW);
  return black76Price({ F: forwardFromSpot(SPOT, T, R, 0), K: l.strike, T, r: R, sigma: SIGMA, type: l.type });
}

const ctx: AdjustContext = {
  spot: SPOT,
  step: 50,
  now: NOW,
  r: R,
  q: 0,
  atmIv: SIGMA,
  expiries: [EXP1, EXP2],
  lotSizeFor: () => LOT,
  price: (l) => ({ premium: model(l), iv: SIGMA }),
};

const leg = (o: Partial<Leg> & Pick<Leg, "type" | "side" | "strike">): Leg => ({ symbol: "NIFTY", expiry: EXP1, lots: 1, lotSize: LOT, premium: 0, iv: SIGMA, ...o });
const priced = (legs: Leg[]): BuilderLeg[] => toBuilderLegs(legs.map((l) => ({ ...l, premium: Math.round(model(l) * 100) / 100 })));

const shortStraddle = () => priced([leg({ type: "CE", side: "SELL", strike: 25000 }), leg({ type: "PE", side: "SELL", strike: 25000 })]);
const shortStrangle = () => priced([leg({ type: "CE", side: "SELL", strike: 25300 }), leg({ type: "PE", side: "SELL", strike: 24700 })]);

const metricsInput = { spot: SPOT, now: NOW, r: R, q: 0, atmIv: SIGMA, smile: () => SIGMA, roundTrip: false };

// ───────────────────────────── Adjustments ─────────────────────────────

describe("adjustments: legs", () => {
  it("roll up closes the leg at market, opens the new strike and books the difference", () => {
    const legs = shortStraddle();
    legs[0] = { ...legs[0], premium: 150 }; // sold earlier at ₹150
    const res = rollStrike(legs, 0, 2, ctx);
    if (!res.ok) throw new Error(res.reason);
    expect(res.legs).toHaveLength(2);
    expect(res.legs[0]).toMatchObject({ type: "CE", side: "SELL", strike: 25100, expiry: EXP1, lots: 1 });
    expect(res.legs[0].premium).toBeCloseTo(model(res.legs[0]), 1);
    expect(res.legs[0].id).not.toBe(legs[0].id);
    expect(res.legs[1]).toBe(legs[1]);
    // Short: booked = −(exit − entry) × qty.
    expect(res.booked).toBeCloseTo(-(model(legs[0]) - 150) * LOT, 6);
    expect(res.title).toMatch(/Roll 25,000 CE up to 25,100/);
  });

  it("roll down moves the strike lower; a futures leg cannot be rolled by strike", () => {
    const res = rollStrike(shortStraddle(), 1, -3, ctx);
    expect(res.ok && res.legs[1].strike).toBe(24850);
    const fut = priced([leg({ type: "FUT", side: "BUY", strike: 0 })]);
    expect(rollStrike(fut, 0, 1, ctx)).toMatchObject({ ok: false });
  });

  it("roll out keeps the strike and moves to the next listed expiry", () => {
    const res = rollOut(shortStraddle(), 0, ctx);
    if (!res.ok) throw new Error(res.reason);
    expect(res.legs[0]).toMatchObject({ strike: 25000, expiry: EXP2, type: "CE", side: "SELL" });
    expect(res.legs[0].premium).toBeGreaterThan(shortStraddle()[0].premium); // more time, more premium
    expect(nextExpiry(EXP2, ctx.expiries)).toBeNull();
    expect(rollOut(res.legs, 0, ctx)).toMatchObject({ ok: false, reason: /no later expiry/ });
  });

  it("add wings turns a short straddle into an iron fly and caps the loss", () => {
    const before = shortStraddle();
    expect(maxProfitLoss(before).unlimitedLoss).toBe(true);
    const res = addWings(before, 4, ctx);
    if (!res.ok) throw new Error(res.reason);
    expect(res.title).toBe("Convert to iron fly");
    expect(res.booked).toBe(0);
    const wings = res.legs.slice(2);
    expect(wings).toEqual([
      expect.objectContaining({ type: "CE", side: "BUY", strike: 25200, lots: 1 }),
      expect.objectContaining({ type: "PE", side: "BUY", strike: 24800, lots: 1 }),
    ]);
    const mpl = maxProfitLoss(res.legs);
    expect(mpl.unlimitedLoss).toBe(false);
    // Iron fly max loss = width − net credit, per unit.
    const credit = before[0].premium + before[1].premium - wings[0].premium - wings[1].premium;
    expect(mpl.maxLoss).toBeCloseTo(-(200 - credit) * LOT, 4);
    // A second call has nothing left to cover.
    expect(addWings(res.legs, 4, ctx)).toMatchObject({ ok: false });
  });

  it("add wings turns a short strangle into an iron condor", () => {
    const res = addWings(shortStrangle(), 2, ctx);
    expect(res.ok && res.title).toBe("Convert to iron condor");
    expect(res.ok && res.legs.slice(2).map((l) => l.strike)).toEqual([25400, 24600]);
  });

  it("shift moves every option leg and books each close", () => {
    const legs = shortStrangle().map((l) => ({ ...l, premium: l.premium + 10 }));
    const res = shiftAll(legs, -1, ctx);
    if (!res.ok) throw new Error(res.reason);
    expect(res.legs.map((l) => l.strike)).toEqual([25250, 24650]);
    const expected = legs.reduce((s, l) => s + bookedOnClose(l, model(l)), 0);
    expect(res.booked).toBeCloseTo(expected, 6);
    expect(res.booked).toBeCloseTo(2 * 10 * LOT, 0); // each short was sold ₹10 above today's price
  });

  it("close removes the leg and books its P&L; the last leg cannot be closed", () => {
    const legs = priced([leg({ type: "CE", side: "BUY", strike: 25000 }), leg({ type: "CE", side: "SELL", strike: 25200 })]);
    legs[0] = { ...legs[0], premium: 100 };
    const res = closeLeg(legs, 0, ctx);
    if (!res.ok) throw new Error(res.reason);
    expect(res.legs).toEqual([legs[1]]);
    expect(res.booked).toBeCloseTo((model(legs[0]) - 100) * LOT, 6);
    expect(closeLeg(res.legs, 0, ctx)).toMatchObject({ ok: false });
  });

  it("hedge with futures brings net delta within half a lot of zero", () => {
    const legs = priced([leg({ type: "CE", side: "BUY", strike: 24800, lots: 3 })]);
    const before = netDelta(legs, ctx);
    expect(before).toBeGreaterThan(LOT);
    const res = addHedge(legs, "future", ctx);
    if (!res.ok) throw new Error(res.reason);
    const fut = res.legs[1];
    expect(fut).toMatchObject({ type: "FUT", side: "SELL", lots: Math.round(before / LOT) });
    expect(Math.abs(netDelta(res.legs, ctx))).toBeLessThanOrEqual(LOT / 2);
  });

  it("hedge with options buys puts against a long delta and shrinks it", () => {
    const legs = priced([leg({ type: "PE", side: "SELL", strike: 25000, lots: 2 })]);
    const before = netDelta(legs, ctx);
    const res = addHedge(legs, "option", ctx);
    if (!res.ok) throw new Error(res.reason);
    expect(res.legs[1]).toMatchObject({ type: "PE", side: "BUY" });
    expect(res.legs[1].strike).toBeLessThan(SPOT);
    expect(Math.abs(netDelta(res.legs, ctx))).toBeLessThan(Math.abs(before) / 2);
    // Already flat: nothing to hedge.
    expect(addHedge(shortStraddle(), "option", ctx)).toMatchObject({ ok: false });
  });

  it("refuses when a price is missing instead of inventing one", () => {
    const noPrice: AdjustContext = { ...ctx, price: () => null };
    expect(rollStrike(shortStraddle(), 0, 1, noPrice)).toMatchObject({ ok: false, reason: /No market price/ });
    expect(addWings(shortStraddle(), 2, noPrice)).toMatchObject({ ok: false, reason: /No market price/ });
  });

  it("closing a long takes the bid side and closing a short the ask side", () => {
    const sides: string[] = [];
    const spy: AdjustContext = { ...ctx, price: (l) => (sides.push(l.side), { premium: 10 }) };
    closeLeg(priced([leg({ type: "CE", side: "BUY", strike: 25000 }), leg({ type: "PE", side: "SELL", strike: 25000 })]), 0, spy);
    closeLeg(priced([leg({ type: "CE", side: "BUY", strike: 25000 }), leg({ type: "PE", side: "SELL", strike: 25000 })]), 1, spy);
    expect(sides).toEqual(["SELL", "BUY"]);
  });
});

describe("adjustments: maths", () => {
  it("cash legs add a constant at every price and date", () => {
    for (const cash of [1234.5, -987.25]) {
      const c = cashLegs(cash, "NIFTY", EXP1);
      for (const S of [20000, 25000, 31000]) expect(strategyPayoffAtExpiry(c, S)).toBeCloseTo(cash, 6);
    }
    expect(cashLegs(0, "NIFTY", EXP1)).toEqual([]);
  });

  it("before/after metrics: wings cap max loss, lower margin, and booked cash shifts the payoff", () => {
    const before = strategyMetrics(shortStraddle(), metricsInput);
    const adj = addWings(shortStraddle(), 4, ctx);
    if (!adj.ok) throw new Error(adj.reason);
    const after = strategyMetrics(adj.legs, metricsInput, adj.booked);
    expect(before.unlimitedLoss).toBe(true);
    expect(after.unlimitedLoss).toBe(false);
    expect(after.netCredit).toBeLessThan(before.netCredit);
    expect(after.margin).toBeLessThan(before.margin);
    const lossRow = METRIC_ROWS.find((r) => r.key === "maxLoss")!;
    expect(metricDelta(before, after, lossRow).tone).toBe("better");
    const creditRow = METRIC_ROWS.find((r) => r.key === "netCredit")!;
    expect(metricDelta(before, after, creditRow)).toMatchObject({ tone: "worse" });

    // Booking +₹1,000 raises max profit and max loss by exactly that much and widens the breakevens.
    const base = strategyMetrics(adj.legs, metricsInput);
    const plus = strategyMetrics(adj.legs, metricsInput, 1000);
    expect(plus.maxProfit - base.maxProfit).toBeCloseTo(1000, 4);
    expect(plus.maxLoss - base.maxLoss).toBeCloseTo(1000, 4);
    expect(plus.breakevens[0]).toBeLessThan(base.breakevens[0]);
    expect(plus.breakevens[1]).toBeGreaterThan(base.breakevens[1]);
    expect(plus.pop).toBeGreaterThan(base.pop);
    // Greeks and margin belong to the open legs only.
    expect(plus.delta).toBeCloseTo(base.delta, 9);
    expect(plus.margin).toBe(base.margin);
  });

  it("every spec kind dispatches, and specs round-trip through the share encoding", () => {
    const specs: AdjustmentSpec[] = [
      { kind: "roll", leg: 1, steps: -2 },
      { kind: "roll-out", leg: 0 },
      { kind: "add-wings", width: 4 },
      { kind: "shift", steps: 3 },
      { kind: "close", leg: 1 },
      { kind: "hedge", instrument: "future" },
    ];
    for (const s of specs) {
      expect(decodeAdjustment(encodeAdjustment(s))).toEqual(s);
      expect(applyAdjustment(shortStrangle(), s, ctx)).toHaveProperty("ok");
    }
    for (const bad of ["", "roll.1", "roll.1.0", "nope.1", "close.99", "hedge.swap", "shift.1.2", "roll.a.b", null, "x".repeat(50)]) {
      expect(decodeAdjustment(bad)).toBeNull();
    }
  });
});

// ───────────────────────────── Compare ─────────────────────────────

const m = (o: Partial<StrategyMetrics>): StrategyMetrics => ({
  empty: false, netCredit: 0, maxProfit: 0, maxLoss: 0, unlimitedProfit: false, unlimitedLoss: false, breakevens: [], pop: NaN,
  riskReward: null, delta: 0, gamma: 0, theta: 0, vega: 0, margin: 0, booked: 0, ...o,
});

describe("compare: best value per row", () => {
  it("higher is better: picks the max, ties are all marked", () => {
    expect(bestIndexes([0.4, 0.7, 0.55], "higher")).toEqual([1]);
    expect(bestIndexes([0.7, 0.4, 0.7], "higher")).toEqual([0, 2]);
  });
  it("lower is better: picks the min (margin)", () => {
    expect(bestIndexes([120000, 45000, 80000], "lower")).toEqual([1]);
  });
  it("no highlight when every value is equal, fewer than two values, or the row has no direction", () => {
    expect(bestIndexes([5, 5, 5], "higher")).toEqual([]);
    expect(bestIndexes([5, NaN], "higher")).toEqual([]);
    expect(bestIndexes([1, 2, 3], "none")).toEqual([]);
  });
  it("unlimited profit beats any finite profit; unlimited loss is never best", () => {
    const rows = compareMetrics([
      m({ maxProfit: 5000, maxLoss: -Infinity, unlimitedLoss: true, margin: 150000 }),
      m({ maxProfit: Infinity, unlimitedProfit: true, maxLoss: -8000, margin: 30000 }),
      m({ maxProfit: 7000, maxLoss: -3000, margin: 60000 }),
    ]);
    const row = (k: string) => rows.find((r) => r.key === k)!;
    expect(row("maxProfit").best).toEqual([1]);
    expect(row("maxLoss").best).toEqual([2]);
    expect(row("margin").best).toEqual([1]);
    expect(row("delta").best).toEqual([]);
    expect(row("breakevens").best).toEqual([]);
  });
  it("an empty strategy is skipped, not ranked", () => {
    const rows = compareMetrics([m({ empty: true, pop: 0.9 }), m({ pop: 0.6 }), m({ pop: 0.5 })]);
    expect(rows.find((r) => r.key === "pop")!.best).toEqual([1]);
  });

  it("pins: at most three, the same legs replace their pin, and legs decode back", () => {
    let pins = [] as ReturnType<typeof makePin>[];
    for (let i = 0; i < 4; i++) pins = addPin(pins, makePin({ name: `S${i}`, symbol: "NIFTY", origin: "template", legs: shortStraddle().map((l) => ({ ...l, lots: i + 1 })), at: i }));
    expect(pins).toHaveLength(MAX_PINS);
    expect(pins.map((p) => p.name)).toEqual(["S1", "S2", "S3"]);
    const again = addPin(pins, makePin({ name: "S2 again", symbol: "NIFTY", origin: "current", legs: shortStraddle().map((l) => ({ ...l, lots: 3 })), at: 2 }));
    expect(again.map((p) => p.name)).toEqual(["S1", "S3", "S2 again"]);
    expect(pinLegs(again[2], () => LOT).map((l) => l.lots)).toEqual([3, 3]);
    expect(removePin(again, again[0].id)).toHaveLength(2);
  });

  it("overlay series: one column per curve on a shared grid, with booked cash added", () => {
    const rows = overlaySeries({ curves: [{ legs: shortStraddle() }, { legs: shortStraddle(), booked: 500 }], spot: SPOT, now: NOW, r: R, q: 0, zoom: 0.05 });
    expect(rows.length).toBeGreaterThan(100);
    for (const row of rows.filter((_, i) => i % 20 === 0)) {
      expect(row.s1 - row.s0).toBe(500);
      expect(row.s0).toBe(Math.round(strategyPayoffAtExpiry(shortStraddle(), row.spot)));
    }
  });
});

// ───────────────────────────── Heatmap ─────────────────────────────

describe("P&L heatmap grid", () => {
  it("matches a hand Black-76 valuation at three sample cells", () => {
    const legs: Leg[] = [
      leg({ type: "CE", side: "SELL", strike: 25200, premium: 80, lots: 2 }),
      leg({ type: "PE", side: "BUY", strike: 24800, premium: 60, iv: 0.16 }),
    ];
    const spots = [24500, 25000, 25600];
    const dates = [NOW, toISTDate("2026-10-22", "15:30"), toISTDate(EXP1, "12:15")];
    const grid = pnlHeatGrid({ legs, spots, dates, now: NOW, spot: SPOT, r: R, q: 0 });
    const byHand = (S: number, at: Date) =>
      legs.reduce((sum, l) => {
        const T = timeToExpiryYears(l.expiry, at);
        const px = black76Price({ F: forwardFromSpot(S, T, R, 0), K: l.strike, T, r: R, sigma: l.iv as number, type: l.type as "CE" | "PE" });
        return sum + (l.side === "BUY" ? 1 : -1) * (px - l.premium) * l.lots * l.lotSize;
      }, 0);
    for (const [ri, ci] of [
      [0, 0],
      [1, 1],
      [2, 2],
    ]) {
      expect(grid.values[ri][ci]).toBeCloseTo(byHand(spots[ri], dates[ci]), 6);
    }
    expect(grid.maxAbs).toBeGreaterThanOrEqual(Math.abs(grid.values[2][2]));
  });

  it("colours go through the gain and loss tokens (so the CVD palette swaps them)", () => {
    expect(heatCellColor(500, 1000)).toMatch(/^hsl\(var\(--bullish\) \/ 0\.\d+\)$/);
    expect(heatCellColor(-500, 1000)).toMatch(/^hsl\(var\(--bearish\) \/ 0\.\d+\)$/);
    expect(heatCellColor(NaN, 1000)).toBe("transparent");
    // Bigger |P&L|, stronger tint.
    const alpha = (s: string) => Number(/\/ ([\d.]+)\)/.exec(s)![1]);
    expect(alpha(heatCellColor(-900, 1000))).toBeGreaterThan(alpha(heatCellColor(-100, 1000)));
  });
});

// ───────────────────────────── Undo / redo ─────────────────────────────

describe("undo/redo history", () => {
  it("undo and redo walk the stack; a new edit clears redo", () => {
    let h = createHistory<number>();
    expect(canUndo(h)).toBe(false);
    h = pushHistory(h, 1, { at: 0 });
    h = pushHistory(h, 2, { at: 10_000 });
    // present is 3
    const u1 = undoHistory(h, 3)!;
    expect(u1.state).toBe(2);
    const u2 = undoHistory(u1.history, u1.state)!;
    expect(u2.state).toBe(1);
    expect(undoHistory(u2.history, u2.state)).toBeNull();
    expect(canRedo(u2.history)).toBe(true);
    const r1 = redoHistory(u2.history, u2.state)!;
    expect(r1.state).toBe(2);
    const edited = pushHistory(r1.history, r1.state, { at: 20_000 });
    expect(canRedo(edited)).toBe(false);
    expect(edited.past).toEqual([1, 2]);
  });

  it("merges a burst of edits with the same key and skips no-op pushes", () => {
    let h = createHistory<{ lots: number }>();
    h = pushHistory(h, { lots: 1 }, { key: "lots:a", at: 1000 });
    h = pushHistory(h, { lots: 2 }, { key: "lots:a", at: 1300 });
    h = pushHistory(h, { lots: 3 }, { key: "lots:a", at: 1600 });
    expect(h.past).toEqual([{ lots: 1 }]);
    h = pushHistory(h, { lots: 4 }, { key: "lots:a", at: 5000 });
    expect(h.past).toHaveLength(2);
    h = pushHistory(h, { lots: 4 }, { at: 9000 });
    expect(h.past).toHaveLength(2);
  });

  it("caps the stack", () => {
    let h = createHistory<number>();
    for (let i = 0; i < 10; i++) h = pushHistory(h, i, { limit: 4, at: i * 10_000 });
    expect(h.past).toEqual([6, 7, 8, 9]);
  });

  it("maps ⌘/Ctrl+Z, ⌘/Ctrl+Shift+Z and Ctrl+Y", () => {
    const k = (key: string, o: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) =>
      historyKey({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...o });
    expect(k("z", { metaKey: true })).toBe("undo");
    expect(k("z", { ctrlKey: true })).toBe("undo");
    expect(k("Z", { metaKey: true, shiftKey: true })).toBe("redo");
    expect(k("y", { ctrlKey: true })).toBe("redo");
    expect(k("z")).toBeNull();
    expect(k("z", { ctrlKey: true, altKey: true })).toBeNull();
  });
});

// ───────────────────────────── Replay ─────────────────────────────

describe("replay gate", () => {
  const empty: ReplayReader = { snapshots: async () => [], eod: async () => null };
  const TODAY = "2026-12-17";

  it("says plainly when there is no stored data for the date, and returns no prices", async () => {
    const res = await loadReplay({ symbol: "NIFTY", date: "2026-12-10", today: TODAY, reader: empty });
    expect(res.status).toBe("no-data");
    expect(res.status !== "ok" && res.message).toMatch(/No stored prices for NIFTY on 10 Dec 2026/);
    expect(res).not.toHaveProperty("data");
  });

  it("rejects today, future dates and malformed dates; a weekend has no prices", async () => {
    expect((await loadReplay({ symbol: "NIFTY", date: TODAY, today: TODAY, reader: empty })).status).toBe("invalid");
    expect((await loadReplay({ symbol: "NIFTY", date: "2027-01-05", today: TODAY, reader: empty })).status).toBe("invalid");
    expect((await loadReplay({ symbol: "NIFTY", date: "12/10/2026", today: TODAY, reader: empty })).status).toBe("invalid");
    const sat = await loadReplay({ symbol: "NIFTY", date: "2026-12-12", today: TODAY, reader: empty });
    expect(sat.status).toBe("no-data");
    expect(sat.status !== "ok" && sat.message).toMatch(/not a trading day/);
  });

  it("uses the last recorded snapshot at or before the close and labels it", async () => {
    const date = "2026-12-10";
    const mk = (ts: number, spot: number): ChainSnapshot => ({
      id: String(ts), symbol: "NIFTY", expiry: "", ts, spot,
      rows: [{ strike: 25000, side: "CE", ltp: 120, oi: 1, vol: 1, iv: 13, bid: 119, ask: 121 }],
    });
    const early = toISTDate(date, "11:00").getTime();
    const late = toISTDate(date, "15:20").getTime();
    const seen: Array<[string, number, number]> = [];
    const reader: ReplayReader = {
      snapshots: async (_s, e, from, to) => {
        seen.push([e, from, to]);
        return e === "2026-12-15" ? [mk(early, 25900), mk(late, 26010)] : [];
      },
      eod: async () => {
        throw new Error("bhavcopy must not be read when snapshots exist");
      },
    };
    const res = await loadReplay({ symbol: "NIFTY", date, today: TODAY, reader });
    if (res.status !== "ok") throw new Error(res.message);
    expect(res.data.source).toBe("snapshots");
    expect(res.data.spot).toBe(26010);
    expect(res.data.at.getTime()).toBe(late);
    expect(res.data.expiries).toEqual(["2026-12-15"]);
    expect(res.data.chains.get("2026-12-15")![0].ce.ltp).toBe(120);
    expect(replayLabel(res.data)).toBe("As of 10 Dec 2026, 15:20 IST");
    expect(seen.every(([, , to]) => to === toISTDate(date, "15:30").getTime())).toBe(true);
  });
});
