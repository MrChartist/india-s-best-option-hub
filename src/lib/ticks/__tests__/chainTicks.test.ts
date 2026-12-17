import { describe, expect, it } from "vitest";
import { generateSampleChain } from "@/lib/options";
import type { OptionData } from "@/lib/mockData";
import type { TickData } from "@/lib/websocketClient";
import {
  CHAIN_TICK_CAP,
  accumulatePatch,
  feedUnitScale,
  mergeTicksIntoChain,
  selectChainInstruments,
  tickToPatch,
  type TickPatch,
  type TickedLeg,
} from "../chainTicks";

const NOW = new Date("2026-10-15T05:00:00Z");
const EXPIRY = "2026-10-20";
const SPOT = 24512.3;

/** A sample chain whose legs carry Dhan-style numeric security ids (CE 40000+i, PE 50000+i). */
function chainWithIds(strikes = 41): OptionData[] {
  const { chain } = generateSampleChain({ symbol: "NIFTY", spot: SPOT, expiry: EXPIRY, now: NOW, seed: 7, strikes });
  return chain.map((r, i) => ({ ...r, ce: { ...r.ce, securityId: String(40000 + i), prevClose: r.ce.ltp - 5, change: 5 }, pe: { ...r.pe, securityId: String(50000 + i) } }));
}

const ctx = { symbol: "NIFTY", spot: SPOT, expiry: EXPIRY, now: NOW, asOf: 1_000 };
const patch = (id: number, p: Omit<TickPatch, "key" | "at">, at = 2_000): [string, TickPatch] => [`NSE_FNO:${id}`, { key: `NSE_FNO:${id}`, at, ...p }];

describe("tickToPatch", () => {
  const base = { key: "NSE_FNO:1", securityId: 1, symbol: "ID_1", exchangeSegment: "NSE_FNO" } as const;

  it("takes LTP, volume, OI and best bid / ask from a full packet", () => {
    const t: TickData = {
      ...base,
      type: "full",
      ltp: 101.5,
      volume: 1200,
      oi: 9000,
      depth: [{ bid: 101.4, ask: 101.6, bidQty: 75, askQty: 150, bidOrders: 1, askOrders: 2 }],
    };
    expect(tickToPatch(t, 5)).toEqual({ key: "NSE_FNO:1", at: 5, ltp: 101.5, volume: 1200, oi: 9000, bid: 101.4, bidQty: 75, ask: 101.6, askQty: 150 });
  });

  it("reads OI-only and quote packets without inventing other fields", () => {
    expect(tickToPatch({ ...base, type: "oi", oi: 42 }, 1)).toEqual({ key: "NSE_FNO:1", at: 1, oi: 42 });
    expect(tickToPatch({ ...base, type: "quote", ltp: 9, volume: 3 }, 1)).toEqual({ key: "NSE_FNO:1", at: 1, ltp: 9, volume: 3 });
    expect(tickToPatch({ ...base, type: "ticker", ltp: 0 }, 1)).toBeNull();
  });

  it("accumulates: newer fields win, older fields stay", () => {
    const a: TickPatch = { key: "k", at: 1, ltp: 10, oi: 5 };
    const b: TickPatch = { key: "k", at: 2, ltp: 11 };
    expect(accumulatePatch(a, b)).toEqual({ key: "k", at: 2, ltp: 11, oi: 5 });
  });
});

describe("selectChainInstruments", () => {
  it("subscribes both legs within ATM ±15, nearest first", () => {
    const chain = chainWithIds(61);
    const atm = chain[30].strikePrice;
    const { refs, legByKey } = selectChainInstruments(chain, { symbol: "NIFTY", atmStrike: atm });
    expect(refs).toHaveLength(31 * 2);
    expect(refs[0]).toEqual({ exchangeSegment: "NSE_FNO", securityId: "40030" });
    expect(legByKey.get("NSE_FNO:50030")).toEqual({ strike: atm, type: "PE" });
    const strikes = [...legByKey.values()].map((v) => v.strike);
    expect(Math.min(...strikes)).toBe(chain[15].strikePrice);
    expect(Math.max(...strikes)).toBe(chain[45].strikePrice);
  });

  it("caps a wide window at 200 instruments, keeping the strikes nearest ATM", () => {
    const chain = chainWithIds(181);
    const atm = chain[90].strikePrice;
    const { refs, legByKey } = selectChainInstruments(chain, { symbol: "NIFTY", atmStrike: atm, window: Infinity });
    expect(refs).toHaveLength(CHAIN_TICK_CAP);
    const strikes = [...legByKey.values()].map((v) => v.strike);
    expect(Math.min(...strikes)).toBe(chain[40].strikePrice);
    expect(Math.max(...strikes)).toBe(chain[139].strikePrice);
  });

  it("uses BSE_FNO for SENSEX and skips legs without a numeric feed id", () => {
    const chain = chainWithIds(5).map((r, i) => (i === 0 ? { ...r, ce: { ...r.ce, securityId: "OPTIDXSENSEX" } } : r));
    const { refs } = selectChainInstruments(chain, { symbol: "SENSEX", atmStrike: chain[2].strikePrice });
    expect(refs.every((r) => r.exchangeSegment === "BSE_FNO")).toBe(true);
    expect(refs).toHaveLength(9);
    expect(selectChainInstruments(generateSampleChain({ symbol: "NIFTY", spot: SPOT, expiry: EXPIRY, now: NOW }).chain, { symbol: "NIFTY", atmStrike: SPOT }).refs).toEqual([]);
  });
});

