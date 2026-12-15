import { describe, expect, it, vi } from "vitest";

vi.mock("./instrumentCache.mjs", () => ({
  ONE_DAY_MS: 86_400_000,
  getCachedOrFetch: async () => ({
    "NSE_FNO:52819": {
      securityId: "52819",
      exchangeSegment: "NSE_FNO",
      lotSize: 65,
      tickSize: 5,
      tradingSymbol: "NIFTY-Dec2026-26000-PE",
      customSymbol: "NIFTY 15 DEC 26000 PUT",
      expiry: "2026-12-15 14:30:00",
      strike: 26000,
      optionType: "PE",
      instrumentType: "OPTIDX",
      underlying: "",
    },
    "NSE_FNO:58739": {
      securityId: "58739",
      exchangeSegment: "NSE_FNO",
      lotSize: 65,
      tickSize: 5,
      tradingSymbol: "NIFTY-Dec2026-26000-PE",
      customSymbol: "NIFTY 22 DEC 26000 PUT",
      expiry: "2026-12-22 14:30:00",
      strike: 26000,
      optionType: "PE",
      instrumentType: "OPTIDX",
      underlying: "",
    },
  }),
}));

import { resolveDhanSecurityId, resolveLotSize } from "./instrumentLookup.mjs";

describe("instrumentLookup resolveDhanSecurityId", () => {
  it("resolves Upstox composite key NSE_FO|52819 and exact contract fields to Dhan securityId 52819", async () => {
    // Direct composite key from Upstox feed
    expect(
      await resolveDhanSecurityId({
        exchangeSegment: "NSE_FNO",
        securityId: "NSE_FO|52819",
        strike: 26000,
        optionType: "PE",
      }),
    ).toBe("52819");

    // Exact (symbol, expiry, strike, optionType) resolution picks the matching expiry even if token differs
    expect(
      await resolveDhanSecurityId({
        exchangeSegment: "NSE_FNO",
        securityId: "NSE_FO|999999",
        symbol: "NIFTY",
        expiry: "2026-12-22",
        strike: 26000,
        optionType: "PE",
      }),
    ).toBe("58739");

    // Resolved securityId passes resolveLotSize cleanly
    expect(await resolveLotSize("NSE_FNO", "52819")).toBe(65);
  });

  it("refuses composite mismatch when strike or optionType does not match", async () => {
    expect(
      await resolveDhanSecurityId({
        exchangeSegment: "NSE_FNO",
        securityId: "NSE_FO|52819",
        strike: 25900,
        optionType: "CE",
      }),
    ).toBe("NSE_FO|52819");
  });
});
