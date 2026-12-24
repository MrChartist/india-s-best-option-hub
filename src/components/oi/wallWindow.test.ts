import { describe, expect, it } from "vitest";
import { generateSampleChain } from "@/lib/options";
import { oiWalls, slotPosition } from "./wallWindow";

describe("oiWalls", () => {
  const { chain } = generateSampleChain({ symbol: "NIFTY", spot: 25_010, expiry: "2027-01-05", seed: 3, strikes: 61 });

  it("finds the strikes with the most call and put OI and keeps them in the window when near", () => {
    const w = oiWalls(chain, 25_010, 25_000);
    const max = (side: "ce" | "pe") => Math.max(...chain.map((r) => r[side].oi));
    expect(chain.find((r) => r.strikePrice === w.call)?.ce.oi).toBe(max("ce"));
    expect(chain.find((r) => r.strikePrice === w.put)?.pe.oi).toBe(max("pe"));
    const ks = w.rows.map((r) => r.strikePrice);
    expect(ks).toContain(25_000);
    expect(ks.length).toBeGreaterThanOrEqual(15);
    expect(ks.length).toBeLessThanOrEqual(33);
    expect([...ks].sort((a, b) => a - b)).toEqual(ks);
  });

  it("has no walls without open interest or strikes", () => {
    expect(oiWalls([], 25_000, NaN).rows).toEqual([]);
    const flat = chain.map((r) => ({ ...r, ce: { ...r.ce, oi: 0 }, pe: { ...r.pe, oi: 0 } }));
    expect(oiWalls(flat, 25_010, NaN).call).toBeNaN();
  });
});

describe("slotPosition", () => {
  it("puts a strike at its slot's centre and interpolates between strikes", () => {
    expect(slotPosition([100, 200, 300, 400], 100)).toBeCloseTo(12.5);
    expect(slotPosition([100, 200, 300, 400], 250)).toBeCloseTo(50);
  });
  it("is NaN off the row", () => {
    expect(slotPosition([100, 200], 250)).toBeNaN();
    expect(slotPosition([100, 200], NaN)).toBeNaN();
  });
});
