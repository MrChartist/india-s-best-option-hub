import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { addTradingDays, generateSampleChain, istDateString } from "@/lib/options";
import type { OptionChainHookData } from "@/hooks/useMarketData";
import { AppSampleContext } from "@/lib/marketData/useAppSample";
import { buildHeatmapModel, heatAlpha } from "./heatmapModel";

const SPOT = 25012.4;
const EXP1 = addTradingDays(istDateString(), 3);
const EXP2 = addTradingDays(istDateString(), 8);
const c1 = generateSampleChain({ symbol: "NIFTY", spot: SPOT, expiry: EXP1, seed: 5, strikes: 41 }).chain;
const c2 = generateSampleChain({ symbol: "NIFTY", spot: SPOT, expiry: EXP2, seed: 9, strikes: 51 }).chain;

const hookData: OptionChainHookData = {
  chain: c1,
  spotPrice: SPOT,
  expiries: [{ label: EXP1, value: EXP1, daysToExpiry: 3 }],
  expiry: EXP1,
  lotSize: 65,
  stepSize: 50,
  maxPain: 25000,
  totalCEOI: 0,
  totalPEOI: 0,
  isLive: false,
  afterHours: false,
  source: "sample",
  cachedAt: null,
  asOf: Date.now(),
  stale: true,
  reason: "Proxy offline",
};

// One stable result, as React Query's structural sharing gives: ChainMultiGate reports it upward.
const multiResult = {
  data: {
    symbol: "NIFTY",
    spot: SPOT,
    expiries: [
      { expiry: EXP1, chain: c1 },
      { expiry: EXP2, chain: c2 },
    ],
    isLive: false,
    source: "sample",
    asOf: Date.now(),
    stale: true,
  },
  isLoading: false,
  isError: false,
  refetch: () => undefined,
  isFetching: false,
};
const useChainMultiMock = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/useMarketData", () => ({
  useLiveOptionChain: () => ({ data: hookData, isLoading: false, isError: false, refetch: vi.fn(), isFetching: false }),
  useChainMulti: (...args: unknown[]) => {
    useChainMultiMock(...args);
    return multiResult;
  },
  useAllIndices: () => ({ data: { vix: { value: 13.4, change: 0.6, changePercent: 4.7, high: 13.6, low: 12.8 } } }),
}));

// Recharts needs a measured container; jsdom has none.
vi.mock("recharts", async (orig) => {
  const mod = await orig<typeof import("recharts")>();
  return {
    ...mod,
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
      <div style={{ width: 800, height: 300 }}>{children}</div>
    ),
  };
});

import GammaExposure from "@/pages/GammaExposure";
import GammaLevelsCard from "./GammaLevelsCard";

beforeEach(() => {
  localStorage.removeItem("mc_gex_convention");
  useChainMultiMock.mockClear();
});

function renderWithShell(ui: React.ReactElement, path = "/gex") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <TooltipProvider>{ui}</TooltipProvider>
    </MemoryRouter>,
  );
}

describe("heatmap model", () => {
  it("merges expiries, windows strikes and marks walls", () => {
    const m = buildHeatmapModel(
      [
        { expiry: EXP1, chain: c1, lotSize: 65 },
        { expiry: EXP2, chain: c2, lotSize: 65 },
      ],
      SPOT,
      "gex",
      { convention: "sellerShortBoth", oiUnit: "contracts", window: 10 },
    );
    expect(m.expiries).toEqual([EXP1, EXP2]);
    expect(m.strikes).toHaveLength(21);
    expect(m.values[0]).toHaveLength(2);
    expect(m.maxAbs).toBeGreaterThan(0);
    // Walls are listed strikes near spot (the exact strike depends on the sample OI shape).
    const listed = new Set(c1.map((r) => r.strikePrice));
    for (const w of [m.markers[0].callWall, m.markers[0].putWall]) {
      expect(listed.has(w)).toBe(true);
      expect(Math.abs(w - SPOT) / SPOT).toBeLessThan(0.1);
    }
    expect(heatAlpha(m.maxAbs, m.maxAbs)).toBeCloseTo(0.5);
    expect(heatAlpha(NaN, 1)).toBe(0);
  });
});

