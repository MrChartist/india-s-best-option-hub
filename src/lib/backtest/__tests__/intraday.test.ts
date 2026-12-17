import { describe, expect, it } from "vitest";
import { calcCharges, getBrokerPreset, getLotSize, toISTDate } from "@/lib/options";
import { DEFAULT_INTRADAY, istHhmm, istMinuteOf, normaliseIntraday, parseHhmm, planLegs, runIntraday, type IntradayConfig, type IntradaySnapshot } from "../intraday";
import { tradesToCsv } from "../stats";
import type { Trade, TradeLeg } from "../types";
import { indexIds, nearestExpiryByDay, parseSnapshotId } from "../intradayData";

const OPEN = 9 * 60 + 15;
const CLOSE = 15 * 60 + 30;
const r20 = (x: number) => Math.max(0.05, Math.round(x * 20) / 20);

/** Time value per ATM leg: decays with the square root of the minutes left. */
const tv = (min: number) => 60 * Math.sqrt(Math.max(1, CLOSE - min) / (CLOSE - OPEN));

/** One synthetic snapshot: strikes 24500–25500 every 50, prices = intrinsic + decaying time value. */
function snap(date: string, min: number, spot: number, expiry: string, drop: number[] = []): IntradaySnapshot {
  const ts = toISTDate(date, `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`).getTime();
  const rows: IntradaySnapshot["rows"] = [];
  for (let K = 24_500; K <= 25_500; K += 50) {
    if (drop.includes(K)) continue;
    const t = tv(min) * Math.exp(-Math.abs(spot - K) / 200);
    rows.push({ strike: K, side: "CE", ltp: r20(Math.max(spot - K, 0) + t) });
    rows.push({ strike: K, side: "PE", ltp: r20(Math.max(K - spot, 0) + t) });
  }
  return { symbol: "NIFTY", expiry, ts, spot, rows };
}

/** A full day of one-minute snapshots, with optional spot path and missing minutes. */
function day(date: string, expiry: string, o: { spot?: (min: number) => number; skip?: (min: number) => boolean; from?: number; to?: number } = {}): IntradaySnapshot[] {
  const out: IntradaySnapshot[] = [];
  for (let m = o.from ?? OPEN; m <= (o.to ?? CLOSE); m++) {
    if (o.skip?.(m)) continue;
    out.push(snap(date, m, o.spot ? o.spot(m) : 25_000, expiry));
  }
  return out;
}

const cfg = (patch: Partial<IntradayConfig> = {}): Partial<IntradayConfig> => ({ ...DEFAULT_INTRADAY, slippagePct: 0, stopPct: 25, targetPct: null, maxReentries: 1, ...patch });

const QUIET = "2026-02-09";
const SHOCK = "2026-02-10";
const GAPPY = "2026-02-11";

describe("time helpers", () => {
  it("parses HH:MM and reads IST minutes", () => {
    expect(parseHhmm("09:20")).toBe(560);
    expect(parseHhmm("9:5")).toBeNaN();
    expect(parseHhmm("25:00")).toBeNaN();
    const ts = toISTDate("2026-02-09", "09:20").getTime();
    expect(istMinuteOf(ts)).toBe(560);
    expect(istHhmm(ts)).toBe("09:20");
  });
});

