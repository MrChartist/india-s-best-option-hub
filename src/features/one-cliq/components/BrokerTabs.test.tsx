import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { BrokerPortfolio } from "@/hooks/useBrokerPortfolio";
import { brokerAsOfLabel, type BrokerPosition } from "@/lib/brokerPortfolio";

let broker: BrokerPortfolio;
vi.mock("@/hooks/useBrokerPortfolio", () => ({ useBrokerPortfolio: () => broker }));

import { OneCliqPositionsArea } from "./BrokerTabs";

const ASOF = Date.UTC(2026, 11, 17, 4, 0, 9);
const refresh = vi.fn();
const base = (over: Partial<BrokerPortfolio>): BrokerPortfolio => ({ status: "loading", positions: null, funds: null, trades: null, tracker: { rows: [], skipped: [] }, error: null, refresh, ...over });
const pos: BrokerPosition = {
  id: "NSE_FNO:1:INTRADAY", securityId: "1", exchangeSegment: "NSE_FNO", exchange: "NSE", tradingSymbol: "BANKNIFTY-52000-PE", productType: "INTRADAY",
  underlying: "BANKNIFTY", type: "PE", strike: 52000, expiry: "2026-12-30", netQty: 30, side: "BUY", avgPrice: 210.5, ltp: null, realisedPnl: null, unrealisedPnl: 1500, closed: false,
};
const ok = () => base({
  status: "ok",
  positions: { data: [pos], asOf: ASOF, source: "dhan" },
  funds: { data: { available: null, used: 42_000, sodLimit: null, collateral: null, withdrawable: null }, asOf: ASOF, source: "dhan" },
});

const paper = <div>paper grid</div>;
const open = (name: RegExp) => {
  const t = screen.getByRole("tab", { name });
  fireEvent.mouseDown(t);
  fireEvent.click(t);
};

beforeEach(() => refresh.mockReset());

describe("1Cliq positions area tabs", () => {
  it.each(["no-credentials", "unavailable", "loading", "error"] as const)("shows only the paper grid when the broker is %s", (status) => {
    broker = base({ status });
    render(<OneCliqPositionsArea>{paper}</OneCliqPositionsArea>);
    expect(screen.getByText("paper grid")).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByText(/Live positions/)).toBeNull();
  });

  it("adds read-only Live positions and Funds tabs with Dhan credentials", () => {
    broker = ok();
    render(<OneCliqPositionsArea>{paper}</OneCliqPositionsArea>);
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Paper", "Live positions", "Funds"]);
    expect(screen.getByText("paper grid")).toBeVisible();

    open(/Live positions/);
    const live = screen.getByRole("tabpanel", { name: /Live positions/ });
    expect(within(live).getByText("BANKNIFTY 52,000 PE")).toBeInTheDocument();
    expect(within(live).getByTestId("broker-asof")).toHaveTextContent(brokerAsOfLabel(ASOF));
    expect(within(live).getAllByText("—").length).toBeGreaterThan(0); // LTP and realised are null
    expect(within(live).getByText(/use F6 \(close all\) or F7/)).toBeInTheDocument();
    // No order actions: the only control is the read refresh.
    expect(within(live).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Refresh broker data"]);
    expect(within(live).queryByText(/Exit|Buy|Sell|Cancel|Modify/)).toBeNull();
    fireEvent.click(within(live).getByRole("button", { name: "Refresh broker data" }));
    expect(refresh).toHaveBeenCalledTimes(1);

    open(/Funds/);
    const funds = screen.getByRole("tabpanel", { name: /Funds/ });
    expect(within(funds).getByLabelText("Available: —")).toBeInTheDocument();
    expect(within(funds).getByLabelText(/Used: ₹42,000/)).toBeInTheDocument();
    expect(within(funds).getByTestId("broker-asof")).toHaveTextContent(brokerAsOfLabel(ASOF));
    expect(within(funds).getAllByRole("button")).toHaveLength(1);
  });
});
