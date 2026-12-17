import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import { getExpiries, getLotSize } from "@/lib/options";
import { PAPER_KEY, loadPaper, savePaper, unrealisedPnl } from "@/lib/paperTrading";
import { createPosition, getPositions, getSpotPrice, savePositions } from "@/lib/positionStore";
import { installResizeObserver, renderPage } from "@/components/positions/testUtils";
import { signedINR } from "@/components/positions/helpers";
import type { FillResult, TerminalConfig } from "../types";

const toastSuccess = vi.fn();
vi.mock("sonner", async (orig) => {
  const real = await orig<typeof import("sonner")>();
  const toast = Object.assign((...a: unknown[]) => (real.toast as unknown as (...x: unknown[]) => unknown)(...a), real.toast, { success: (...a: unknown[]) => toastSuccess(...a) });
  return { ...real, toast };
});

// A deterministic 1Cliq fill: 2 lots at 101.50, no latency, no random reject.
vi.mock("./fillModel", async (orig) => {
  const real = await orig<typeof import("./fillModel")>();
  return { ...real, simulateFill: (): FillResult => ({ status: "FILLED", lots: 2, price: 101.5, slippage: 0.5, latencyMs: 0 }) };
});

// Position Tracker's chain feed: sample data only, so it never re-marks the CMP away from the ledger's mark.
// Stable objects per key: a fresh object each render would re-report the feed forever.
const feeds = new Map<string, unknown>();
vi.mock("@/hooks/useMarketData", () => ({
  useLiveOptionChain: (symbol: string, expiry?: string) => {
    const k = `${symbol}|${expiry}`;
    if (!feeds.has(k)) {
      feeds.set(k, {
        data: { chain: [], spotPrice: 25_000, expiries: [], expiry, lotSize: 1, stepSize: 50, maxPain: 0, totalCEOI: 0, totalPEOI: 0, isLive: false, afterHours: false, source: "sample", cachedAt: null, asOf: Date.now(), stale: true },
        isLoading: false,
        isError: false,
      });
    }
    return feeds.get(k);
  },
}));
vi.mock("@/lib/volatility/api", () => ({ fetchDailyBars: () => Promise.reject(new Error("offline")) }));

beforeAll(installResizeObserver);
beforeEach(() => {
  localStorage.clear();
  toastSuccess.mockReset();
});

const expiry = () => getExpiries("NIFTY", new Date(), 2)[1].date;

function config(exp: string): TerminalConfig {
  return {
    exchange: "NSE", segment: "OPTIONS", symbol: "NIFTY", expiry: exp, callStrike: 25000, putStrike: 25000, lots: 2,
    productType: "INTRADAY", orderVariant: "MARKET", protectionPct: 1, slEnabled: false, slValue: 0, slUnit: "PREMIUM",
    targetEnabled: false, targetValue: 0, targetUnit: "PREMIUM",
  };
}

