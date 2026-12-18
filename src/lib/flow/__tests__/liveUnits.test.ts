import { describe, expect, it } from "vitest";
import { buildChainModel } from "@/components/option-chain/chainModel";
import { inferQtyUnit } from "@/lib/options";
import { derivePrints } from "@/lib/flow/derivePrints";
import { unusual } from "@/lib/flow/unusual";
import { liveChain, liveSnapshot } from "@/test/liveFixtures";

describe("Dhan quantity units (recorded live chains)", () => {
  it("detects that Dhan sends OI and volume in units", () => {
    for (const key of ["NIFTY", "SENSEX", "RELIANCE"] as const) {
      const f = liveChain(key);
      expect(inferQtyUnit(f.chain.flatMap((r) => [r.ce.oi, r.pe.oi]), f.lotSize)).toBe("qty");
      expect(inferQtyUnit(f.chain.flatMap((r) => [r.ce.volume, r.pe.volume]), f.lotSize)).toBe("qty");
    }
  });

  it("chain premium traded is units × LTP, not units × lot × LTP", () => {
    const f = liveChain("NIFTY");
    const m = buildChainModel(f.chain, { spot: f.spot, expiry: f.expiry, lotSize: f.lotSize, symbol: "NIFTY", now: new Date(f.asOf) });
    const expected = f.chain.reduce((s, r) => s + r.ce.volume * r.ce.ltp, 0);
    expect(m.totals.cePremium).toBeCloseTo(expected, 0);
    // Sanity: an ATM strike trades crores, not lakh-crores, by mid-morning.
    const atm = m.rows.find((r) => r.strike === m.atmStrike)!;
    expect(atm.ce.premiumTraded).toBeLessThan(5e10);
  });

  it("an NSE-style chain in contracts still multiplies by the lot size", () => {
    const f = liveChain("NIFTY");
    const contracts = f.chain.map((r) => ({
      ...r,
      ce: { ...r.ce, oi: r.ce.oi / 65 + 1, volume: r.ce.volume / 65 },
      pe: { ...r.pe, oi: r.pe.oi / 65 + 1, volume: r.pe.volume / 65 },
    }));
    const m = buildChainModel(contracts, { spot: f.spot, expiry: f.expiry, lotSize: 65, symbol: "NIFTY", now: new Date(f.asOf) });
    const expected = f.chain.reduce((s, r) => s + r.ce.volume * r.ce.ltp, 0);
    expect(m.totals.cePremium).toBeCloseTo(expected, 0);
  });

  it("flow prints count contracts and price premium once", () => {
    const a = liveSnapshot("NIFTY");
    const b = liveSnapshot("NIFTY_LATER");
    const prints = derivePrints(a, b, 65);
    expect(prints.length).toBeGreaterThan(5);
    for (const p of prints) {
      expect(Number.isInteger(p.dVol)).toBe(true); // whole contracts
      expect(p.premium).toBeCloseTo(p.dVol * p.ltp * 65, 6);
      const before = a.rows.find((r) => r.strike === p.strike && r.side === p.type)!;
      const after = b.rows.find((r) => r.strike === p.strike && r.side === p.type)!;
      expect(p.dVol).toBe((after.vol - before.vol) / 65);
      expect(p.dOI).toBe((after.oi - before.oi) / 65);
    }
  });

  it("unusual activity reports contracts and premium in rupees", () => {
    const f = liveChain("SENSEX");
    const list = unusual({ symbol: "SENSEX", expiry: f.expiry, spot: f.spot, lotSize: f.lotSize, chain: f.chain, ts: f.asOf });
    for (const c of list) {
      const row = f.chain.find((r) => r.strikePrice === c.strike)!;
      const leg = c.type === "CE" ? row.ce : row.pe;
      expect(c.volume).toBe(leg.volume / 20);
      expect(c.premium).toBeCloseTo(leg.volume * leg.ltp, 4);
    }
  });
});
