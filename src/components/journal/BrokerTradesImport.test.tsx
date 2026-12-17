import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DhanProxyError } from "@/lib/dhanProxyClient";
import { mapDhanTrades, type BrokerReading, type BrokerTrade } from "@/lib/brokerPortfolio";
import type { JournalFill } from "@/lib/journal";
import { BrokerTradesImport } from "./BrokerTradesImport";

const base = { exchangeSegment: "NSE_FNO", productType: "MARGIN", tradingSymbol: "NIFTY-Dec2026-25000-CE", securityId: "35001", drvExpiryDate: "2026-12-24", drvOptionType: "CALL", drvStrikePrice: 25000 };
const TRADES = mapDhanTrades([
  { ...base, orderId: "112", exchangeTradeId: "9001", transactionType: "SELL", tradedQuantity: 65, tradedPrice: 120, exchangeTime: "2026-12-17 10:15:03" },
  { ...base, orderId: "112", exchangeTradeId: "9002", transactionType: "SELL", tradedQuantity: 65, tradedPrice: 121, exchangeTime: "2026-12-17 10:15:04" },
  { ...base, orderId: "115", exchangeTradeId: "9005", transactionType: "BUY", tradedQuantity: 65, tradedPrice: 90, exchangeTime: "2026-12-17 14:00:00" },
]);
const reading = (): Promise<BrokerReading<BrokerTrade[]>> => Promise.resolve({ data: TRADES, asOf: Date.UTC(2026, 11, 17, 9, 0, 0), source: "dhan" });

const existing: JournalFill = {
  id: "dhan:112:9001", source: "dhan", orderId: "112", underlying: "NIFTY", expiry: "2026-12-24", strike: 25000, type: "CE",
  side: "SELL", qty: 65, price: 120, date: "2026-12-17", ts: null, exchange: "NSE",
};

describe("BrokerTradesImport", () => {
  it("previews today's Dhan trades, skips ones already in the journal and imports the rest", async () => {
    const onImport = vi.fn();
    render(<BrokerTradesImport existing={[existing]} onImport={onImport} fetchTrades={reading} today="2026-12-17" />);
    fireEvent.click(screen.getByRole("button", { name: /Import today's trades from Dhan/ }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/2 new fills, 1 already in the journal/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Broker · as of 14:30:00/)).toBeInTheDocument();
    expect(dialog.querySelectorAll("li[data-dup]")).toHaveLength(1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Import 2 fills" }));
    expect(onImport).toHaveBeenCalledTimes(1);
    expect(onImport.mock.calls[0][0].map((f: JournalFill) => f.id)).toEqual(["dhan:112:9002", "dhan:115:9005"]);
    expect(onImport.mock.calls[0][1]).toMatchObject({ duplicates: 1 });
  });

  it("offers nothing to import when every trade is already there", async () => {
    const onImport = vi.fn();
    const all = TRADES.map((t) => ({ ...existing, id: `dhan:${t.orderId}:${t.tradeId}`, orderId: t.orderId }));
    render(<BrokerTradesImport existing={all} onImport={onImport} fetchTrades={reading} today="2026-12-17" />);
    fireEvent.click(screen.getByRole("button", { name: /Import today's trades from Dhan/ }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByRole("button", { name: "Nothing new" })).toBeDisabled();
  });

  it("asks to connect Dhan on a 401", async () => {
    render(<BrokerTradesImport existing={[]} onImport={vi.fn()} fetchTrades={() => Promise.reject(new DhanProxyError("no keys", 401, "NO_CREDENTIALS"))} />);
    fireEvent.click(screen.getByRole("button", { name: /Import today's trades from Dhan/ }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/Connect Dhan/));
  });
});
