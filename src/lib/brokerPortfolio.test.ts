import { describe, expect, it } from "vitest";
import {
  brokerAsOfLabel,
  brokerTradesToFills,
  dedupeBrokerFills,
  mapDhanFunds,
  mapDhanPositions,
  mapDhanTrades,
  toTrackerPositions,
} from "./brokerPortfolio";
import type { JournalFill } from "./journal";

// Dhan v2 shapes (portfolio / funds / trade-book docs), trimmed to the fields that matter.
const POSITIONS = [
  { tradingSymbol: "NIFTY-Dec2026-25000-CE", securityId: "35001", positionType: "SHORT", exchangeSegment: "NSE_FNO", productType: "MARGIN", buyAvg: 0, sellAvg: 120, costPrice: 120, netQty: -130, realizedProfit: 0, unrealizedProfit: 1300, drvExpiryDate: "2026-12-24 14:30:00", drvOptionType: "CALL", drvStrikePrice: 25000, multiplier: 1 },
  { tradingSymbol: "NIFTY-Dec2026-24000-PE", securityId: "35002", positionType: "LONG", exchangeSegment: "NSE_FNO", productType: "INTRADAY", buyAvg: 80, sellAvg: 0, netQty: 65, realizedProfit: 0, unrealizedProfit: -650, drvExpiryDate: "2026-12-24", drvOptionType: "PUT", drvStrikePrice: 24000 },
  { tradingSymbol: "NIFTY-Dec2026-FUT", securityId: "35100", positionType: "LONG", exchangeSegment: "NSE_FNO", productType: "MARGIN", buyAvg: 25100, netQty: 75, unrealizedProfit: 0, drvExpiryDate: "2026-12-29", drvOptionType: null, drvStrikePrice: 0 },
  { tradingSymbol: "NIFTY-Dec2026-26000-CE", securityId: "35003", positionType: "CLOSED", exchangeSegment: "NSE_FNO", productType: "MARGIN", buyAvg: 10, sellAvg: 12, costPrice: 0, netQty: 0, realizedProfit: 150, unrealizedProfit: 0, drvExpiryDate: "2026-12-24", drvOptionType: "CALL", drvStrikePrice: 26000 },
  { tradingSymbol: "RELIANCE", securityId: "2885", positionType: "LONG", exchangeSegment: "NSE_EQ", productType: "CNC", buyAvg: 2900, netQty: 10, unrealizedProfit: 100 },
];

describe("mapDhanPositions", () => {
  const ps = mapDhanPositions(POSITIONS);

  it("maps options, futures, flat rows and equity onto the app's terms", () => {
    expect(ps[0]).toMatchObject({ id: "NSE_FNO:35001:MARGIN", underlying: "NIFTY", type: "CE", strike: 25000, expiry: "2026-12-24", netQty: -130, side: "SELL", avgPrice: 120, ltp: 110, unrealisedPnl: 1300, closed: false, exchange: "NSE" });
    expect(ps[1]).toMatchObject({ type: "PE", side: "BUY", avgPrice: 80, ltp: 70 });
    expect(ps[2]).toMatchObject({ type: "FUT", strike: null, expiry: "2026-12-29" });
    expect(ps[3]).toMatchObject({ closed: true, side: null, ltp: null, realisedPnl: 150 });
    expect(ps[4]).toMatchObject({ type: "EQ", expiry: null });
  });

  it("accepts a { data: [...] } wrapper and ignores junk", () => {
    expect(mapDhanPositions({ data: [POSITIONS[0], null, 3] })).toHaveLength(1);
    expect(mapDhanPositions("nope")).toEqual([]);
  });

  it("becomes read-only Position Tracker rows for open options only, lots from the contract table", () => {
    const { rows, skipped } = toTrackerPositions(ps, Date.UTC(2026, 11, 17, 5, 0, 0));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ id: "broker:dhan:NSE_FNO:35001:MARGIN", symbol: "NIFTY", type: "CE", action: "SELL", strike: 25000, entryPrice: 120, currentPrice: 110, pnl: 1300, lots: 2, lotSize: 65, readOnly: true, broker: "dhan", entryDateIso: "2026-12-17" });
    expect(skipped.map((s) => s.tradingSymbol)).toEqual(["NIFTY-Dec2026-FUT", "RELIANCE"]);
  });
});