describe("1Cliq paper fills go to the one paper ledger", () => {
  it("a 1Cliq paper fill shows the same P&L in 1Cliq, Paper Trading and Position Tracker", async () => {
    const exp = expiry();
    const { useQuickOrder } = await import("../hooks/useQuickOrder");
    const quote = { ltp: 101, open: null, high: null, low: null, prevClose: null, change: null, changePercent: null, ageMs: 0, bid: 100.95, ask: 101.05 };
    const { result } = renderHook(() => useQuickOrder({ config: config(exp), mode: "PAPER", securityIdFor: () => "1", quoteFor: () => quote, spot: 25_000 }));
    await act(async () => {
      await result.current.execute("CE", "BUY");
    });
    expect(result.current.latestMessage?.tone).toBe("success");

    // Booked in the paper account with origin "1cliq"; nothing written to the manual Positions store.
    expect(getPositions()).toHaveLength(0);
    const s0 = loadPaper();
    expect(s0?.positions).toHaveLength(1);
    expect(s0?.trades[0].origin).toBe("1cliq");
    expect(s0?.orders[0].origin).toBe("1cliq");
    expect(s0?.positions[0].avgPrice).toBe(101.5);

    // Paper Trading marks the position (its tick writes ltp): 120.
    savePaper({ ...s0!, positions: s0!.positions.map((p) => ({ ...p, ltp: 120 })) });
    const lot = getLotSize("NIFTY", exp) ?? 1;
    const expected = (120 - 101.5) * 2 * lot;

    // Paper Trading's unrealised P&L.
    expect(unrealisedPnl(loadPaper()!.positions)).toBeCloseTo(expected, 6);
    // 1Cliq's grid MTM (sum of row P&L).
    const { loadOneCliqPaperPositions } = await import("./paperLedger");
    expect(loadOneCliqPaperPositions().reduce((a, p) => a + p.pnl, 0)).toBe(Math.round(expected));
    // Position Tracker → Paper shows the same gross P&L; Tracked stays empty.
    const { default: Page } = await import("@/pages/PositionTracker");
    renderPage(<Page />, "/positions?account=paper");
    await waitFor(() => expect(screen.getAllByText(signedINR(expected)).length).toBeGreaterThan(0));
  });

  it("closing from 1Cliq squares off in the paper account and leaves manual positions alone", async () => {
    const exp = expiry();
    const manual = createPosition({ symbol: "NIFTY", type: "PE", action: "BUY", strike: 24000, entryPrice: 50, expiry: exp, lots: 1 });
    savePositions([manual]);
    const { recordOneCliqFill, loadOneCliqPaperPositions } = await import("./paperLedger");
    const { useTerminalActions } = await import("../hooks/useTerminalActions");
    expect(recordOneCliqFill({ symbol: "NIFTY", expiry: exp, strike: 25000, optionType: "CE", side: "BUY", lots: 1, lotSize: getLotSize("NIFTY", exp), price: 100 }).ok).toBe(true);
    const pushMessage = vi.fn();
    const { result } = renderHook(() =>
      useTerminalActions({
        config: config(exp), expiries: [], armState: "SAFE", mode: "PAPER", fire: async () => {}, stepStrike: () => {}, stepLots: () => {},
        setLotPreset: () => {}, update: () => {}, refreshPositions: () => {}, pushMessage, arm: () => {}, disarm: () => {}, showHelp: () => {},
      }),
    );
    act(() => result.current.closeAll());
    expect(pushMessage).toHaveBeenLastCalledWith("success", "Closed 1 paper position (shorts first).");
    expect(loadOneCliqPaperPositions()).toHaveLength(0);
    expect(loadPaper()?.trades.map((t) => t.origin)).toEqual(["1cliq", "1cliq"]);
    expect(getPositions().map((p) => p.id)).toEqual([manual.id]);
  });

  it("rejects a 1Cliq fill the paper account will not take and books nothing", async () => {
    const { recordOneCliqFill } = await import("./paperLedger");
    const res = recordOneCliqFill({ symbol: "NIFTY", expiry: expiry(), strike: 25000, optionType: "CE", side: "BUY", lots: 1, lotSize: undefined, price: 100 });
    expect(res.ok).toBe(false);
    expect(localStorage.getItem(PAPER_KEY)).toBeNull();
  });
});

