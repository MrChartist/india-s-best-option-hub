import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { formatDateIST, generateSampleChain, getExpiries, istDateString, type OHLC } from "@/lib/options";
import { staticEvents } from "@/lib/events";

const ctl = vi.hoisted(() => ({ source: "sample" as "sample" | "nse", bars: null as OHLC[] | null }));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as unknown as { ResizeObserver: typeof ResizeObserverStub }).ResizeObserver ??= ResizeObserverStub;

const SPOT = 25000;
const today = istDateString();
const expiries = getExpiries("NIFTY", new Date(), 4).map((e) => e.date).filter((d) => d > today);
const chains = new Map(expiries.map((e, i) => [e, generateSampleChain({ symbol: "NIFTY", spot: SPOT, expiry: e, atmIv: 0.13 + i * 0.005, seed: i + 1 }).chain]));
const expiryList = expiries.map((e) => ({ label: formatDateIST(e), value: e, daysToExpiry: 3 }));

function chainData(expiry?: string) {
  const exp = expiry && chains.has(expiry) ? expiry : expiries[0];
  return {
    chain: chains.get(exp)!,
    spotPrice: SPOT,
    expiries: expiryList,
    expiry: exp,
    lotSize: 65,
    stepSize: 50,
    maxPain: SPOT,
    totalCEOI: 0,
    totalPEOI: 0,
    isLive: ctl.source !== "sample",
    afterHours: false,
    source: ctl.source,
    cachedAt: null,
    asOf: Date.now(),
    stale: ctl.source === "sample",
    reason: ctl.source === "sample" ? "Proxy offline" : undefined,
  };
}
const chainCache = new Map<string, ReturnType<typeof chainData>>();
const stableChain = (expiry?: string) => {
  const key = `${expiry}|${ctl.source}`;
  if (!chainCache.has(key)) chainCache.set(key, chainData(expiry));
  return chainCache.get(key)!;
};
const multiCache = new Map<string, unknown>();
const multiFor = (symbol: string) => {
  const key = `${symbol}|${ctl.source}`;
  if (!multiCache.has(key)) {
    multiCache.set(key, {
      symbol,
      spot: SPOT,
      expiries: expiries.slice(0, 3).map((expiry) => ({ expiry, chain: chains.get(expiry)! })),
      isLive: ctl.source !== "sample",
      source: ctl.source,
      asOf: Date.now(),
      stale: ctl.source === "sample",
    });
  }
  return multiCache.get(key);
};

vi.mock("@/hooks/useMarketData", () => ({
  useLiveOptionChain: (_s: string, expiry?: string) => ({ data: stableChain(expiry), isLoading: false }),
  useChainMulti: (symbol: string) => ({ data: symbol ? multiFor(symbol) : undefined, isLoading: false, isError: false, isFetching: false, refetch: vi.fn() }),
  useAllIndices: () => ({ data: { vix: null }, isLoading: false }),
}));

vi.mock("@/lib/volatility/api", () => ({
  fetchVixHistory: vi.fn(async () => ({ data: [], source: "cache", asOf: 0, stale: true, reason: "offline" })),
  loadDailyStats: vi.fn(async () => []),
  cachedBhavPoints: vi.fn(() => []),
  cachedBhavEntries: vi.fn(() => []),
  dailySnapshotAtm: vi.fn(async () => ({})),
  fetchDailyBars: vi.fn(async () => {
    if (ctl.bars) return ctl.bars;
    throw new Error("offline");
  }),
  fetchBhavcopyChains: vi.fn(async () => null),
  cacheBhavIv: vi.fn(),
  backfillBhavcopyIv: vi.fn(async () => ({ done: 0, total: 0, added: 0, failed: 0 })),
}));