describe("GammaExposure page", () => {
  it("renders levels, sample badge, convention toggle and disclaimer", () => {
    renderWithShell(<GammaExposure />);
    expect(screen.getByRole("heading", { level: 1, name: /gamma exposure/i })).toBeInTheDocument();
    expect(screen.getAllByText("Sample data").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Call wall").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Max pain").length).toBeGreaterThan(0);
    // India default: seller view, so the flip shown is labelled as the dealer model.
    expect(screen.getAllByText(/Flip \(dealer model\)/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Not investment advice/).length).toBeGreaterThan(0);
    expect(screen.getByText(/India VIX/i)).toBeInTheDocument();
  });

  it("switches to the dealer model and to all expiries", () => {
    renderWithShell(<GammaExposure />);
    fireEvent.click(screen.getByRole("radio", { name: "Dealer model (US)" }));
    expect(screen.getAllByText("Gamma flip").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("radio", { name: /All expiries/ }));
    expect(screen.getByText(/2 expiries/)).toBeInTheDocument();
    const region = screen.getByRole("region", { name: /heatmap/i });
    expect(within(region).getAllByText("CW").length).toBeGreaterThan(0);
  });

  it("fetches all expiries only in All expiries mode", () => {
    renderWithShell(<GammaExposure />);
    // Nearest mode (default): no multi-expiry query is mounted, so nothing polls the proxy for it.
    expect(useChainMultiMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("radio", { name: /All expiries/ }));
    expect(useChainMultiMock).toHaveBeenCalledWith("NIFTY", "all");
    fireEvent.click(screen.getByRole("radio", { name: /Nearest expiry/ }));
    useChainMultiMock.mockClear();
    fireEvent.click(screen.getByRole("radio", { name: "Dealer model (US)" })); // any re-render
    expect(useChainMultiMock).not.toHaveBeenCalled();
  });
});

describe("GammaExposure session cards", () => {
  it("shows levels through the session and hedging pressure, with one Sample tag (the page's) and derived labels", async () => {
    renderWithShell(<GammaExposure />);
    expect(await screen.findByText("Levels through the session")).toBeInTheDocument();
    expect(screen.getByText(/Hedging pressure · NIFTY/)).toBeInTheDocument();
    expect(screen.getByText("Derived estimate")).toBeInTheDocument();
    expect(screen.getByText(/Changed since open/)).toBeInTheDocument();
    // The page header names sample data once; the session cards do not repeat it (DESIGN.md).
    expect(screen.getAllByText("Sample data")).toHaveLength(1);
  });
});

describe("GammaLevelsCard", () => {
  it("renders the embeddable card with a link to the page", () => {
    localStorage.removeItem("mc_gex_convention");
    renderWithShell(<GammaLevelsCard symbol="nifty" />, "/");
    expect(screen.getByText(/Gamma levels · NIFTY/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open GEX/ })).toHaveAttribute("href", "/gex?symbol=NIFTY");
    expect(screen.getByText("Put wall")).toBeInTheDocument();
  });

  it("follows the page's stored convention and only shows a regime in the dealer model", () => {
    localStorage.removeItem("mc_gex_convention");
    renderWithShell(
      <>
        <GammaExposure />
        <GammaLevelsCard symbol="NIFTY" />
      </>,
    );
    // Seller view (India default): no damped / amplified badge, the construction note instead.
    expect(screen.getAllByText("Seller view (India)").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Writers short gamma at all levels \(by construction\)/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Short gamma · amplified|Long gamma · damped/)).not.toBeInTheDocument();
    // Switching on the page updates the card through the shared preference.
    fireEvent.click(screen.getByRole("radio", { name: "Dealer model (US)" }));
    expect(localStorage.getItem("mc_gex_convention")).toBe("dealerLongCallShortPut");
    expect(screen.getAllByText("Dealer model (US)").length).toBeGreaterThan(1);
    expect(screen.queryByText(/by construction/)).not.toBeInTheDocument();
    expect(screen.getAllByText(/Long gamma · damped|Short gamma · amplified|Near flat gamma/).length).toBeGreaterThan(
      0,
    );
    localStorage.removeItem("mc_gex_convention");
  });
});

describe("Gamma exposure on a phone", () => {
  const width = window.innerWidth;
  beforeEach(() => {
    window.innerWidth = 390;
  });
  afterEach(() => {
    window.innerWidth = width;
  });

  it("keeps symbol and scope in one row and the convention in the settings sheet", async () => {
    const { default: GammaExposure } = await import("@/pages/GammaExposure");
    renderWithShell(
      <AppSampleContext.Provider value={true}>
        <GammaExposure />
      </AppSampleContext.Provider>,
    );
    expect(screen.getByRole("combobox", { name: "Underlying" })).toBeInTheDocument();
    // The toolbar already says sample data, so the page does not repeat it.
    expect(screen.queryByText(/^Sample data$/)).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /settings/i }));
    expect(within(await screen.findByRole("dialog")).getByRole("button", { name: "Done" })).toBeInTheDocument();
  });
});
