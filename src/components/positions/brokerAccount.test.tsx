import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { BrokerPortfolio } from "@/hooks/useBrokerPortfolio";
import { brokerAsOfLabel, toTrackerPositions, type BrokerPosition } from "@/lib/brokerPortfolio";
import { generateSampleChain, getExpiries, getLotSize } from "@/lib/options";
import { getPositions } from "@/lib/positionStore";
import { installResizeObserver, renderPage } from "./testUtils";

const SPOT = 25_000;
const ASOF = Date.UTC(2026, 11, 17, 5, 15, 3); // 10:45:03 IST

// One stable result per chain, as React Query would return: a fresh object each render would loop the feeds.
const chains = new Map<string, unknown>();
vi.mock("@/hooks/useMarketData", () => ({
  useLiveOptionChain: (symbol: string, expiry?: string) => {
    const k = `${symbol}|${expiry}`;
    if (!chains.has(k)) {
      const { chain } = generateSampleChain({ symbol, spot: SPOT, expiry: expiry ?? "", seed: 7 });
      chains.set(k, { data: { chain, spotPrice: SPOT, expiries: [], expiry, lotSize: 75, stepSize: 50, maxPain: SPOT, totalCEOI: 0, totalPEOI: 0, isLive: true, afterHours: false, source: "nse", cachedAt: null, asOf: ASOF, stale: false }, isLoading: false, isError: false });
    }
    return chains.get(k);
  },
}));
vi.mock("@/lib/volatility/api", () => ({ fetchDailyBars: () => Promise.reject(new Error("offline")) }));

let broker: BrokerPortfolio;
const brokerCalls: unknown[] = [];
vi.mock("@/hooks/useBrokerPortfolio", () => ({
  useBrokerPortfolio: (opts: unknown) => {
    brokerCalls.push(opts);
    return broker;
  },
}));

const refresh = vi.fn();
const base = (over: Partial<BrokerPortfolio>): BrokerPortfolio => ({ status: "loading", positions: null, funds: null, trades: null, tracker: { rows: [], skipped: [] }, error: null, refresh, ...over });

function brokerPosition(over: Partial<BrokerPosition> = {}): BrokerPosition {
  const expiry = getExpiries("NIFTY", new Date(), 2)[1].date;
  const lot = getLotSize("NIFTY", expiry) ?? 75;
  return {
    id: "NSE_FNO:12345:MARGIN",
    securityId: "12345",
    exchangeSegment: "NSE_FNO",
    exchange: "NSE",
    tradingSymbol: "NIFTY-25500-CE",
    productType: "MARGIN",
    underlying: "NIFTY",
    type: "CE",
    strike: 25500,
    expiry,
    netQty: -lot,
    side: "SELL",
    avgPrice: 120,
    ltp: 100,
    realisedPnl: null,
    unrealisedPnl: 20 * lot,
    closed: false,
    ...over,
  };
}

function okBroker(fundsNull = false): BrokerPortfolio {
  const positions = [brokerPosition(), brokerPosition({ id: "NSE_FNO:9:MARGIN", tradingSymbol: "NIFTY-FUT", type: "FUT", strike: null })];
  return base({
    status: "ok",
    positions: { data: positions, asOf: ASOF, source: "dhan" },
    funds: { data: { available: fundsNull ? null : 250_000, used: fundsNull ? null : 80_000, sodLimit: null, collateral: null, withdrawable: null }, asOf: ASOF, source: "dhan" },
    tracker: toTrackerPositions(positions, ASOF),
  });
}

beforeAll(installResizeObserver);
beforeEach(() => {
  localStorage.clear();
  refresh.mockReset();
  brokerCalls.length = 0;
  broker = base({});
});

async function renderBroker() {
  const { default: Page } = await import("@/pages/PositionTracker");
  return renderPage(<Page />, "/?account=broker");
}

describe("Positions → Broker (Dhan) account", () => {
  it("shows Dhan rows read-only: lock, no edit, close, delete or add", async () => {
    broker = okBroker();
    await renderBroker();
    expect(screen.getByRole("radio", { name: /Broker account \(Dhan\)/ })).toHaveAttribute("data-state", "on");
    expect(brokerCalls[0]).toMatchObject({ trades: false, enabled: true });
    expect(screen.getAllByText("Read-only broker position").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /^Close NIFTY/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Delete NIFTY/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Edit lots/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Add position/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Clear all/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: /Closed/ })).toBeNull();
    // Skipped rows are explained, and nothing is written to the tracked store.
    expect(screen.getByRole("note")).toHaveTextContent(/NIFTY-FUT.*futures are not tracked here/);
    expect(getPositions()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: /Refresh broker positions and funds/ }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("labels broker figures with the as-of time and runs scenarios and payoff", async () => {
    broker = okBroker();
    await renderBroker();
    const label = brokerAsOfLabel(ASOF);
    expect(label).toMatch(/^Broker · as of \d{2}:\d{2}:\d{2}$/);
    expect(screen.getByTestId("broker-asof")).toHaveTextContent(label);
    expect(screen.getAllByText(label).length).toBeGreaterThan(1);
    for (const name of [/Greeks by underlying/, /Scenarios/, /Payoff/]) {
      fireEvent.mouseDown(screen.getByRole("tab", { name }));
      fireEvent.click(screen.getByRole("tab", { name }));
    }
    await waitFor(() => expect(screen.getByRole("tab", { name: /Payoff/ })).toHaveAttribute("data-state", "active"));
  });

  it("shows funds from Dhan and — when Dhan reports none", async () => {
    broker = okBroker();
    const { unmount } = await renderBroker();
    let funds = screen.getByRole("group", { name: "Broker funds" });
    expect(funds).toHaveTextContent("Available");
    expect(funds).toHaveTextContent(/2,50,000/);
    unmount();
    broker = okBroker(true);
    await renderBroker();
    funds = screen.getByRole("group", { name: "Broker funds" });
    expect(within(funds).getAllByText("—")).toHaveLength(2);
    expect(funds).not.toHaveTextContent(/₹0\b/);
  });

  it("shows a calm empty state with a link to Broker settings without credentials", async () => {
    broker = base({ status: "no-credentials" });
    await renderBroker();
    expect(screen.getByText("Connect Dhan to see your broker positions")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open Broker settings/ })).toHaveAttribute("href", "/broker-settings");
    expect(screen.queryByRole("group", { name: "Broker funds" })).toBeNull();
  });

  it("says account reads are switched off when the proxy refuses them (503), not that Dhan failed", async () => {
    broker = base({ status: "reads-off" });
    await renderBroker();
    expect(screen.getByText("Account reads are switched off on this computer")).toBeInTheDocument();
    expect(screen.getByText("Account reads off")).toBeInTheDocument();
    expect(screen.queryByText(/Dhan did not answer/)).toBeNull();
    expect(screen.getByRole("link", { name: /How to turn them on/ })).toBeInTheDocument();
  });

  it("does not read the broker on the Tracked account", async () => {
    const { default: Page } = await import("@/pages/PositionTracker");
    renderPage(<Page />);
    expect(brokerCalls[0]).toMatchObject({ enabled: false });
  });
});
