import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { generateSampleChain } from "@/lib/options";
import type { OptionChainHookData } from "@/hooks/useMarketData";
import type { FeedStatus, TickData, TickListener } from "@/lib/websocketClient";

const EXPIRY = "2026-10-20";
const sample = generateSampleChain({ symbol: "NIFTY", spot: 24512.3, expiry: EXPIRY, seed: 5, strikes: 41 });
const base: OptionChainHookData = {
  chain: sample.chain,
  spotPrice: 24512.3,
  expiries: [{ label: "20 Oct 2026", value: EXPIRY, daysToExpiry: 5 }],
  expiry: EXPIRY,
  lotSize: 65,
  stepSize: 50,
  maxPain: 24500,
  totalCEOI: 0,
  totalPEOI: 0,
  isLive: false,
  afterHours: false,
  source: "sample",
  cachedAt: null,
  asOf: 1,
  stale: true,
  reason: "Proxy offline",
};
// A live Dhan chain: the same strikes with feed security ids (CE 40000+i, PE 50000+i).
const dhan: OptionChainHookData = {
  ...base,
  chain: sample.chain.map((r, i) => ({ ...r, ce: { ...r.ce, securityId: String(40000 + i) }, pe: { ...r.pe, securityId: String(50000 + i) } })),
  isLive: true,
  source: "dhan",
  stale: false,
  reason: undefined,
};

let hookData: OptionChainHookData = base;
const pollIntervals: Array<((b: number) => number) | undefined> = [];
vi.mock("@/hooks/useMarketData", () => ({
  useLiveOptionChain: (_s: string, _e: string, opts?: { pollInterval?: (b: number) => number }) => {
    pollIntervals.push(opts?.pollInterval);
    return { data: hookData, isLoading: false, isError: false, error: null, refetch: vi.fn(), isFetching: false, dataUpdatedAt: 1 };
  },
  useChainMulti: () => ({ data: undefined, isLoading: true, isSuccess: false }),
  buildSampleChainData: vi.fn(),
}));
vi.mock("@/components/StockChart", () => ({ StockChart: () => null }));

import OptionChain from "@/pages/OptionChain";
import { marketWS } from "@/lib/websocketClient";
import { __resetPreferencesCache } from "@/lib/preferences";

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <MemoryRouter initialEntries={["/option-chain?symbol=NIFTY"]}>
          <Routes>
            <Route path="/option-chain" element={<OptionChain />} />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

describe("OptionChain live ticks", () => {
  const sockets = vi.fn();
  beforeEach(() => {
    localStorage.clear();
    __resetPreferencesCache();
    pollIntervals.length = 0;
    sockets.mockClear();
    vi.stubGlobal(
      "WebSocket",
      class {
        static OPEN = 1;
        constructor() {
          sockets();
        }
      },
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("sample mode: subscribes nothing, opens no socket, and keeps the Sample label", () => {
    hookData = base;
    const open = vi.spyOn(marketWS, "openInstrumentSet");
    renderPage();
    expect(open).not.toHaveBeenCalled();
    expect(sockets).not.toHaveBeenCalled();
    expect(screen.getAllByText("Sample data").length).toBeGreaterThan(0);
  });

  it("live Dhan chain: polls until ticks flow, then shows ticks, merges them and slows polling", async () => {
    hookData = dhan;
    let listener: TickListener | null = null;
    let wanted: string[] = [];
    vi.spyOn(marketWS, "openInstrumentSet").mockImplementation((cb) => {
      listener = cb;
      return {
        update: (refs) => {
          wanted = refs.map((r) => `${r.exchangeSegment}:${r.securityId}`);
        },
        close: () => {
          wanted = [];
        },
        get size() {
          return wanted.length;
        },
        keys: () => wanted,
      };
    });
    let feedCb: ((s: FeedStatus) => void) | null = null;
    vi.spyOn(marketWS, "onFeedStatus").mockImplementation((cb) => {
      feedCb = cb;
      return () => {};
    });
    const { unmount } = renderPage();
    expect(wanted.length).toBeGreaterThan(0);
    expect(wanted.length).toBeLessThanOrEqual(200);
    expect(sockets).not.toHaveBeenCalled(); // subscribing never connects by itself
    expect(screen.getByText(/^Live · \d+ (s|min) poll$/)).toBeTruthy();
    expect(pollIntervals.at(-1)?.(3000)).toBe(3000);

    // The proxy feed is up and a tick moves the ATM call.
    const atmIdx = dhan.chain.reduce((b, r, i) => (Math.abs(r.strikePrice - dhan.spotPrice) < Math.abs(dhan.chain[b].strikePrice - dhan.spotPrice) ? i : b), 0);
    const id = 40000 + atmIdx;
    const newLtp = Math.round((dhan.chain[atmIdx].ce.ltp + 7.35) * 100) / 100;
    act(() => feedCb?.({ proxyConnected: true, dhanConnected: true, disconnectCode: null, message: null, zerodhaConnected: false, zerodhaMessage: null, bridgeConnected: false, bridgeMessage: null }));
    act(() => {
      const t: TickData = { type: "full", key: `NSE_FNO:${id}`, securityId: id, exchangeSegment: "NSE_FNO", symbol: "", ltp: newLtp, timestamp: Date.now() };
      listener?.(t);
    });
    await waitFor(() => expect(screen.getByText("Live · ticks")).toBeTruthy());
    const row = document.querySelector(`tr[data-strike="${dhan.chain[atmIdx].strikePrice}"]`);
    expect(row?.querySelector('td[data-side="CE"][data-col="ltp"]')?.textContent).toContain(newLtp.toFixed(2));
    await waitFor(() => expect(pollIntervals.at(-1)?.(3000)).toBe(15_000));

    unmount();
    expect(wanted).toEqual([]);
  });
});
