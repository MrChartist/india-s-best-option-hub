import { describe, expect, it, vi } from "vitest";

vi.stubGlobal("fetch", async () => {
  throw new Error("no network in tests");
});

const { stockUnderlyingsFrom, nseBackoffMs, UpstreamError } = await import("../proxy-server.mjs");

// Rows shaped like getInstrumentIndex() entries, taken from Dhan's scrip master (Dec 2026).
const INDEX = {
  "NSE_EQ:2885": { securityId: "2885", exchangeSegment: "NSE_EQ", instrumentType: "EQUITY", tradingSymbol: "RELIANCE", lotSize: 1 },
  "BSE_EQ:500325": { securityId: "500325", exchangeSegment: "BSE_EQ", instrumentType: "EQUITY", tradingSymbol: "RELIANCE", lotSize: 1 },
  "NSE_EQ:1333": { securityId: "1333", exchangeSegment: "NSE_EQ", instrumentType: "EQUITY", tradingSymbol: "HDFCBANK", lotSize: 1 },
  "NSE_EQ:11536": { securityId: "11536", exchangeSegment: "NSE_EQ", instrumentType: "EQUITY", tradingSymbol: "TCS", lotSize: 1 },
  "NSE_EQ:99999": { securityId: "99999", exchangeSegment: "NSE_EQ", instrumentType: "EQUITY", tradingSymbol: "NOTFNO", lotSize: 1 },
  "NSE_FNO:132599": { securityId: "132599", exchangeSegment: "NSE_FNO", instrumentType: "OPTSTK", tradingSymbol: "RELIANCE-Dec2026-1010-CE", lotSize: 500 },
  "NSE_FNO:55001": { securityId: "55001", exchangeSegment: "NSE_FNO", instrumentType: "OPTSTK", tradingSymbol: "HDFCBANK-Dec2026-880-PE", lotSize: 550 },
  "NSE_FNO:60001": { securityId: "60001", exchangeSegment: "NSE_FNO", instrumentType: "FUTSTK", tradingSymbol: "TCS-Dec2026-FUT", lotSize: 175 },
};

describe("Dhan stock option-chain underlyings", () => {
  it("maps F&O stocks with options to their NSE_EQ security id", () => {
    const map = stockUnderlyingsFrom(INDEX);
    expect(map.get("RELIANCE")).toBe(2885);
    expect(map.get("HDFCBANK")).toBe(1333);
  });

  it("skips stocks without option contracts and non-NSE listings", () => {
    const map = stockUnderlyingsFrom(INDEX);
    expect(map.has("TCS")).toBe(false); // futures only in this fixture
    expect(map.has("NOTFNO")).toBe(false);
    expect([...map.values()]).not.toContain(500325);
  });

  it("tolerates an empty or missing index", () => {
    expect(stockUnderlyingsFrom(null).size).toBe(0);
    expect(stockUnderlyingsFrom({}).size).toBe(0);
  });
});

describe("NSE back-off", () => {
  it("backs off on a block, a timeout or a refused connection, not on other errors", () => {
    expect(nseBackoffMs(new UpstreamError("nse", 403, "blocked"))).toBe(60000);
    expect(nseBackoffMs(new UpstreamError("nse", 0, "nse timed out after 8000 ms"))).toBe(60000);
    expect(nseBackoffMs(new UpstreamError("nse", 404, "no file"))).toBe(0);
    expect(nseBackoffMs(new UpstreamError("nse", 429, "slow down"))).toBe(0);
    expect(nseBackoffMs(null)).toBe(0);
  });

  it("doubles the wait for repeated blocks, up to 10 minutes", () => {
    const blocked = new UpstreamError("nse", 0, "timed out");
    expect([0, 1, 2, 3, 4, 9].map((n) => nseBackoffMs(blocked, n))).toEqual([60000, 120000, 240000, 480000, 600000, 600000]);
  });
});