describe("intraday engine", () => {
  it("enters at 09:20, exits at 15:15 on a quiet day and books the decay", () => {
    const out = runIntraday(cfg(), day(QUIET, "2026-02-10"));
    expect(out.source).toBe("snapshots");
    expect(out.trades).toHaveLength(1);
    const t = out.trades[0];
    expect(t.entryTime).toBe("09:20");
    expect(t.exitTime).toBe("15:15");
    expect(t.reason).toBe("time");
    expect(t.legs.map((l) => `${l.side} ${l.strike} ${l.type}`)).toEqual(["SELL 25000 CE", "SELL 25000 PE"]);
    // Hand check: entry and exit are the recorded LTPs (no slippage), P&L = (entry − exit) × qty.
    const qty = getLotSize("NIFTY", QUIET)!;
    const e = r20(tv(560));
    const x = r20(tv(915));
    expect(t.legs[0].entry).toBe(e);
    expect(t.legs[0].exit).toBe(x);
    expect(t.gross).toBeCloseTo(2 * (e - x) * qty, 2);
    expect(t.netPremium).toBeCloseTo(2 * e * qty, 2);
    expect(t.net).toBeCloseTo(t.gross - t.charges, 2);
    expect(t.gross).toBeGreaterThan(0);
    expect(out.coverage.testedDays).toEqual([QUIET]);
    expect(out.coverage.skipped).toEqual([]);
    expect(out.coverage.medianStepMin).toBe(1);
  });

  it("charges match calcCharges for the broker on both fills", () => {
    const out = runIntraday(cfg({ brokerId: "zerodha" }), day(QUIET, "2026-02-10"));
    const t = out.trades[0];
    const qty = t.legs[0].lots * t.legs[0].lotSize;
    const broker = getBrokerPreset("zerodha");
    const open = calcCharges(t.legs.map((l) => ({ type: l.type, side: l.side, price: l.entry, qty, exchange: "NSE" as const })), { broker, onDate: QUIET }).total;
    const close = calcCharges(t.legs.map((l) => ({ type: l.type, side: l.side === "SELL" ? ("BUY" as const) : ("SELL" as const), price: l.exit, qty, exchange: "NSE" as const })), { broker, onDate: QUIET }).total;
    expect(t.charges).toBeCloseTo(open + close, 2);
  });

  it("applies slippage against the trader on entry and exit", () => {
    const base = runIntraday(cfg(), day(QUIET, "2026-02-10")).trades[0];
    const slip = runIntraday(cfg({ slippagePct: 1 }), day(QUIET, "2026-02-10")).trades[0];
    expect(slip.legs[0].entry).toBeLessThan(base.legs[0].entry); // sold lower
    expect(slip.legs[0].exit).toBeGreaterThan(base.legs[0].exit); // bought back higher
    expect(slip.gross).toBeLessThan(base.gross);
  });

  it("stops out on a spike and re-enters once at fresh ATM strikes", () => {
    const spike = (m: number) => (m >= 660 ? 25_300 : 25_000);
    const out = runIntraday(cfg({ maxReentries: 1 }), day(SHOCK, "2026-02-10", { spot: spike }));
    expect(out.trades).toHaveLength(2);
    const [a, b] = out.trades;
    expect(a.reason).toBe("stop");
    expect(a.exitTime).toBe("11:00");
    expect(a.net).toBeLessThan(0);
    expect(b.reentry).toBe(1);
    expect(b.entryTime).toBe("11:01");
    expect(b.legs[0].strike).toBe(25_300);
    expect(b.reason).toBe("time");
    // Without re-entries the day ends at the stop.
    const none = runIntraday(cfg({ maxReentries: 0 }), day(SHOCK, "2026-02-10", { spot: spike }));
    expect(none.trades).toHaveLength(1);
  });

  it("takes the target when profit reaches the % of premium", () => {
    const out = runIntraday(cfg({ stopPct: null, targetPct: 30 }), day(QUIET, "2026-02-10"));
    expect(out.trades[0].reason).toBe("target");
    expect(out.trades[0].gross).toBeGreaterThanOrEqual(0.3 * out.trades[0].basis - 1e-6);
    expect(out.trades[0].exitTime! < "15:15").toBe(true);
  });

  it("skips a day with a recording gap and lists it, without filling prices in", () => {
    const snaps = [...day(QUIET, "2026-02-10"), ...day(GAPPY, "2026-02-17", { skip: (m) => m > 720 && m < 745 })];
    const out = runIntraday(cfg(), snaps);
    expect(out.coverage.recordedDays).toEqual([QUIET, GAPPY]);
    expect(out.coverage.testedDays).toEqual([QUIET]);
    expect(out.coverage.skipped).toHaveLength(1);
    expect(out.coverage.skipped[0]).toMatchObject({ date: GAPPY, kind: "gap", expiry: "2026-02-17" });
    expect(out.coverage.skipped[0].reason).toContain("12:00");
    expect(out.coverage.skipped[0].reason).toContain("12:25");
    expect(out.trades.every((t) => t.entryDate === QUIET)).toBe(true);
  });

  it("skips days that start after the entry window or stop before the exit", () => {
    const late = day(QUIET, "2026-02-10", { from: 600 });
    const early = day(GAPPY, "2026-02-17", { to: 840 });
    const out = runIntraday(cfg(), [...late, ...early]);
    expect(out.trades).toHaveLength(0);
    expect(out.coverage.skipped.map((s) => s.kind)).toEqual(["no-entry", "no-exit"]);
  });

  it("skips a day when a traded leg has no quote at a later snapshot", () => {
    const snaps = day(QUIET, "2026-02-10");
    snaps[100] = snap(QUIET, OPEN + 100, 25_000, "2026-02-10", [25_000]);
    const out = runIntraday(cfg(), snaps);
    expect(out.trades).toHaveLength(0);
    expect(out.coverage.skipped[0].kind).toBe("no-quote");
    expect(out.coverage.skipped[0].reason).toContain("25000");
  });

  it("filters by days to expiry", () => {
    const out = runIntraday(cfg({ maxDte: 0 }), [...day(QUIET, "2026-02-10"), ...day(SHOCK, "2026-02-10")]);
    expect(out.coverage.testedDays).toEqual([SHOCK]);
    expect(out.coverage.skipped[0]).toMatchObject({ date: QUIET, kind: "dte" });
  });

  it("returns an empty, honest result with no snapshots", () => {
    const out = runIntraday(cfg(), []);
    expect(out.trades).toEqual([]);
    expect(out.equity).toEqual([]);
    expect(out.coverage.recordedDays).toEqual([]);
    expect(out.stats.trades).toBe(0);
    expect(Number.isNaN(out.stats.winRate)).toBe(true);
  });
});

