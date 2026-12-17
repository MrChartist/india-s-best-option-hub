import { describe, expect, it } from "vitest";
import { TRADING_DAYS_PER_YEAR } from "@/lib/options";
import { runSweep } from "../client";
import { DEFAULT_SETTINGS, SHARE_PARAM, decodeShareState, encodeShareState, shareUrl } from "../config";
import { DEFAULT_INTRADAY } from "../intraday";
import { computeStats, monthlyReturns, tradesToCsv, withDrawdown } from "../stats";
import { SWEEP_MAX_VALUES, cellConfig, formatAxisValue, parseAxisValues, runSweepSync } from "../sweep";
import type { Trade } from "../types";
import { FEB_EXPIRIES, baseConfig, fixtureDataset, flat } from "./fixtures";

function trade(id: number, net: number, exitDate = "2026-02-03", patch: Partial<Trade> = {}): Trade {
  return {
    id,
    entryDate: exitDate,
    exitDate,
    expiry: exitDate,
    entryDte: 1,
    entrySpot: 25_000,
    exitSpot: 25_000,
    vix: 14,
    weekday: 2,
    legs: [],
    netPremium: 0,
    basis: 1,
    basisKind: "premium",
    margin: 0,
    gross: net + 40,
    charges: 40,
    net,
    daysHeld: 0,
    reason: "time",
    mae: 0,
    mfe: 0,
    modelFills: 0,
    ...patch,
  };
}

describe("metrics against hand calculations", () => {
  // Five trades: +3000, −1000, +2000, −4000, +1500 on ₹1,00,000.
  const nets = [3000, -1000, 2000, -4000, 1500];
  const trades = nets.map((n, i) => trade(i + 1, n, `2026-02-0${i + 2}`));
  let cum = 0;
  const equity = withDrawdown(trades.map((t) => ({ date: t.exitDate, equity: 100_000 + (cum += t.net), pnl: cum, inTrade: true })));
  const s = computeStats(trades, equity, 100_000);

  it("win rate, averages and expectancy", () => {
    expect(s.trades).toBe(5);
    expect(s.winRate).toBeCloseTo(60, 10); // 3 of 5
    expect(s.avgWin).toBeCloseTo((3000 + 2000 + 1500) / 3, 10); // 2166.67
    expect(s.avgLoss).toBeCloseTo((-1000 - 4000) / 2, 10); // −2500
    expect(s.expectancy).toBeCloseTo(1500 / 5, 10); // 300
    // Expectancy = p·avgWin + (1 − p)·avgLoss
    expect(s.expectancy).toBeCloseTo(0.6 * s.avgWin + 0.4 * s.avgLoss, 8);
    expect(s.profitFactor).toBeCloseTo(6500 / 5000, 10);
    expect(s.payoffRatio).toBeCloseTo(2166.6667 / 2500, 4);
    expect(s.charges).toBe(200);
  });

  it("max drawdown from the equity peak", () => {
    // Equity: 103000, 102000, 104000 (peak), 100000, 101500 → max drawdown 4000 = 3.846% of the peak.
    expect(s.maxDrawdown).toBe(4000);
    expect(s.maxDrawdownPct).toBeCloseTo((4000 / 104_000) * 100, 8);
    expect(s.recoveryFactor).toBeCloseTo(1500 / 4000, 10);
  });

  it("Sharpe-like ratio is mean ÷ sd of daily equity returns × √252", () => {
    const pts = Array.from({ length: 30 }, (_, i) => ({ date: `2026-03-${String(i + 1).padStart(2, "0")}`, equity: 100_000 * (1 + (i % 2 ? 0.002 : 0.001)) ** i, pnl: 0, inTrade: true }));
    const eq = withDrawdown(pts);
    const rets = eq.slice(1).map((p, i) => p.equity / eq[i].equity - 1);
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1));
    expect(computeStats([], eq, 100_000).sharpe).toBeCloseTo((mean / sd) * Math.sqrt(TRADING_DAYS_PER_YEAR), 8);
  });

  it("monthly returns group by exit month, fill empty months and use % of capital", () => {
    const ts = [trade(1, 2000, "2026-01-15"), trade(2, -500, "2026-01-28"), trade(3, 1000, "2026-03-03")];
    const m = monthlyReturns(ts, 100_000);
    expect(m.map((c) => c.month)).toEqual(["2026-01", "2026-02", "2026-03"]);
    expect(m[0]).toMatchObject({ net: 1500, trades: 2, year: 2026, m: 1 });
    expect(m[0].pct).toBeCloseTo(1.5, 10);
    expect(m[1]).toMatchObject({ net: 0, trades: 0 });
    expect(m[2].pct).toBeCloseTo(1, 10);
    expect(monthlyReturns([], 100_000)).toEqual([]);
  });

  it("monthly returns cross a year end", () => {
    const m = monthlyReturns([trade(1, 1, "2025-11-03"), trade(2, 1, "2026-02-03")], 1);
    expect(m.map((c) => c.month)).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
  });

  it("CSV labels snapshot trades and adds intraday columns", () => {
    const csv = tradesToCsv([trade(1, 10, "2026-02-09", { entryTime: "09:20", exitTime: "15:15", reentry: 0 })], "NIFTY", "snapshots");
    const [head, row] = csv.split("\n");
    expect(head).toContain("Entry time");
    expect(row).toContain("09:20");
    expect(row).toContain("On-device chain snapshots");
  });
});

