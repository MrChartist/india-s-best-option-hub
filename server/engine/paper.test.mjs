import { describe, expect, it } from "vitest";
import { EngineInputError } from "./rules.mjs";
import { contractExpired, evaluatePaper, exitFillId, mergePaperSync, validatePaperSync } from "./paper.mjs";

const NOW = Date.parse("2026-12-17T05:00:00Z");
const pos = (over = {}) => ({ key: "NIFTY|2026-12-23|25000|CE", symbol: "NIFTY", expiry: "2026-12-23", strike: 25000, type: "CE", netLots: 2, lotSize: 75, avgPrice: 100, sl: 80, target: 140, ...over });
const sync = (over = {}) => validatePaperSync({ active: false, slippagePct: 0.5, positions: [pos()], orders: [], ackFillIds: [], ...over });
const quote = (ltp) => ({ bid: ltp - 0.5, ask: ltp + 0.5, ltp, source: "dhan" });

describe("paper sync validation", () => {
  it("accepts a book and rejects malformed ones", () => {
    expect(sync().positions[0]).toMatchObject({ key: pos().key, sl: 80, target: 140 });
    expect(() => validatePaperSync({ positions: [pos({ netLots: 0 })] })).toThrow(EngineInputError);
    expect(() => validatePaperSync({ positions: [pos({ expiry: "23-12-2026" })] })).toThrow(/expiry/);
    expect(() => validatePaperSync({ orders: [{ id: "o1", symbol: "NIFTY", expiry: "2026-12-23", strike: 25000, type: "CE", lotSize: 75, side: "BUY", lots: 1, limitPrice: 0 }] })).toThrow(/limitPrice/);
    expect(() => validatePaperSync({ positions: Array.from({ length: 101 }, () => pos()) })).toThrow(/at most 100/);
  });
});

describe("paper SL/target fills", () => {
  it("fills a long's stop at the market sell price it saw", () => {
    const book = mergePaperSync({}, sync(), NOW);
    const { fills, book: after } = evaluatePaper(book, () => quote(79), NOW);
    expect(fills).toHaveLength(1);
    expect(fills[0]).toMatchObject({ kind: "sl", origin: "server", side: "SELL", lots: 2, price: 78.6, mark: 79, quoteSource: "dhan", id: exitFillId(pos(), "sl") });
    expect(after.positions).toHaveLength(0);
    expect(after.pending).toHaveLength(1);
  });

  it("fills a short's target and a marketable limit order", () => {
    const book = mergePaperSync({}, sync({
      positions: [pos({ netLots: -1, sl: 130, target: 70 })],
      orders: [{ id: "o-1", symbol: "NIFTY", expiry: "2026-12-23", strike: 25100, type: "PE", side: "BUY", lots: 1, lotSize: 75, limitPrice: 60 }],
    }), NOW);
    const { fills } = evaluatePaper(book, (c) => (c.strike === 25000 ? quote(69) : quote(59)), NOW);
    expect(fills.map((f) => [f.kind, f.side])).toEqual([["target", "BUY"], ["limit", "BUY"]]);
  });

  it("does nothing without a quote, inside the band, or after expiry", () => {
    const book = mergePaperSync({}, sync(), NOW);
    expect(evaluatePaper(book, () => null, NOW).fills).toHaveLength(0);
    expect(evaluatePaper(book, () => quote(100), NOW).fills).toHaveLength(0);
    expect(contractExpired("2026-12-17", Date.parse("2026-12-17T10:00:00Z"))).toBe(true);
    expect(evaluatePaper(book, () => quote(10), Date.parse("2026-12-23T10:30:00Z")).fills).toHaveLength(0);
  });

  it("is idempotent across re-evaluation and re-syncs until the browser acknowledges", () => {
    let book = mergePaperSync({}, sync(), NOW);
    const first = evaluatePaper(book, () => quote(79), NOW);
    book = first.book;
    const id = first.fills[0].id;
    // The browser re-syncs before applying the fill (still holds the position): it is not re-armed.
    book = mergePaperSync(book, sync(), NOW + 1000);
    expect(book.positions).toHaveLength(0);
    expect(evaluatePaper(book, () => quote(70), NOW + 2000).fills).toHaveLength(0);
    // Same position synced again after the fill was acknowledged would produce the same id: still one fill.
    book = mergePaperSync(book, sync({ ackFillIds: [id], positions: [] }), NOW + 3000);
    expect(book.pending).toHaveLength(0);
    // A new position (different size) gets a different id.
    expect(exitFillId(pos({ netLots: 3 }), "sl")).not.toBe(id);
  });
});