describe("strike selection", () => {
  it("builds an iron fly with wings N strikes away", () => {
    const p = planLegs({ strategy: "iron-fly", sigma: 1, wingSteps: 4 }, snap(QUIET, 560, 25_010, "2026-02-10"));
    expect("legs" in p && p.legs.map((l) => `${l.side} ${l.strike} ${l.type}`)).toEqual(["SELL 25000 CE", "SELL 25000 PE", "BUY 25200 CE", "BUY 24800 PE"]);
  });
  it("places a 1σ strangle further out than a 0.5σ one, either side of the forward", () => {
    const s = snap(QUIET, 560, 25_000, "2026-02-17");
    const one = planLegs({ strategy: "short-strangle", sigma: 1, wingSteps: 4 }, s);
    const half = planLegs({ strategy: "short-strangle", sigma: 0.5, wingSteps: 4 }, s);
    if (!("legs" in one) || !("legs" in half)) throw new Error("no legs");
    expect(one.legs[0].strike).toBeGreaterThan(25_000);
    expect(one.legs[1].strike).toBeLessThan(25_000);
    expect(one.legs[0].strike).toBeGreaterThanOrEqual(half.legs[0].strike);
    expect(one.legs[1].strike).toBeLessThanOrEqual(half.legs[1].strike);
  });
});

describe("snapshot index", () => {
  it("parses ids and picks the nearest unexpired expiry per day", () => {
    const t1 = toISTDate("2026-02-09", "10:00").getTime();
    const t2 = toISTDate("2026-02-10", "10:00").getTime();
    expect(parseSnapshotId(`NIFTY|2026-02-10|${t1}`)).toEqual({ symbol: "NIFTY", expiry: "2026-02-10", ts: t1 });
    expect(parseSnapshotId("bad")).toBeNull();
    const idx = indexIds([`NIFTY|2026-02-17|${t1}`, `NIFTY|2026-02-10|${t1}`, `NIFTY|2026-02-17|${t2}`, `BANKNIFTY|2026-02-24|${t1}`], "nifty");
    expect(idx.symbols).toEqual(["BANKNIFTY", "NIFTY"]);
    expect(nearestExpiryByDay(idx.days)).toEqual([
      { date: "2026-02-09", expiry: "2026-02-10" },
      { date: "2026-02-10", expiry: "2026-02-17" },
    ]);
  });
});

