import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, waitFor } from "@testing-library/react";
import { generateSampleChain, getExpiries, getLotSize } from "@/lib/options";
import { createPaperState, loadPaper, placeOrder, savePaper } from "@/lib/paperTrading";
import { marketWS, type FeedStatus, type TickListener } from "@/lib/websocketClient";
import { installResizeObserver, renderPage } from "@/components/positions/testUtils";

const SPOT = 25_000;
const STRIKE = 25_000;
const expiry = getExpiries("NIFTY", new Date(), 1)[0].date;
const idOf = (i: number) => String(70000 + i);

function chainData(symbol: string, exp: string) {
  const { chain } = generateSampleChain({ symbol, spot: SPOT, expiry: exp, seed: 3 });
  const withIds = chain.map((r, i) => ({ ...r, ce: { ...r.ce, securityId: idOf(i) }, pe: { ...r.pe, securityId: String(80000 + i) } }));
  return { chain: withIds, spotPrice: SPOT, expiries: [], expiry: exp, lotSize: getLotSize(symbol, exp) ?? 1, stepSize: 50, maxPain: SPOT, totalCEOI: 0, totalPEOI: 0, isLive: true, afterHours: false, source: "dhan" as const, cachedAt: null, asOf: Date.now() - 1000, stale: false };
}
const data = chainData("NIFTY", expiry);

vi.mock("@/hooks/useMarketData", () => ({
  useLiveOptionChain: () => ({ data, isLoading: false, isError: false }),
  useAllIndices: () => ({ data: { vix: { value: 13.5, change: 0, changePercent: 0, high: 14, low: 13 } }, isLoading: false }),
}));
vi.mock("@/lib/volatility/api", () => ({ fetchVixHistory: () => Promise.resolve({ data: [], source: "nse", asOf: Date.now(), stale: false }), cachedBhavPoints: () => [] }));

beforeAll(installResizeObserver);
beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("Paper Trading live ticks", () => {
  it("subscribes the open position's contract and marks it from ticks", async () => {
    const idx = data.chain.findIndex((r) => r.strikePrice === STRIKE);
    const leg = data.chain[idx].ce;
    const placed = placeOrder(
      createPaperState(),
      { symbol: "NIFTY", expiry, strike: STRIKE, type: "CE", side: "BUY", lots: 1, lotSize: data.lotSize, orderType: "MARKET" },
      { quote: { bid: leg.bidPrice, ask: leg.askPrice, ltp: leg.ltp, source: "dhan" }, now: new Date(), spots: { NIFTY: SPOT } },
    );
    expect(placed.outcome).toBe("filled");
    savePaper(placed.state);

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

    const { default: Page } = await import("@/pages/PaperTrading");
    renderPage(<Page />, "/paper-trading");
    await waitFor(() => expect(wanted).toEqual([`NSE_FNO:${idOf(idx)}`]));

    const tickLtp = Math.round((leg.ltp + 12.4) * 100) / 100;
    act(() => feedCb?.({ proxyConnected: true, dhanConnected: true, disconnectCode: null, message: null, zerodhaConnected: false, zerodhaMessage: null, bridgeConnected: false, bridgeMessage: null }));
    act(() => listener?.({ type: "full", key: `NSE_FNO:${idOf(idx)}`, securityId: Number(idOf(idx)), exchangeSegment: "NSE_FNO", symbol: "", ltp: tickLtp, timestamp: Date.now() }));
    await waitFor(() => expect(loadPaper()?.positions[0]?.ltp).toBe(tickLtp), { timeout: 4000 });
  });
});
