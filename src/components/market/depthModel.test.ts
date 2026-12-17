import { describe, expect, it } from "vitest";
import {
  EMPTY_BOOK,
  barWidths,
  bookFromQuote,
  bookFromTick,
  bookSplit,
  buySellSplit,
  feedSecurityId,
  maxBookQty,
  optionSegment,
  resolveBook,
  sideTotal,
  spreadStats,
  spreadTone,
  spreadVerdict,
} from "./depthModel";

const level = (bid: number, bidQty: number, ask: number, askQty: number, bidOrders = 3, askOrders = 2) => ({ bid, bidQty, ask, askQty, bidOrders, askOrders });

describe("bookFromTick", () => {
  it("builds a five-level book, best first, and drops empty levels", () => {
    const book = bookFromTick({
      depth: [level(100, 750, 100.5, 300), level(99.95, 1500, 100.55, 150), level(99.9, 75, 0, 0), level(0, 0, 0, 0)],
      totalBuyQty: 62_000,
      totalSellQty: 38_000,
      timestamp: 1,
    });
    expect(book?.kind).toBe("full");
    expect(book?.origin).toBe("live");
    expect(book?.bids.map((r) => r.price)).toEqual([100, 99.95, 99.9]);
    expect(book?.asks.map((r) => r.price)).toEqual([100.5, 100.55]);
    expect(book?.bids[0].orders).toBe(3);
    expect(book?.totalBuyQty).toBe(62_000);
  });

  it("returns null without depth", () => {
    expect(bookFromTick(null)).toBeNull();
    expect(bookFromTick({ depth: [] })).toBeNull();
    expect(bookFromTick({ depth: [level(0, 0, 0, 0)] })).toBeNull();
  });
});

describe("bookFromQuote / resolveBook", () => {
  it("gives top of book only from a chain quote, keeping unknown quantities unknown", () => {
    const b = bookFromQuote({ bidPrice: 50, askPrice: 51 }, "chain");
    expect(b.kind).toBe("top");
    expect(b.bids).toHaveLength(1);
    expect(Number.isNaN(b.bids[0].qty)).toBe(true);
    expect(b.bids[0].orders).toBeNull();
  });

  it("is empty when nothing is quoted", () => {
    expect(bookFromQuote({ bidPrice: 0, askPrice: 0 }, "chain")).toBe(EMPTY_BOOK);
    expect(bookFromQuote(undefined, "chain")).toBe(EMPTY_BOOK);
    expect(resolveBook(null, null, false).kind).toBe("none");
  });

  it("prefers live depth, but never for a sample chain", () => {
    const tick = { depth: [level(10, 75, 10.1, 150)] };
    expect(resolveBook(tick, { bidPrice: 9, askPrice: 11 }, false).kind).toBe("full");
    const sample = resolveBook(tick, { bidPrice: 9, askPrice: 11 }, true);
    expect(sample.kind).toBe("top");
    expect(sample.origin).toBe("sample");
  });
});

describe("bar scaling", () => {
  it("scales to the largest quantity on either side with a visible minimum", () => {
    expect(barWidths([1000, 500, 5, 0, NaN], 1000)).toEqual([100, 50, 2, 0, 0]);
    expect(barWidths([10], 0)).toEqual([0]);
  });

  it("finds the max and side totals across both sides", () => {
    const book = bookFromTick({ depth: [level(100, 200, 101, 900), level(99, 300, 102, 100)] })!;
    expect(maxBookQty(book)).toBe(900);
    expect(sideTotal(book.bids)).toBe(500);
    expect(sideTotal(book.asks)).toBe(1000);
    expect(Number.isNaN(sideTotal([{ price: 1, qty: NaN, orders: null }]))).toBe(true);
  });
});

describe("spread", () => {
  it("computes spread, % of mid and ticks", () => {
    const s = spreadStats(99, 101)!;
    expect(s.mid).toBe(100);
    expect(s.spread).toBe(2);
    expect(s.spreadPct).toBeCloseTo(2, 10);
    expect(s.ticks).toBe(40);
    expect(s.verdict).toBe("tight");
  });

  it("is null for one-sided or crossed quotes", () => {
    expect(spreadStats(0, 10)).toBeNull();
    expect(spreadStats(10, undefined)).toBeNull();
    expect(spreadStats(11, 10)).toBeNull();
  });

  it("calls Tight / OK / Wide on the chain's bands, and one tick always Tight", () => {
    expect(spreadVerdict(2.5)).toBe("tight");
    expect(spreadVerdict(2.6)).toBe("ok");
    expect(spreadVerdict(5)).toBe("ok");
    expect(spreadVerdict(5.1)).toBe("wide");
    expect(spreadVerdict(12)).toBe("wide");
    // ₹0.95 / ₹1.00: 5.1% of mid, but it is the minimum tick.
    expect(spreadStats(0.95, 1)!.verdict).toBe("tight");
    expect(spreadVerdict(NaN)).toBeNull();
  });

  it("colours like the chain's spread column", () => {
    expect(spreadTone(4)).toBe("");
    expect(spreadTone(6)).toBe("text-warning");
    expect(spreadTone(11)).toBe("text-bearish");
  });
});

describe("buy / sell split", () => {
  it("gives whole percentages that add to 100", () => {
    expect(buySellSplit(62, 38)).toMatchObject({ buyPct: 62, sellPct: 38 });
    const s = buySellSplit(1, 2)!;
    expect(s.buyPct + s.sellPct).toBe(100);
    expect(s.buyPct).toBe(33);
    expect(buySellSplit(10, null)).toMatchObject({ buyPct: 100, sellPct: 0 });
  });

  it("is null with nothing to split", () => {
    expect(buySellSplit(0, 0)).toBeNull();
    expect(buySellSplit(null, undefined)).toBeNull();
  });

  it("uses exchange totals for a live book, else the visible levels", () => {
    const live = bookFromTick({ depth: [level(100, 100, 101, 100)], totalBuyQty: 300, totalSellQty: 100 })!;
    expect(bookSplit(live)).toMatchObject({ scope: "total", split: { buyPct: 75 } });
    const noTotals = bookFromTick({ depth: [level(100, 100, 101, 300)] })!;
    expect(bookSplit(noTotals)).toMatchObject({ scope: "levels", split: { buyPct: 25 } });
    expect(bookSplit(bookFromQuote({ bidPrice: 1, askPrice: 2, bidQty: 50, askQty: 50 }, "chain"))).toMatchObject({ scope: "best", split: { buyPct: 50 } });
    expect(bookSplit(bookFromQuote({ bidPrice: 1, askPrice: 2 }, "chain"))).toBeNull();
  });
});

describe("feed identity", () => {
  it("routes BSE underlyings to BSE_FNO and accepts only numeric ids", () => {
    expect(optionSegment("SENSEX")).toBe("BSE_FNO");
    expect(optionSegment("NIFTY")).toBe("NSE_FNO");
    expect(feedSecurityId("52175")).toBe("52175");
    expect(feedSecurityId("OPTIDXNIFTY20-10-2026CE25000.00")).toBeNull();
    expect(feedSecurityId(undefined)).toBeNull();
  });
});
