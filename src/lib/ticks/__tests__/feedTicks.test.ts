import { describe, expect, it } from "vitest";
import { generateSampleChain } from "@/lib/options";
import { applyTicksToFeeds, contractTickRefs, type TickableFeed } from "../feedTicks";

const EXPIRY = "2026-10-20";
const NOW = new Date("2026-10-15T05:00:00Z");
const { chain: raw } = generateSampleChain({ symbol: "NIFTY", spot: 24500, expiry: EXPIRY, now: NOW, seed: 3, strikes: 11 });
const chain = raw.map((r, i) => ({ ...r, ce: { ...r.ce, securityId: String(100 + i) }, pe: { ...r.pe, securityId: String(200 + i) } }));
const feed = (over: Partial<TickableFeed> = {}): TickableFeed => ({
  symbol: "NIFTY",
  expiry: EXPIRY,
  expiryMatch: true,
  spot: 24500,
  chain,
  source: "dhan",
  stale: false,
  asOf: 1,
  loading: false,
  ...over,
});

describe("paper position ticks", () => {
  const held = [{ symbol: "NIFTY", expiry: EXPIRY, strike: chain[5].strikePrice, type: "CE" as const }];

  it("subscribes held contracts on a fresh Dhan feed only", () => {
    expect(contractTickRefs(held, () => feed())).toEqual([{ exchangeSegment: "NSE_FNO", securityId: "105" }]);
    expect(contractTickRefs(held, () => feed({ source: "sample" }))).toEqual([]);
    expect(contractTickRefs(held, () => feed({ stale: true }))).toEqual([]);
    expect(contractTickRefs([...held, ...held], () => feed())).toHaveLength(1);
  });

  it("marks from the tick and leaves other feeds untouched", () => {
    const feeds = { a: feed(), b: feed({ source: "sample" }) };
    const out = applyTicksToFeeds(feeds, new Map([["NSE_FNO:105", { key: "NSE_FNO:105", at: 5, ltp: 321.5 }]]));
    expect(out.a.chain[5].ce.ltp).toBe(321.5);
    expect(out.b).toBe(feeds.b);
    expect(applyTicksToFeeds(feeds, new Map())).toBe(feeds);
  });
});
