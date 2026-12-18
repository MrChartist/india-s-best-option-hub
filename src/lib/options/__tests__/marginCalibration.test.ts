import { describe, expect, it } from "vitest";
import { estimateMargin, type Leg } from "@/lib/options";

/**
 * Dhan's margin calculator (NSE SPAN + exposure) on 18 Dec 2026, 10:55 IST, one short lot each.
 * Market-derived numbers only; no account data. The estimate is labelled "approx." in the UI, but
 * it should land near the exchange figure, not a third below it.
 */
const NOW = new Date("2026-12-18T05:25:00Z"); // 10:55 IST
const CASES: Array<{ name: string; spot: number; leg: Leg; dhan: number }> = [
  {
    name: "NIFTY 25,750 CE 22 Dec",
    spot: 25737.8,
    leg: { symbol: "NIFTY", type: "CE", side: "SELL", strike: 25750, expiry: "2026-12-22", lots: 1, lotSize: 65, premium: 132.82, iv: 0.12 },
    dhan: 180391.67,
  },
  {
    name: "BANKNIFTY 63,600 PE 29 Dec",
    spot: 63613.85,
    leg: { symbol: "BANKNIFTY", type: "PE", side: "SELL", strike: 63600, expiry: "2026-12-29", lots: 1, lotSize: 30, premium: 690, iv: 0.154 },
    dhan: 206037.9,
  },
  {
    name: "RELIANCE 1,260 CE 29 Dec",
    spot: 1258,
    leg: { symbol: "RELIANCE", type: "CE", side: "SELL", strike: 1260, expiry: "2026-12-29", lots: 1, lotSize: 500, premium: 16.4, iv: 0.189 },
    dhan: 100027,
  },
];

describe("margin estimate against Dhan's calculator (live calibration)", () => {
  for (const c of CASES) {
    it(`${c.name}: within 10% of Dhan`, () => {
      const m = estimateMargin([c.leg], { spot: c.spot, now: NOW, sigma: c.leg.iv });
      const gap = (m.fundsRequired - c.dhan) / c.dhan;
      expect(Math.abs(gap)).toBeLessThan(0.1);
    });
  }

  it("a short straddle keeps a hedge benefit and lands near Dhan's basket figure", () => {
    const legs: Leg[] = [
      { symbol: "NIFTY", type: "CE", side: "SELL", strike: 25750, expiry: "2026-12-22", lots: 1, lotSize: 65, premium: 132.82, iv: 0.12 },
      { symbol: "NIFTY", type: "PE", side: "SELL", strike: 25750, expiry: "2026-12-22", lots: 1, lotSize: 65, premium: 132.32, iv: 0.12 },
    ];
    const m = estimateMargin(legs, { spot: 25737.8, now: NOW, sigma: 0.12 });
    expect(m.hedgeBenefit).toBeGreaterThan(0);
    expect(Math.abs((m.fundsRequired - 223477) / 223477)).toBeLessThan(0.12);
  });
});
