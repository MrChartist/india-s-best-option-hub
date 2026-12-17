import { describe, expect, it } from "vitest";
import { applyEngineFills, createPaperState, engineBook, engineOrderId, placeOrder, setPositionRisk, type EngineFill, type PaperState } from "@/lib/paperTrading";

const NOW = new Date("2026-12-17T05:00:00Z"); // 10:30 IST
const EXP = "2026-12-23";
const quote = (ltp: number) => ({ bid: ltp - 0.5, ask: ltp + 0.5, ltp, source: "dhan" });

function withLong(): PaperState {
  const s0 = createPaperState(500_000, NOW);
  const r = placeOrder(s0, { symbol: "NIFTY", expiry: EXP, strike: 25000, type: "CE", side: "BUY", lots: 2, lotSize: 75, orderType: "MARKET", sl: 80, target: 150 }, { quote: quote(100), now: NOW, spots: { NIFTY: 25000 } });
  expect(r.outcome).toBe("filled");
  return r.state;
}

const stopFill = (over: Partial<EngineFill> = {}): EngineFill => ({
  id: "srv-sl-abc", kind: "sl", key: `NIFTY|${EXP}|25000|CE`, symbol: "NIFTY", expiry: EXP, strike: 25000, type: "CE", side: "SELL", lots: 2, lotSize: 75,
  price: 78.6, mark: 79, quoteSource: "dhan", ts: NOW.getTime() + 3600_000, trigger: 80, ...over,
});

describe("engine book", () => {
  it("lists positions with a stop or target and open limit orders only", () => {
    let s = withLong();
    expect(engineBook(s).positions).toEqual([expect.objectContaining({ key: `NIFTY|${EXP}|25000|CE`, netLots: 2, sl: 80, target: 150 })]);
    s = setPositionRisk(s, `NIFTY|${EXP}|25000|CE`, { sl: null, target: null });
    expect(engineBook(s).positions).toEqual([]);
    const lim = placeOrder(s, { symbol: "NIFTY", expiry: EXP, strike: 25100, type: "PE", side: "BUY", lots: 1, lotSize: 75, orderType: "LIMIT", limitPrice: 50 }, { quote: quote(70), now: NOW, spots: { NIFTY: 25000 } });
    expect(engineBook(lim.state).orders).toEqual([expect.objectContaining({ side: "BUY", limitPrice: 50 })]);
  });
});

describe("applying server fills", () => {
  it("books a background stop once, tagged Server, and is idempotent across syncs", () => {
    const s = withLong();
    const entry = s.positions[0].avgPrice; // 100.50: mid + 0.5% slippage
    const first = applyEngineFills(s, [stopFill()], NOW);
    expect(first.outcomes.map((o) => o.result)).toEqual(["applied"]);
    expect(first.state.positions).toHaveLength(0);
    const order = first.state.orders.find((o) => o.id === engineOrderId("srv-sl-abc"));
    expect(order).toMatchObject({ origin: "server", status: "FILLED", fillPrice: 78.6, quoteSource: "dhan" });
    expect(order?.reason).toMatch(/Stop-loss ₹80.00 hit while the Paper page was closed/);
    const trade = first.state.trades.at(-1);
    expect(trade).toMatchObject({ origin: "server", price: 78.6, side: "SELL", lots: 2 });
    expect(trade?.realisedGross).toBeCloseTo(2 * 75 * (78.6 - entry), 6);
    // The same fill delivered again on the next sync changes nothing.
    const again = applyEngineFills(first.state, [stopFill()], NOW);
    expect(again.outcomes.map((o) => o.result)).toEqual(["already"]);
    expect(again.state).toBe(first.state);
  });

  it("skips an exit when the position changed here first", () => {
    const s = withLong();
    const closed = applyEngineFills(s, [stopFill({ id: "srv-tg-1", kind: "target", price: 151 })], NOW).state;
    const out = applyEngineFills(closed, [stopFill()], NOW);
    expect(out.outcomes[0].result).toBe("skipped");
    expect(out.state.positions).toHaveLength(0);
    expect(applyEngineFills(s, [stopFill({ lots: 3 })], NOW).outcomes[0].result).toBe("skipped");
  });

  it("fills an open limit order through the usual checks", () => {
    const s = withLong();
    const lim = placeOrder(s, { symbol: "NIFTY", expiry: EXP, strike: 25100, type: "PE", side: "BUY", lots: 1, lotSize: 75, orderType: "LIMIT", limitPrice: 50 }, { quote: quote(70), now: NOW, spots: { NIFTY: 25000 } });
    const fill: EngineFill = { id: "srv-limit-1", kind: "limit", orderId: lim.order.id, key: `NIFTY|${EXP}|25100|PE`, symbol: "NIFTY", expiry: EXP, strike: 25100, type: "PE", side: "BUY", lots: 1, lotSize: 75, price: 49.3, mark: 49, quoteSource: "nse", ts: NOW.getTime() + 60_000, trigger: 50 };
    const out = applyEngineFills(lim.state, [fill], NOW);
    expect(out.outcomes[0].result).toBe("applied");
    expect(out.state.orders.find((o) => o.id === lim.order.id)).toMatchObject({ status: "FILLED", origin: "server", fillPrice: 49.3 });
    expect(applyEngineFills(out.state, [fill], NOW).outcomes[0].result).toBe("already");
  });
});
