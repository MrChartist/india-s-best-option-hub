import { describe, expect, it } from "vitest";
import type { BrokerMarginQuote } from "@/lib/options";
import { BROKER_MARGIN_TOP_N, candidateMarginRequest, rerankWithBrokerMargin, type RankedCandidate } from "@/lib/optimizer";

function cand(i: number, over: Partial<RankedCandidate> = {}): RankedCandidate {
  return {
    id: `c${i}`,
    kind: "bull_call_spread",
    category: "vertical",
    legs: [
      { type: "CE", side: "BUY", strike: 25000, expiry: "2026-12-24", ratio: 1, premium: 120.456, iv: 0.14, oi: 1000, spreadPct: 0.01, noQuote: false },
      { type: "CE", side: "SELL", strike: 25200, expiry: "2026-12-24", ratio: 1, premium: 60, iv: 0.13, oi: 1000, spreadPct: 0.01, noQuote: false },
    ],
    label: "Bull call spread",
    lots: 2,
    lotSize: 75,
    profitAtTarget: 5000,
    charges: 100,
    netProfit: 4900,
    capital: 10000,
    fundsRequired: 10000,
    marginTotal: 10000,
    elm: 0,
    roi: 0.49,
    deltaPerSet: 0.3,
    profitZones: [],
    spotInProfitZone: false,
    pop: 0.4,
    maxProfit: 6000,
    maxLoss: -4000,
    unlimitedProfit: false,
    unlimitedLoss: false,
    maxIsEstimate: false,
    netPremium: -9000,
    breakevens: [],
    definedRisk: true,
    hedgeBenefit: 0,
    quoteWarning: false,
    roiNorm: 0,
    utility: 0,
    rank: i + 1,
    matchesView: false,
    ...over,
  };
}

const quote = (total: number, basis: BrokerMarginQuote["basis"] = "basket"): BrokerMarginQuote => ({
  source: "dhan",
  basis,
  label: basis === "basket" ? "basket, with hedge benefit" : "per leg, no hedge benefit",
  span: null,
  exposure: null,
  total,
  available: null,
  hedgeBenefit: basis === "basket",
  hedgeBenefitAmount: null,
  perLeg: [],
  perLegTotal: null,
  asOf: 0,
});

describe("candidateMarginRequest", () => {
  it("asks for every leg at the sized lot count, by its contract terms", () => {
    const req = candidateMarginRequest(cand(0), "NIFTY");
    expect(req?.legs).toEqual([
      { symbol: "NIFTY", expiry: "2026-12-24", strike: 25000, optionType: "CE", transactionType: "BUY", lots: 2, price: 120.46 },
      { symbol: "NIFTY", expiry: "2026-12-24", strike: 25200, optionType: "CE", transactionType: "SELL", lots: 2, price: 60 },
    ]);
  });
});

describe("rerankWithBrokerMargin", () => {
  // Ten results ranked by the estimate: equal POP, ROI falling with rank.
  const top = Array.from({ length: BROKER_MARGIN_TOP_N }, (_, i) => cand(i, { roi: 0.5 - i * 0.02, netProfit: 5000 - i * 200, fundsRequired: 10000, utility: 1 - i * 0.01 }));
  const all = [...top, ...Array.from({ length: 30 }, (_, i) => cand(100 + i, { roi: 0.1 + i * 0.01 }))];

  it("returns the estimate ranking untouched when Dhan priced nothing", () => {
    expect(rerankWithBrokerMargin(top, all, {}, { w: 1 })).toBe(top);
  });

  it("replaces funds and return with Dhan's total and re-ranks the top 10", () => {
    // Dhan says #1 needs 5x the estimate and #10 needs a quarter of it.
    const out = rerankWithBrokerMargin(top, all, { c0: quote(50000), c9: quote(2500, "per-leg") }, { w: 1, budget: 20000 });
    expect(out).toHaveLength(10);
    expect(out.map((c) => c.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(out[0].id).toBe("c9");
    expect(out[0]).toMatchObject({ fundsRequired: 2500, capital: 2500, estimateRank: 10, brokerMargin: { total: 2500, basis: "per-leg", estimateFunds: 10000, overBudget: false } });
    expect(out[0].roi).toBeCloseTo(3200 / 2500);
    const old1 = out.find((c) => c.id === "c0")!;
    expect(old1.brokerMargin).toMatchObject({ total: 50000, overBudget: true });
    expect(old1.rank).toBeGreaterThan(1);
    // Unpriced results keep the estimate and carry no broker figure.
    const unpriced = out.find((c) => c.id === "c3")!;
    expect(unpriced.brokerMargin).toBeUndefined();
    expect(unpriced.fundsRequired).toBe(10000);
    expect(unpriced.estimateRank).toBe(4);
  });

  it("ignores missing or zero Dhan totals", () => {
    const out = rerankWithBrokerMargin(top, all, { c0: { ...quote(0) }, c1: { ...quote(1), total: null } }, { w: 1 });
    expect(out).toBe(top);
  });
});
