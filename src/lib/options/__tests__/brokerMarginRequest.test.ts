import { describe, expect, it } from "vitest";
import { MARGIN_GAP_HINT, brokerMarginKey, brokerMarginRequest, comparableEstimate, estimateMargin, marginGapPct, type Leg } from "@/lib/options";

const leg = (over: Partial<Leg> = {}): Leg => ({ symbol: "nifty", type: "CE", side: "SELL", strike: 25000, expiry: "2026-12-24", lots: 1, lotSize: 75, premium: 101.237, ...over });

describe("brokerMarginRequest", () => {
  it("names each enabled leg by its terms, in whole lots, prices to the paisa", () => {
    const req = brokerMarginRequest([leg(), leg({ side: "BUY", strike: 25200, enabled: false }), leg({ type: "FUT", strike: 0, side: "BUY", lots: 2 })]);
    expect(req).toEqual({
      productType: "MARGIN",
      legs: [
        { symbol: "NIFTY", expiry: "2026-12-24", strike: 25000, optionType: "CE", transactionType: "SELL", lots: 1, price: 101.24 },
        { symbol: "NIFTY", expiry: "2026-12-24", strike: 0, optionType: "FUT", transactionType: "BUY", lots: 2, price: 101.24 },
      ],
    });
  });

  it("gives up rather than guessing: no legs, fractional lots, a bad expiry", () => {
    expect(brokerMarginRequest([])).toBeNull();
    expect(brokerMarginRequest([leg({ lots: 1.5 })])).toBeNull();
    expect(brokerMarginRequest([leg({ expiry: "24 Dec" })])).toBeNull();
    expect(brokerMarginKey(null)).toBe("");
  });
});

describe("margin gap", () => {
  it("compares like for like and flags gaps over 10%", () => {
    const m = estimateMargin([leg(), leg({ side: "BUY", strike: 25200, premium: 50 })], { spot: 25000, now: new Date("2026-12-17T05:00:00Z") });
    expect(comparableEstimate(m, { basis: "per-leg" })).toBe(m.nakedTotal);
    expect(comparableEstimate(m, { basis: "basket" })).toBe(m.fundsRequired);
    expect(marginGapPct(110, 100)).toBeCloseTo(0.1);
    expect(marginGapPct(150, 100)! > MARGIN_GAP_HINT).toBe(true);
    expect(marginGapPct(100, null)).toBeNull();
    expect(marginGapPct(100, 0)).toBeNull();
  });
});
