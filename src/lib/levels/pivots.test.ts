import { describe, expect, it } from "vitest";
import { camarillaPivots, floorPivots, isValidSession, previousSessionFromCandles } from "./pivots";

const ist = (date: string, hhmm: string) => Math.floor(new Date(`${date}T${hhmm}:00+05:30`).getTime() / 1000);

describe("floorPivots", () => {
  it("computes the classic floor pivots", () => {
    const p = floorPivots({ high: 110, low: 90, close: 100 })!;
    expect(p.P).toBeCloseTo(100);
    expect(p.R1).toBeCloseTo(110);
    expect(p.S1).toBeCloseTo(90);
    expect(p.R2).toBeCloseTo(120);
    expect(p.S2).toBeCloseTo(80);
    expect(p.R3).toBeCloseTo(130);
    expect(p.S3).toBeCloseTo(70);
  });

  it("matches a worked NIFTY example and keeps the ladder ordered", () => {
    const p = floorPivots({ high: 24620, low: 24410, close: 24580 })!;
    expect(p.P).toBeCloseTo(24536.667, 2);
    expect(p.R1).toBeCloseTo(24663.333, 2);
    expect(p.S1).toBeCloseTo(24453.333, 2);
    expect(p.R2).toBeCloseTo(24746.667, 2);
    expect(p.S2).toBeCloseTo(24326.667, 2);
    expect(p.R3).toBeCloseTo(24873.333, 2);
    expect(p.S3).toBeCloseTo(24243.333, 2);
    expect([p.S3, p.S2, p.S1, p.P, p.R1, p.R2, p.R3]).toEqual([p.S3, p.S2, p.S1, p.P, p.R1, p.R2, p.R3].slice().sort((a, b) => a - b));
  });

  it("collapses to the close for a flat session", () => {
    const p = floorPivots({ high: 50, low: 50, close: 50 })!;
    for (const v of Object.values(p)) expect(v).toBeCloseTo(50);
  });

  it("returns null for invalid sessions", () => {
    expect(floorPivots(null)).toBeNull();
    expect(floorPivots({ high: 90, low: 110, close: 100 })).toBeNull();
    expect(floorPivots({ high: 110, low: 90, close: 120 })).toBeNull();
    expect(floorPivots({ high: NaN, low: 90, close: 100 })).toBeNull();
    expect(floorPivots({ high: 110, low: 0, close: 100 })).toBeNull();
    expect(floorPivots({ high: 110, low: 90 })).toBeNull();
    expect(isValidSession({ high: 110, low: 90, close: 110.00001 })).toBe(true);
  });
});

describe("camarillaPivots", () => {
  it("computes H3/H4/L3/L4", () => {
    const c = camarillaPivots({ high: 110, low: 90, close: 100 })!;
    expect(c.H3).toBeCloseTo(105.5);
    expect(c.H4).toBeCloseTo(111);
    expect(c.L3).toBeCloseTo(94.5);
    expect(c.L4).toBeCloseTo(89);
    expect(camarillaPivots({ high: 1, low: 2, close: 1.5 })).toBeNull();
  });
});

describe("previousSessionFromCandles", () => {
  const daily = [
    { time: ist("2026-10-13", "09:15"), high: 105, low: 95, close: 100 },
    { time: ist("2026-10-14", "09:15"), high: 112, low: 99, close: 110 },
    { time: ist("2026-10-15", "09:15"), high: 115, low: 108, close: 109 },
  ];

  it("skips today's candle while the session is running", () => {
    const now = new Date("2026-10-15T11:00:00+05:30");
    expect(previousSessionFromCandles(daily, now)).toEqual({ date: "2026-10-14", high: 112, low: 99, close: 110 });
  });

  it("uses today's candle after the close", () => {
    const now = new Date("2026-10-15T16:05:00+05:30");
    expect(previousSessionFromCandles(daily, now)).toEqual({ date: "2026-10-15", high: 115, low: 108, close: 109 });
  });

  it("merges intraday candles per IST day, in time order", () => {
    const intraday = [
      { time: ist("2026-10-14", "15:15"), high: 104, low: 101, close: 103 },
      { time: ist("2026-10-14", "09:15"), high: 102, low: 97, close: 101 },
      { time: ist("2026-10-14", "12:00"), high: 106, low: 100, close: 104 },
      { time: ist("2026-10-15", "09:15"), high: 120, low: 90, close: 95 },
    ];
    const now = new Date("2026-10-15T10:00:00+05:30");
    expect(previousSessionFromCandles(intraday, now)).toEqual({ date: "2026-10-14", high: 106, low: 97, close: 103 });
  });

  it("returns null when there is no completed session", () => {
    const now = new Date("2026-10-15T10:00:00+05:30");
    expect(previousSessionFromCandles([], now)).toBeNull();
    expect(previousSessionFromCandles(null, now)).toBeNull();
    expect(previousSessionFromCandles([daily[2]], now)).toBeNull();
    expect(previousSessionFromCandles([{ time: NaN, high: 1, low: 1, close: 1 }], now)).toBeNull();
  });
});