describe("mapDhanFunds", () => {
  it("reads Dhan's own spelling and keeps missing figures null", () => {
    expect(mapDhanFunds({ availabelBalance: 98000.5, utilizedAmount: 12000, sodLimit: 110000.5 })).toEqual({ available: 98000.5, used: 12000, sodLimit: 110000.5, collateral: null, withdrawable: null });
    expect(mapDhanFunds(null)).toEqual({ available: null, used: null, sodLimit: null, collateral: null, withdrawable: null });
  });
});

const TRADES = [
  { orderId: "112", exchangeTradeId: "9001", transactionType: "SELL", exchangeSegment: "NSE_FNO", productType: "MARGIN", tradingSymbol: "NIFTY-Dec2026-25000-CE", securityId: "35001", tradedQuantity: 75, tradedPrice: 120, exchangeTime: "2026-12-17 10:15:03", drvExpiryDate: "2026-12-24", drvOptionType: "CALL", drvStrikePrice: 25000 },
  { orderId: "112", exchangeTradeId: "9002", transactionType: "SELL", exchangeSegment: "NSE_FNO", productType: "MARGIN", tradingSymbol: "NIFTY-Dec2026-25000-CE", securityId: "35001", tradedQuantity: 75, tradedPrice: 120.5, exchangeTime: "2026-12-17 10:15:04", drvExpiryDate: "2026-12-24", drvOptionType: "CALL", drvStrikePrice: 25000 },
  { orderId: "113", exchangeTradeId: "9003", transactionType: "BUY", exchangeSegment: "NSE_EQ", productType: "CNC", tradingSymbol: "RELIANCE", securityId: "2885", tradedQuantity: 1, tradedPrice: 2900, exchangeTime: "2026-12-17 11:00:00" },
  { orderId: "114", exchangeTradeId: "9004", transactionType: "BUY", exchangeSegment: "NSE_FNO", productType: "MARGIN", tradingSymbol: "NIFTY-Dec2026-25000-CE", securityId: "35001", tradedQuantity: 75, tradedPrice: 90, exchangeTime: "2026-12-16 14:00:00", drvExpiryDate: "2026-12-24", drvOptionType: "CALL", drvStrikePrice: 25000 },
  { orderId: "", exchangeTradeId: "x", tradedQuantity: 1, tradedPrice: 1 },
];

describe("trades → journal fills", () => {
  const trades = mapDhanTrades(TRADES);

  it("maps the trade book and keeps today's derivative fills", () => {
    expect(trades).toHaveLength(4);
    expect(trades[0]).toMatchObject({ orderId: "112", tradeId: "9001", side: "SELL", qty: 75, price: 120, date: "2026-12-17" });
    const { fills, skipped } = brokerTradesToFills(trades, "2026-12-17");
    expect(skipped).toBe(1);
    expect(fills.map((f) => f.id)).toEqual(["dhan:112:9001", "dhan:112:9002"]);
    expect(fills[0]).toMatchObject({ source: "dhan", orderId: "112", underlying: "NIFTY", expiry: "2026-12-24", strike: 25000, type: "CE", side: "SELL", qty: 75, price: 120, exchange: "NSE" });
    expect(fills[0].ts).toBe(Date.UTC(2026, 11, 17, 4, 45, 3));
  });

  it("dedupes by order id + trade id against API and CSV imports", () => {
    const { fills } = brokerTradesToFills(trades, "2026-12-17");
    const fromApi = fills[0];
    // A Dhan CSV export of fill 9002, which carries the exchange order number instead of Dhan's id.
    const fromCsv: JournalFill = { ...fills[1], id: "dhan:9002", orderId: "1100000000112" };
    const { fresh, duplicates } = dedupeBrokerFills([fromApi, fromCsv], fills);
    expect(fresh).toEqual([]);
    expect(duplicates.map((f) => f.id)).toEqual(["dhan:112:9001", "dhan:112:9002"]);
    // The same trade id under another order is a different fill; a repeat in one batch is dropped.
    const other = { ...fills[0], id: "dhan:999:9001", orderId: "999" };
    const again = dedupeBrokerFills([fromApi], [other, fills[1], fills[1]]);
    expect(again.fresh.map((f) => f.id)).toEqual(["dhan:999:9001", "dhan:112:9002"]);
    expect(again.duplicates).toHaveLength(1);
  });

  it("labels every reading 'Broker · as of hh:mm:ss' in IST", () => {
    expect(brokerAsOfLabel(Date.UTC(2026, 11, 17, 4, 45, 3))).toBe("Broker · as of 10:15:03");
    expect(brokerAsOfLabel(null)).toBe("Broker · not read yet");
  });
});
