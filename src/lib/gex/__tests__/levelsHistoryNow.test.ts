import { afterEach, describe, expect, it, vi } from "vitest";
import { levelsForSnapshot } from "@/lib/gex/levelsHistory";
import { buildGexView } from "@/lib/gexData";
import type { ChainSnapshot } from "@/lib/snapshotStore";
import type { OptionData } from "@/lib/mockData";

function snap(ts: number): ChainSnapshot {
  const spot = 25000;
  const rows: ChainSnapshot["rows"] = [];
  for (let k = 24000; k <= 26000; k += 50) {
    const ce = Math.max(spot - k, 0) + 60 * Math.exp(-Math.abs(k - spot) / 300);
    const pe = Math.max(k - spot, 0) + 60 * Math.exp(-Math.abs(k - spot) / 300);
    rows.push({ strike: k, side: "CE", ltp: +ce.toFixed(2), oi: 100000 + (k > spot ? 50000 : 0), vol: 1000, iv: 0, bid: 0, ask: 0 });
    rows.push({ strike: k, side: "PE", ltp: +pe.toFixed(2), oi: 100000 + (k < spot ? 50000 : 0), vol: 1000, iv: 0, bid: 0, ask: 0 });
  }
  return { id: "x", symbol: "NIFTY", expiry: "2026-12-22", ts, spot, rows };
}

afterEach(() => vi.useRealTimers());

describe("levelsForSnapshot prices a snapshot at its own time", () => {
  it("gives the same levels whatever the wall clock is", () => {
    const s = snap(Date.parse("2026-12-22T09:30:00+05:30")); // expiry-day morning
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-22T09:31:00+05:30") });
    const a = levelsForSnapshot(s, 75);
    vi.setSystemTime(Date.parse("2026-12-22T15:45:00+05:30")); // after expiry, reviewing the session
    const b = levelsForSnapshot(s, 75);
    vi.setSystemTime(Date.parse("2027-01-15T12:00:00+05:30"));
    const c = levelsForSnapshot(s, 75);
    expect(a).not.toBeNull();
    expect(a!.totalGex).not.toBe(0);
    expect(b).toEqual(a);
    expect(c).toEqual(a);
  });
});

describe("GexOptions.now", () => {
  const chain: OptionData[] = [24800, 24900, 25000, 25100, 25200].map((k) => ({
    strikePrice: k,
    ce: { ltp: Math.max(25000 - k, 0) + 40, oi: 3000, oiChange: 0, volume: 0, iv: 14, delta: 0, gamma: 0, theta: 0, vega: 0, bidPrice: 0, askPrice: 0 },
    pe: { ltp: Math.max(k - 25000, 0) + 40, oi: 1000, oiChange: 0, volume: 0, iv: 14, delta: 0, gamma: 0, theta: 0, vega: 0, bidPrice: 0, askPrice: 0 },
  })) as unknown as OptionData[];
  const view = (now?: Date) => buildGexView([{ expiry: "2026-12-22", chain, lotSize: 75 }], 25000, { now }).totals.netGex;

  it("changes the valuation time used for time to expiry", () => {
    const early = view(new Date("2026-12-15T10:00:00+05:30"));
    const late = view(new Date("2026-12-22T14:00:00+05:30"));
    expect(early).not.toBeCloseTo(late, 3);
    expect(view(new Date("2026-12-15T10:00:00+05:30"))).toBe(early);
  });
});
