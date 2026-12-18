import { describe, expect, it } from "vitest";
import { atmIV, chainForward, getMarketParams, solveChainGreeks, timeToExpiryYears } from "@/lib/options";
import { liveChain } from "@/test/liveFixtures";

describe("solveChainGreeks on a recorded Dhan chain", () => {
  const f = liveChain("NIFTY");
  const now = new Date(f.asOf);
  const solved = solveChainGreeks(f.chain, { spot: f.spot, expiry: f.expiry, now });
  const atm = solved.reduce((b, r) => (Math.abs(r.strikePrice - f.spot) < Math.abs(b.strikePrice - f.spot) ? r : b));
  const rawAtm = f.chain.find((r) => r.strikePrice === atm.strikePrice)!;

  it("Dhan's own ATM call and put IVs disagree by more than a vol point (the defect)", () => {
    expect(Math.abs(rawAtm.ce.iv - rawAtm.pe.iv)).toBeGreaterThan(1);
  });

  it("solved call and put IVs at one strike agree on the parity forward", () => {
    expect(Math.abs(atm.ce.iv - atm.pe.iv)).toBeLessThan(0.3);
    // Independent first-principles value: 12.28% (Black-76, forward from put-call parity).
    expect((atm.ce.iv + atm.pe.iv) / 2).toBeGreaterThan(12.0);
    expect((atm.ce.iv + atm.pe.iv) / 2).toBeLessThan(12.6);
  });

  it("keeps the feed IV for reference and marks the legs as solved locally", () => {
    expect(atm.ce.feedIv).toBe(rawAtm.ce.iv);
    expect(atm.ce.ivLocal).toBe(true);
    expect(atm.ce.delta).toBeGreaterThan(0.45);
    expect(atm.ce.delta).toBeLessThan(0.55);
    expect(atm.pe.delta).toBeLessThan(0);
  });

  it("never passes a feed's nonsense deep-ITM IV through", () => {
    for (const r of solved) {
      for (const leg of [r.ce, r.pe]) {
        if (leg.iv > 0) {
          expect(leg.iv).toBeGreaterThan(5);
          expect(leg.iv).toBeLessThan(40);
        } else {
          expect(leg.delta).toBe(0);
        }
      }
    }
  });

  it("ATM IV interpolated at the forward matches the solved legs", () => {
    const T = timeToExpiryYears(f.expiry, now);
    const F = chainForward(solved, f.spot, T, getMarketParams().r);
    expect(Math.abs(F - 25652.8)).toBeLessThan(3);
    expect(atmIV(solved, F)).toBeCloseTo((atm.ce.iv + atm.pe.iv) / 2, 0);
  });
});
