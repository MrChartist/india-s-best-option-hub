import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { generateSampleChain, getExpiries, getLotSize } from "@/lib/options";

const SPOTS: Record<string, number> = { NIFTY: 25_000, BANKNIFTY: 56_000, SENSEX: 82_000 };

function sampleData(symbol: string) {
  const spot = SPOTS[symbol] ?? 2_500;
  const expiry = getExpiries(symbol, new Date(), 1)[0]?.date ?? "2026-10-20";
  const { chain } = generateSampleChain({ symbol, spot, expiry });
  return {
    chain,
    spotPrice: spot,
    expiries: [],
    expiry,
    lotSize: getLotSize(symbol, expiry) ?? 1,
    stepSize: 50,
    maxPain: spot,
    totalCEOI: 0,
    totalPEOI: 0,
    isLive: false,
    afterHours: false,
    source: "sample" as const,
    cachedAt: null,
    asOf: Date.now(),
    stale: true,
    reason: "Proxy offline",
  };
}

const cache = new Map<string, ReturnType<typeof sampleData>>();
vi.mock("@/hooks/useMarketData", () => ({
  useLiveOptionChain: (symbol: string) => {
    if (!cache.has(symbol)) cache.set(symbol, sampleData(symbol));
    return { data: cache.get(symbol), isLoading: false };
  },
}));

vi.mock("@/lib/api/proxyClient", () => ({
  proxyGet: vi.fn(async () => ({
    data: null,
    meta: { source: "cache", asOf: Date.now(), stale: true, reason: "offline" },
  })),
}));

vi.mock("@/lib/snapshotStore", async (orig) => {
  const actual = await orig<typeof import("@/lib/snapshotStore")>();
  return {
    ...actual,
    getLatestSnapshots: vi.fn(async () => []),
    getSnapshots: vi.fn(async () => []),
    getDailyStats: vi.fn(async () => []),
    recordSnapshot: vi.fn(async () => undefined),
  };
});

beforeAll(() => {
  class RO {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= RO;
});

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <MemoryRouter>{ui}</MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

describe("Flow page", () => {
  it("labels derived and sample data and fills the tape from a simulated session", async () => {
    const { default: Flow } = await import("@/pages/Flow");
    wrap(<Flow />);
    // How prints are derived lives in the header's ⓘ.
    expect(screen.queryByText(/NSE does not publish trade-level data/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "About Options flow" }));
    expect(await screen.findByText(/NSE does not publish trade-level data/)).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    // One page-level source label (the global SampleBanner covers the proxy state); no duplicate alert banner.
    await waitFor(() => expect(screen.getAllByText("Sample data").length).toBeGreaterThan(0));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText(/prints? of|print[s]? · newest first/).length).toBeGreaterThan(0));
    // Tape rows link to the contract page and to the option chain at that strike.
    const chainLinks = screen.getAllByRole("link", { name: /in the option chain/ });
    expect(chainLinks[0].getAttribute("href")).toMatch(
      /^\/option-chain\?symbol=[A-Z]+&expiry=\d{4}-\d{2}-\d{2}&strike=\d+/,
    );
    expect(
      screen
        .getAllByRole("link", { name: /Contract details|CE|PE/ })
        .some((a) => /^\/contract\//.test(a.getAttribute("href") ?? "")),
    ).toBe(true);
    expect(screen.getByText(/Not investment advice/)).toBeInTheDocument();
  });
});

describe("AlertSystem", () => {
  it("works with zero props, adds an idea as a rule and persists it", async () => {
    localStorage.clear();
    const { default: AlertSystem } = await import("@/components/AlertSystem");
    wrap(<AlertSystem />);
    fireEvent.click(screen.getByRole("button", { name: /Alerts, 0 active/ }));
    const dialog = await screen.findByRole("dialog");
    // The disclaimer is shown once for the whole ideas list, not on every card.
    expect(within(dialog).getAllByText(/Educational, not advice/)).toHaveLength(1);
    fireEvent.click(within(dialog).getByRole("button", { name: /Add rule: NIFTY PCR \(OI\) crosses 1.00/ }));
    await waitFor(() => expect(JSON.parse(localStorage.getItem("mc_alert_rules_v1") ?? "[]")).toHaveLength(1));
    expect(within(dialog).getByText("1 active")).toBeInTheDocument();
    // No VIX-derived PCR anywhere.
    expect(dialog.textContent).not.toMatch(/VIX/);
  });
});

describe("Flow on a phone", () => {
  const width = window.innerWidth;
  beforeEach(() => {
    window.innerWidth = 390;
  });
  afterEach(() => {
    window.innerWidth = width;
  });

  it("keeps the filters behind one button, so trades start under the headline", async () => {
    const { default: Flow } = await import("@/pages/Flow");
    wrap(<Flow />);
    expect(await screen.findByRole("combobox", { name: "View" })).toBeInTheDocument();
    const before = screen.getAllByRole("combobox").length;
    expect(before).toBeLessThanOrEqual(2);
    fireEvent.click(screen.getByRole("button", { name: /filter/i }));
    const sheet = await screen.findByRole("dialog");
    for (const name of ["Minimum premium", "Expiry"]) expect(within(sheet).getByRole("combobox", { name })).toBeInTheDocument();
    expect(within(sheet).getAllByRole("radio").length).toBeGreaterThan(6);
  });
});