describe("one-time migration of 1Cliq rows from Positions", () => {
  it("moves 1Cliq rows into the paper ledger at their entry price once and only once", async () => {
    const exp = expiry();
    const manual = createPosition({ symbol: "NIFTY", type: "CE", action: "BUY", strike: 25000, entryPrice: 80, expiry: exp, lots: 1 });
    const a = createPosition({ symbol: "NIFTY", type: "CE", action: "BUY", strike: 25100, entryPrice: 90.5, expiry: exp, lots: 2, origin: "1cliq" });
    const b = createPosition({ symbol: "NIFTY", type: "PE", action: "SELL", strike: 24900, entryPrice: 70, expiry: exp, lots: 1, origin: "1cliq" });
    savePositions([manual, a, b]);

    const { useOneCliqMigration } = await import("../hooks/useOneCliqMigration");
    const { migrateOneCliqPositions, ONE_CLIQ_MIGRATION_KEY } = await import("./paperLedger");
    const first = renderHook(() => useOneCliqMigration());
    expect(first.result.current).toEqual({ moved: 2, skipped: 0 });
    expect(toastSuccess).toHaveBeenCalledTimes(1);
    expect(toastSuccess.mock.calls[0][0]).toBe("Moved 2 1Cliq paper positions to your paper account");

    expect(getPositions().map((p) => p.id)).toEqual([manual.id]);
    const s1 = loadPaper()!;
    expect(s1.positions.map((p) => [p.strike, p.netLots, p.avgPrice]).sort()).toEqual([[24900, -1, 70], [25100, 2, 90.5]]);
    expect(s1.orders.every((o) => o.origin === "1cliq")).toBe(true);

    // Second run (another page mounts): nothing moves, no toast.
    const second = renderHook(() => useOneCliqMigration());
    expect(second.result.current).toEqual({ moved: 0, skipped: 0 });
    expect(toastSuccess).toHaveBeenCalledTimes(1);
    expect(loadPaper()!.orders).toHaveLength(2);

    // Even if the done flag is lost and a stale copy of a moved row comes back, it is not booked twice.
    localStorage.removeItem(ONE_CLIQ_MIGRATION_KEY);
    savePositions([manual, a]);
    expect(migrateOneCliqPositions()).toEqual({ moved: 0, skipped: 0 });
    expect(loadPaper()!.orders).toHaveLength(2);
    expect(loadPaper()!.positions.find((p) => p.strike === 25100)?.netLots).toBe(2);
    expect(getPositions().map((p) => p.id)).toEqual([manual.id]);
  });

  it("leaves rows it cannot book (no expiry) in Positions and never touches untagged rows", async () => {
    const manual = createPosition({ symbol: "NIFTY", type: "CE", action: "BUY", strike: 25000, entryPrice: 80, expiry: expiry(), lots: 1 });
    const bad = createPosition({ symbol: "NIFTY", type: "CE", action: "BUY", strike: 25100, entryPrice: 90, lots: 1, origin: "1cliq" });
    savePositions([manual, bad]);
    const { migrateOneCliqPositions } = await import("./paperLedger");
    expect(migrateOneCliqPositions()).toEqual({ moved: 0, skipped: 1 });
    expect(getPositions().map((p) => p.id)).toEqual([manual.id, bad.id]);
    expect(localStorage.getItem(PAPER_KEY)).toBeNull();
  });

  it("keeps the origin tag through storage and import validation", () => {
    const p = createPosition({ symbol: "NIFTY", type: "CE", action: "BUY", strike: 25000, entryPrice: 1, expiry: expiry(), origin: "1cliq" });
    savePositions([p, { ...p, id: "x", origin: "bogus" as never }]);
    expect(getPositions().map((x) => x.origin)).toEqual(["1cliq", undefined]);
  });
});

describe("unknown symbols have no reference spot", () => {
  it("getSpotPrice returns NaN (no 2500 default) and the Greeks table renders —", async () => {
    expect(getSpotPrice("NOSUCHSTOCK")).toBeNaN();
    expect(getSpotPrice("NIFTY")).toBeGreaterThan(0);
    const { summarisePortfolio, livePosition } = await import("@/components/positions/analytics");
    const { UnderlyingGreeksTable } = await import("@/components/positions/PortfolioGreeks");
    const now = new Date();
    const p = createPosition({ symbol: "NOSUCHSTOCK", type: "CE", action: "BUY", strike: 100, entryPrice: 5, expiry: expiry(), lots: 1, lotSize: 100 });
    const spot = getSpotPrice(p.symbol);
    const live = { [p.id]: livePosition(p, { spot, now, r: 0.065 }) };
    const summary = summarisePortfolio([p], live, { spots: { [p.symbol]: spot }, betas: {}, niftySpot: NaN, niftyLot: 65, now });
    const { TooltipProvider } = await import("@/components/ui/tooltip");
    render(
      <TooltipProvider>
        <UnderlyingGreeksTable summary={summary} betas={{}} spotSources={{}} />
      </TooltipProvider>,
    );
    const row = screen.getByText("NOSUCHSTOCK").closest("tr");
    expect(row?.textContent).toContain("—");
    expect(row?.textContent).not.toContain("2,500");
  });
});