describe("per-leg stops", () => {
  const leg = (patch: Partial<IntradayConfig> = {}) => cfg({ stopMode: "leg", maxReentries: 0, ...patch });
  /** Spot jumps to 25,300 at 11:00 (the call spikes, the put collapses). */
  const spike = (m: number) => (m >= 660 ? 25_300 : 25_000);
  const legOf = (t: Trade, type: string, side = "SELL"): TradeLeg => t.legs.find((l) => l.type === type && l.side === side)!;

  it("normalises the stop mode and keeps whole-position as the default", () => {
    expect(normaliseIntraday({}).stopMode).toBe("position");
    expect(normaliseIntraday({ stopMode: "bogus" as never }).stopMode).toBe("position");
    expect(normaliseIntraday({ stopMode: "leg", trailToCost: true })).toMatchObject({ stopMode: "leg", trailToCost: true });
  });

  it("stops the call alone and lets the put run to the exit time", () => {
    const out = runIntraday(leg(), day(SHOCK, "2026-02-10", { spot: spike }));
    expect(out.trades).toHaveLength(1);
    const t = out.trades[0];
    const ce = legOf(t, "CE");
    const pe = legOf(t, "PE");
    expect(ce).toMatchObject({ exitReason: "stop", exitTime: "11:00" });
    expect(ce.exit).toBe(r20(300 + tv(660) * Math.exp(-300 / 200))); // recorded LTP at the stop snapshot
    expect(pe).toMatchObject({ exitReason: "time", exitTime: "15:15" });
    expect(t.exitTime).toBe("15:15");
    expect(t.reason).toBe("time");
    // Each leg's P&L is booked at its own exit price.
    const qty = ce.lots * ce.lotSize;
    expect(t.gross).toBeCloseTo((ce.entry - ce.exit + pe.entry - pe.exit) * qty, 2);
    // The whole-position mode closes both legs at 11:00 instead.
    const whole = runIntraday(cfg({ maxReentries: 0 }), day(SHOCK, "2026-02-10", { spot: spike }));
    expect(whole.trades[0].exitTime).toBe("11:00");
    expect(whole.trades[0].legs.every((l) => l.exitTime === undefined)).toBe(true);
  });

  it("moves the other leg's stop to cost after the first stop", () => {
    // Back to 24,970 at 12:00: the put trades a little above its entry but below the 25% stop.
    const path = (m: number) => (m >= 720 ? 24_970 : spike(m));
    const plain = runIntraday(leg(), day(SHOCK, "2026-02-10", { spot: path }));
    expect(legOf(plain.trades[0], "PE")).toMatchObject({ exitReason: "time", exitTime: "15:15" });
    const trail = runIntraday(leg({ trailToCost: true }), day(SHOCK, "2026-02-10", { spot: path }));
    const pe = legOf(trail.trades[0], "PE");
    expect(pe).toMatchObject({ exitReason: "stop", exitTime: "12:00" });
    expect(pe.exit).toBeGreaterThanOrEqual(pe.entry);
    expect(pe.exit).toBeLessThan(pe.entry * 1.25);
    expect(trail.trades[0].reason).toBe("stop");
  });

  it("stops both legs when the market whipsaws", () => {
    const whip = (m: number) => (m >= 780 ? 24_600 : spike(m));
    const out = runIntraday(leg(), day(SHOCK, "2026-02-10", { spot: whip }));
    const t = out.trades[0];
    expect(legOf(t, "CE")).toMatchObject({ exitReason: "stop", exitTime: "11:00" });
    expect(legOf(t, "PE")).toMatchObject({ exitReason: "stop", exitTime: "13:00" });
    expect(t.reason).toBe("stop");
    expect(t.exitTime).toBe("13:00");
  });

  it("re-enters only the stopped leg, at a fresh strike, up to the limit per leg", () => {
    const steps = (m: number) => (m >= 780 ? 25_500 : spike(m));
    const out = runIntraday(leg({ maxReentries: 1 }), day(SHOCK, "2026-02-10", { spot: steps }));
    expect(out.trades).toHaveLength(2);
    const [a, b] = out.trades;
    expect(legOf(a, "CE")).toMatchObject({ exitReason: "stop", exitTime: "11:00" });
    expect(legOf(a, "PE")).toMatchObject({ exitReason: "time", exitTime: "15:15" });
    expect(b.reentry).toBe(1);
    expect(b.entryTime).toBe("11:01");
    expect(b.legs).toHaveLength(1);
    expect(b.legs[0]).toMatchObject({ type: "CE", side: "SELL", strike: 25_300, exitReason: "stop", exitTime: "13:00" });
    // The limit is per leg: the re-entered call stopping again does not open a third trade.
    expect(out.trades.filter((t) => t.reentry === 2)).toHaveLength(0);
  });

  it("closes an iron fly's wing with its sold leg", () => {
    const out = runIntraday(leg({ strategy: "iron-fly" }), day(SHOCK, "2026-02-10", { spot: spike }));
    const t = out.trades[0];
    expect(legOf(t, "CE", "BUY")).toMatchObject({ exitReason: "stop", exitTime: "11:00" });
    expect(legOf(t, "PE", "BUY")).toMatchObject({ exitReason: "time", exitTime: "15:15" });
  });

  it("still skips a gap day", () => {
    const snaps = [...day(QUIET, "2026-02-10"), ...day(GAPPY, "2026-02-17", { skip: (m) => m > 720 && m < 745 })];
    const out = runIntraday(leg(), snaps);
    expect(out.coverage.testedDays).toEqual([QUIET]);
    expect(out.coverage.skipped[0]).toMatchObject({ date: GAPPY, kind: "gap" });
  });

  it("writes each leg's exit to the CSV", () => {
    const out = runIntraday(leg(), day(SHOCK, "2026-02-10", { spot: spike }));
    const [head, row] = tradesToCsv(out.trades, "NIFTY", "snapshots").split("\n");
    expect(head).toContain("Leg exits");
    expect(row).toContain("S 25000 CE stop 11:00");
    expect(row).toContain("S 25000 PE time 15:15");
    expect(head.split(",").length).toBe(row.split(",").length);
  });
});