describe("parameter sweep", () => {
  const ds = fixtureDataset(flat(), FEB_EXPIRIES);

  it("parses axis values: clamps, de-duplicates, sorts and keeps Off last", () => {
    expect(parseAxisValues("7, 3, 3, off, 200", "dte")).toEqual([3, 7, 90]);
    expect(parseAxisValues("off, 50%, 25", "profitPct")).toEqual([25, 50, null]);
    expect(parseAxisValues("1,2,3,4,5,6,7,8,9,10", "dte")).toHaveLength(SWEEP_MAX_VALUES);
    expect(formatAxisValue(null, "stopPct")).toBe("Off");
    expect(formatAxisValue(0.2, "delta")).toBe("0.20");
  });

  it("sets both parameters and the strike mode a parameter needs", () => {
    const c = cellConfig(baseConfig({ strikeMode: "template" }), { param: "delta", values: [] }, 0.25, { param: "profitPct", values: [] }, null);
    expect(c.delta).toBe(0.25);
    expect(c.profitPct).toBeNull();
    expect(c.strikeMode).toBe("delta");
  });

  it("runs one backtest per cell in row-major order and matches single runs", () => {
    const out = runSweepSync({ base: baseConfig({ profitPct: 50 }), data: { kind: "dataset", dataset: ds }, x: { param: "dte", values: [1, 3, 7] }, y: { param: "profitPct", values: [25, null] } });
    expect(out.cells).toHaveLength(6);
    expect(out.cells.map((c) => [c.xi, c.yi])).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
      [0, 1],
      [1, 1],
      [2, 1],
    ]);
    expect(out.source).toBe("sample");
    for (const c of out.cells) if (c.trades) expect(c.expectancy).toBeCloseTo(c.netPnl / c.trades, 6);
    if (out.best) {
      const best = out.cells.find((c) => c.xi === out.best!.xi && c.yi === out.best!.yi)!;
      for (const c of out.cells) if (c.trades >= 3) expect(best.expectancy).toBeGreaterThanOrEqual(c.expectancy);
    }
  });

  it("rejects the same parameter on both axes", () => {
    expect(() => runSweepSync({ base: baseConfig(), data: { kind: "dataset", dataset: ds }, x: { param: "dte", values: [1] }, y: { param: "dte", values: [2] } })).toThrow(/different/);
  });

  it("runs through the client (main thread in tests) and cancels", async () => {
    const input = { base: baseConfig(), data: { kind: "dataset" as const, dataset: ds }, x: { param: "dte" as const, values: [1, 3] }, y: { param: "stopPct" as const, values: [100, null] } };
    const { output, mode } = await runSweep(input);
    expect(mode).toBe("main-thread");
    expect(output.cells).toHaveLength(4);
    const ac = new AbortController();
    ac.abort();
    await expect(runSweep(input, { signal: ac.signal })).rejects.toThrow(/cancelled/);
  });
});

describe("share links", () => {
  it("round-trips daily settings and validates them", () => {
    const daily = { ...DEFAULT_SETTINGS, symbol: "BANKNIFTY", dte: 12, profitPct: 40 };
    const back = decodeShareState(encodeShareState({ mode: "daily", daily }));
    expect(back?.mode).toBe("daily");
    expect(back?.daily).toEqual(daily);
  });
  it("round-trips intraday settings", () => {
    const intraday = { ...DEFAULT_INTRADAY, entryTime: "09:30", strategy: "iron-fly" as const, maxReentries: 2 };
    expect(decodeShareState(encodeShareState({ mode: "intraday", intraday }))?.intraday).toEqual(intraday);
  });
  it("ignores junk and builds a link on the current page", () => {
    expect(decodeShareState("%%%")).toBeNull();
    expect(decodeShareState(null)).toBeNull();
    const url = shareUrl({ mode: "daily", daily: DEFAULT_SETTINGS }, "https://example.test/backtest?x=1#h");
    expect(new URL(url).searchParams.get(SHARE_PARAM)).toBeTruthy();
    expect(url).not.toContain("x=1");
  });
});