vi.mock("@/components/events/useEvents", () => ({
  useEvents: ({ from, to }: { from: string; to: string }) => ({
    events: staticEvents({ from, to }),
    corporate: { mode: "sample", events: [], asOf: null, stale: false, reason: "Proxy offline", coverage: null },
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));

import Ideas from "@/pages/Ideas";
import { __resetIdeasSettingsCache, IDEAS_STORAGE_KEY } from "@/lib/ideas";
import { PINS_KEY } from "@/lib/strategyLab/compare";
import { parseLegsParam } from "@/components/strategy/strategyState";

let location = "";
function Probe() {
  const l = useLocation();
  location = l.pathname + l.search;
  return null;
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <MemoryRouter initialEntries={["/ideas"]}>
          <Routes>
            <Route path="/ideas" element={<Ideas />} />
            <Route path="*" element={<p>Builder</p>} />
          </Routes>
          <Probe />
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

function trendingBars(n = 80, drift = 0.006): OHLC[] {
  const out: OHLC[] = [];
  let p = 24000;
  for (let i = 0; i < n; i++) {
    p *= 1 + drift + (i % 2 ? -0.003 : 0.003);
    out.push({ t: Date.UTC(2026, 6, 1) + i * 86_400_000, o: p, h: p * 1.004, l: p * 0.996, c: p });
  }
  return out;
}

function setWidth(w: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
  window.dispatchEvent(new Event("resize"));
}

describe("Ideas page", () => {
  beforeEach(() => {
    ctl.source = "sample";
    ctl.bars = null;
    window.localStorage.removeItem(IDEAS_STORAGE_KEY);
    window.localStorage.removeItem(PINS_KEY);
    __resetIdeasSettingsCache();
    setWidth(1280);
  });

  it("renders the market read, up to five idea cards and the disclaimer on desktop", async () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Ideas" })).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent("Ideas are rule-based, for education; not advice.");
    expect(await screen.findByRole("heading", { name: "Market read" })).toBeInTheDocument();
    // The headline always shows; the seven signal tiles sit behind a remembered toggle (open by
    // default only while a signal is missing, since its tile says why rules were skipped).
    expect(screen.getByTestId("regime-headline")).toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: /(Show|Hide) signals/ });
    if (toggle.getAttribute("aria-expanded") === "false") fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByTestId("signal-tile")).toHaveLength(7);
    fireEvent.click(toggle);
    expect(screen.queryAllByTestId("signal-tile")).toHaveLength(0);
    fireEvent.click(toggle);
    for (const tile of screen.getAllByTestId("signal-tile")) expect(tile).toHaveTextContent(/Source: /);
    const cards = await screen.findAllByTestId("idea-card");
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.length).toBeLessThanOrEqual(5);
    const first = within(cards[0]);
    expect(first.getByText(/Why now:/)).toBeInTheDocument();
    expect(first.getByText(/What would make this wrong:/)).toBeInTheDocument();
    expect(first.getByText("Max profit")).toBeInTheDocument();
    expect(first.getByText("Margin (approx.)")).toBeInTheDocument();
    expect(first.getByRole("img", { name: /Payoff at expiry/ })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/NaN|Infinity/);
  });

  it("shows exactly one Sample tag in sample mode and labels the ideas as sample-based", async () => {
    renderPage();
    await screen.findAllByTestId("idea-card");
    expect(screen.getAllByText("Sample data")).toHaveLength(1);
    expect(screen.getByRole("heading", { name: /Top ideas · sample-based/ })).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent(/sample-based/);
  });

  it("opens an idea in the Strategy builder with its legs", async () => {
    renderPage();
    const cards = await screen.findAllByTestId("idea-card");
    const link = within(cards[0]).getByRole("link", { name: /Open in Strategy builder/ });
    const href = link.getAttribute("href")!;
    expect(href).toMatch(/^\/strategy-builder\?legs=/);
    const legs = parseLegsParam(new URL(href, "https://x.in").searchParams.get("legs"), () => 65);
    expect(legs.length).toBeGreaterThan(0);
    expect(legs[0].symbol).toBe("NIFTY");
    fireEvent.click(link);
    expect(location.startsWith("/strategy-builder?legs=")).toBe(true);
  });

  it("adds an idea to compare", async () => {
    renderPage();
    const cards = await screen.findAllByTestId("idea-card");
    fireEvent.click(within(cards[0]).getByRole("button", { name: /Add to compare/ }));
    const pins = JSON.parse(window.localStorage.getItem(PINS_KEY) ?? "[]");
    expect(pins).toHaveLength(1);
    expect(pins[0].name).toMatch(/\(sample\)$/);
  });

  it("persists the defined-risk preference", async () => {
    renderPage();
    await screen.findAllByTestId("idea-card");
    const sw = screen.getByRole("switch", { name: /Defined risk only/ });
    expect(sw).toHaveAttribute("aria-checked", "true");
    fireEvent.click(sw);
    expect(JSON.parse(window.localStorage.getItem(IDEAS_STORAGE_KEY) ?? "{}").definedRiskOnly).toBe(false);
  });

  it("stacks cards with 44 px controls at 375 px", async () => {
    setWidth(375);
    renderPage();
    const cards = await screen.findAllByTestId("idea-card");
    const grid = cards[0].parentElement!;
    expect(grid.className).toMatch(/(^|\s)grid-cols-1(\s|$)/);
    for (const card of cards) {
      for (const el of [within(card).getByRole("link", { name: /Open in Strategy builder/ }), within(card).getByRole("button", { name: /Add to compare/ })]) {
        expect(el.className).toMatch(/(^|\s)h-11(\s|$)/);
      }
    }
    expect(screen.getByRole("combobox", { name: "Expiry" }).className).toMatch(/(^|\s)h-11(\s|$)/);
    expect(screen.getByRole("combobox", { name: "Max margin per idea" }).className).toMatch(/(^|\s)h-11(\s|$)/);
    expect(screen.getByRole("switch", { name: /Defined risk only/ }).closest("label")!.className).toMatch(/(^|\s)h-11(\s|$)/);
  });

  it("skips IV rules on a live chain without IV history, says why, and still offers trend ideas", async () => {
    ctl.source = "nse";
    ctl.bars = trendingBars();
    renderPage();
    expect((await screen.findAllByText(/IV rank needs at least 20 days of IV history; 0 days are available/)).length).toBeGreaterThan(0);
    expect(screen.queryByText("Sample data")).toBeNull();
    const cards = await screen.findAllByTestId("idea-card");
    expect(cards.map((c) => within(c).getByRole("heading", { level: 3 }).textContent)).toEqual(expect.arrayContaining(["Bull call spread"]));
    const toggle = screen.getByRole("button", { name: /How these ideas were chosen/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    const skipped = screen.getByRole("heading", { name: "Rules skipped" }).nextElementSibling!;
    expect(skipped.textContent).toMatch(/High IV and a range: sell premium\. IV rank unavailable: IV rank needs at least 20 days/);
  });
});
