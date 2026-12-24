import { describe, expect, it } from "vitest";
import { chainKeyLevels, dayChange, type ChainKeyLevelsInput } from "./keyLevelsData";

const base: ChainKeyLevelsInput = {
  hasData: true,
  isSample: false,
  symbol: "NIFTY",
  expiry: "2026-10-20",
  spot: 24512.3,
  forward: 24530,
  atmIvPct: 13.5,
  maxPain: 24500,
  maxOiStrike: { ce: 25000, pe: 24000 },
  gamma: { callWall: 25000, putWall: 24000, absGamma: 24500, flip: 24380.5 },
  quote: { high: 24620, low: 24410, ltp: 24580, prevClose: 24400 },
};
// Thursday 15 Oct 2026, 11:00 IST (session open) and 17:00 IST (closed).
const OPEN = new Date("2026-10-15T11:00:00+05:30");
const CLOSED = new Date("2026-10-15T17:00:00+05:30");

describe("chainKeyLevels", () => {
  it("passes the chain's option levels and the ±1σ move", () => {
    const k = chainKeyLevels({ ...base, now: OPEN })!;
    expect(k.levels).toMatchObject({ spot: 24512.3, callWall: 25000, putWall: 24000, maxPain: 24500, gammaFlip: 24380.5, absGamma: 24500 });
    expect(k.levels.expectedMove!.upper).toBeGreaterThan(24530);
    expect(k.levels.expectedMove!.lower).toBeLessThan(24530);
    expect(k.expiry).toBe("2026-10-20");
  });

  it("uses the index quote for pivots only once the session is over", () => {
    expect(chainKeyLevels({ ...base, now: OPEN })!.fallbackSession).toBeNull();
    const k = chainKeyLevels({ ...base, now: CLOSED })!;
    expect(k.fallbackSession).toMatchObject({ high: 24620, low: 24410, close: 24580 });
    expect(k.fallbackSession!.source).toMatch(/index quote/);
  });

  it("never uses an invalid quote", () => {
    expect(chainKeyLevels({ ...base, quote: { high: 24400, low: 24410, ltp: 24405, prevClose: 0 }, now: CLOSED })!.fallbackSession).toBeNull();
    expect(chainKeyLevels({ ...base, quote: null, now: CLOSED })!.fallbackSession).toBeNull();
  });

  it("labels the sample session in sample mode", () => {
    const k = chainKeyLevels({ ...base, isSample: true, quote: null, now: OPEN })!;
    expect(k.fallbackSession!.source).toMatch(/Sample/);
    expect(k.fallbackSession!.close).toBe(24512.3);
  });

  it("omits what the chain cannot give", () => {
    const k = chainKeyLevels({ ...base, gamma: null, atmIvPct: 0, now: OPEN })!;
    expect(k.levels.gammaFlip).toBeNull();
    expect(k.levels.absGamma).toBeNull();
    expect(k.levels.expectedMove).toBeNull();
    expect(chainKeyLevels({ ...base, hasData: false })).toBeUndefined();
  });
});

describe("dayChange", () => {
  it("measures the chain's spot from the previous close", () => {
    expect(dayChange(24522, { ltp: 24520, prevClose: 24400 })).toEqual({ abs: 122, pct: 0.5 });
  });
  it("says nothing without a matching quote", () => {
    expect(dayChange(24522, null)).toBeNull();
    expect(dayChange(24522, { ltp: 24520, prevClose: 0 })).toBeNull();
    expect(dayChange(24522, { ltp: 22000, prevClose: 21900 })).toBeNull();
  });
});