describe("mergeTicksIntoChain", () => {
  it("updates only the fields a tick carries, on only the touched leg and row", () => {
    const chain = chainWithIds();
    const before = chain[20];
    const { chain: out, legsChanged } = mergeTicksIntoChain(chain, new Map([patch(50020, { volume: before.pe.volume + 10, oi: before.pe.oi + 100 })]), ctx);
    expect(legsChanged).toBe(1);
    // Untouched rows keep their identity; the touched row keeps its untouched leg.
    out.forEach((r, i) => i !== 20 && expect(r).toBe(chain[i]));
    expect(out[20]).not.toBe(before);
    expect(out[20].ce).toBe(before.ce);
    const pe = out[20].pe;
    expect(pe.volume).toBe(before.pe.volume + 10);
    expect(pe.oi).toBe(before.pe.oi + 100);
    expect(pe.oiChange).toBe(before.pe.oiChange + 100); // REST baseline kept
    // Nothing else moved: LTP, quotes, IV and Greeks are the REST values.
    for (const f of ["ltp", "bidPrice", "askPrice", "iv", "delta", "gamma", "theta", "vega"] as const) expect(pe[f]).toBe(before.pe[f]);
  });

  it("returns the same array when no patch applies, or when the REST chain is newer", () => {
    const chain = chainWithIds();
    expect(mergeTicksIntoChain(chain, new Map(), ctx).chain).toBe(chain);
    expect(mergeTicksIntoChain(chain, new Map([patch(99999, { ltp: 5 })]), ctx).chain).toBe(chain);
    expect(mergeTicksIntoChain(chain, new Map([patch(40020, { ltp: chain[20].ce.ltp + 1 }, 500)]), ctx).chain).toBe(chain);
  });

  it("re-solves IV only for legs whose LTP moved, and keeps the Greeks", () => {
    const chain = chainWithIds();
    const ce = chain[20].ce;
    const patches = new Map([
      patch(40020, { ltp: ce.ltp + 3 }), // LTP moved
      patch(50021, { bid: chain[21].pe.bidPrice + 0.05 }), // quote only
      patch(40022, { ltp: chain[22].ce.ltp + 0.001 }), // float noise, not a tick
    ]);
    const { chain: out, ltpMoved } = mergeTicksIntoChain(chain, patches, ctx);
    expect(ltpMoved).toBe(1);
    const moved = out[20].ce as TickedLeg;
    expect(moved.ltp).toBe(ce.ltp + 3);
    expect(moved.ivFromTick).toBe(true);
    expect(moved.iv).toBeGreaterThan(ce.iv); // a dearer call implies a higher IV
    expect(moved.iv - ce.iv).toBeLessThan(5);
    expect(moved.delta).toBe(ce.delta);
    expect(moved.change).toBeCloseTo(8, 6); // prevClose = REST LTP − 5
    expect((out[21].pe as TickedLeg).ivFromTick).toBeUndefined();
    expect(out[21].pe.iv).toBe(chain[21].pe.iv);
    expect(out[22]).toBe(chain[22]);
  });

  it("keeps the REST IV when the solve has no anchor or no expiry", () => {
    const chain = chainWithIds();
    const p = new Map([patch(40020, { ltp: chain[20].ce.ltp + 2 })]);
    const out = mergeTicksIntoChain(chain, p, { ...ctx, expiry: "" }).chain;
    expect(out[20].ce.ltp).toBe(chain[20].ce.ltp + 2);
    expect(out[20].ce.iv).toBe(chain[20].ce.iv);
  });

  it("converts feed shares to the chain's lots when the OI ratio says so", () => {
    const chain = chainWithIds();
    const pe = chain[20].pe;
    expect(feedUnitScale(pe, { key: "k", at: 1, oi: pe.oi * 75 }, 75)).toBeCloseTo(1 / 75);
    expect(feedUnitScale(pe, { key: "k", at: 1, oi: pe.oi + 10 }, 75)).toBe(1);
    const out = mergeTicksIntoChain(chain, new Map([patch(50020, { oi: (pe.oi + 4) * 75 })]), { ...ctx, lotSize: 75 }).chain;
    expect(out[20].pe.oi).toBe(pe.oi + 4);
  });
});
