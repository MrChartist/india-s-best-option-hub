import { choose } from "@/test/choose";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement, ReactNode } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";

const mode = vi.hoisted(() => ({ offline: false, pcr: 0.95, crashLinks: false }));
const now = Date.now();
const chainRows = [
  { strikePrice: 25000, ce: { ltp: 180, oi: 50_000, oiChange: 1_000, volume: 1, iv: 13, delta: 0.5, gamma: 0, theta: 0, vega: 0, bidPrice: 0, askPrice: 0 }, pe: { ltp: 80, oi: 90_000, oiChange: 2_000, volume: 1, iv: 13, delta: -0.5, gamma: 0, theta: 0, vega: 0, bidPrice: 0, askPrice: 0 } },
  { strikePrice: 25200, ce: { ltp: 70, oi: 120_000, oiChange: 3_000, volume: 1, iv: 13, delta: 0.3, gamma: 0, theta: 0, vega: 0, bidPrice: 0, askPrice: 0 }, pe: { ltp: 170, oi: 30_000, oiChange: 500, volume: 1, iv: 13, delta: -0.7, gamma: 0, theta: 0, vega: 0, bidPrice: 0, askPrice: 0 } },
];
const indices = [
  { name: "NIFTY 50", symbol: "NIFTY", ltp: 25100.5, change: 120.25, changePercent: 0.48, open: 25000, high: 25150, low: 24950, prevClose: 24980.25 },
  { name: "NIFTY BANK", symbol: "BANKNIFTY", ltp: 56000, change: -200, changePercent: -0.36, open: 56200, high: 56300, low: 55900, prevClose: 56200 },
];
const stocks = [
  { symbol: "RELIANCE", ltp: 1400, change: 10, changePercent: 0.72, open: 1390, high: 1405, low: 1388, previousClose: 1390, volume: 23_000_000, openInterest: 120_000_000, oiChange: 1_500_000, sector: "Energy" },
  { symbol: "INFY", ltp: 1500, change: -15, changePercent: -0.99, open: 1515, high: 1520, low: 1495, previousClose: 1515, volume: 5_000_000, openInterest: 40_000_000, oiChange: -200_000, sector: "IT" },
];

vi.mock("@/hooks/useMarketData", () => ({
  useLiveIndices: () =>
    mode.offline
      ? { data: { data: [], isLive: false, source: "none", asOf: now, stale: true, reason: "Proxy offline" }, isLoading: false, source: "none", asOf: now, stale: true }
      : { data: { data: indices, isLive: true, source: "nse", asOf: now, stale: false }, isLoading: false, source: "nse", asOf: now, stale: false },
  useMarketStatus: () => ({ data: mode.offline ? undefined : { giftNifty: { lastPrice: 25180, change: 40, changePercent: 0.16 }, indicativeNifty: { value: 25100 } } }),
  useAllIndices: () =>
    mode.offline
      ? { data: { vix: null, sectors: [], advances: 0, declines: 0, unchanged: 0, isLive: false, source: "none", asOf: now, stale: true, reason: "Proxy offline" }, isLoading: false, source: "none", asOf: now, stale: true }
      : { data: { vix: { value: 13.2, change: -0.2, changePercent: -1.5, high: 13.6, low: 12.9 }, sectors: [{ name: "IT", fullName: "NIFTY IT", change: -0.8, ltp: 1 }, { name: "Bank", fullName: "NIFTY BANK", change: 0.4, ltp: 1 }], advances: 30, declines: 20, unchanged: 0, isLive: true, source: "nse", asOf: now, stale: false }, isLoading: false, source: "nse", asOf: now, stale: false },
  useFnOStocks: () => ({
    data: mode.offline
      ? { gainers: [], losers: [], mostActive: [], allStocks: [], isLive: false, source: "none", asOf: now, stale: true, reason: "Proxy offline" }
      : { gainers: [stocks[0]], losers: [stocks[1]], mostActive: stocks.map((s) => ({ ...s, oi: s.openInterest, oiInterpretation: s.changePercent > 0 ? "Long Buildup" : "Short Buildup" })), allStocks: stocks, isLive: true, source: "nse", asOf: now, stale: false },
    isLoading: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
  }),
  useLiveOptionChain: (symbol: string) =>
    symbol === "NIFTY"
      ? {
          data: { chain: chainRows, spotPrice: 25100, expiries: [], expiry: "2026-10-27", lotSize: 65, stepSize: 200, maxPain: 25000, totalCEOI: 100_000, totalPEOI: 100_000 * mode.pcr, isLive: !mode.offline, afterHours: false, source: mode.offline ? "sample" : "nse", cachedAt: null, asOf: now, stale: mode.offline },
          isLoading: false,
          isError: false,
        }
      : { data: undefined, isLoading: false, isError: true },
  useExpiryList: () => ({ data: { expiries: [], isLive: false } }),
  useStoredCandles: () => ({ data: null, isFetched: true, isLoading: false }),
  useProxyHealth: () => ({ data: { reachable: true, sources: { dhan: false } } }),
}));
// KeyMetrics reads its chains through the 30 s summary hook; same canned chain as the page hook above.
vi.mock("@/components/dashboard/useDashChain", async () => {
  const m = (await import("@/hooks/useMarketData")) as unknown as { useLiveOptionChain: (s: string) => unknown };
  return { useDashChain: (symbol: string) => m.useLiveOptionChain(symbol) };
});
vi.mock("@/hooks/useWebSocket", () => ({ useWebSocketStatus: () => false, useWebSocketVix: () => ({ vix: null, isConnected: false }) }));
vi.mock("@/hooks/useChartData", () => ({
  useChartData: () => ({ data: undefined, isLoading: false }),
  useSparklineData: () => ({ data: [1, 2, 3, 2, 4], isLoading: false }),
}));
vi.mock("@/hooks/useSnapshotRecorder", () => ({ useSnapshotRecorder: () => ({ recording: false, count: 0 }) }));
vi.mock("@/lib/screener/banList", () => ({ useBanList: () => ({ banned: ["INFY"], nearBan: [{ symbol: "RELIANCE", mwplPct: 86 }], isLoading: false, source: "nse" }) }));
vi.mock("@/lib/snapshotStore", () => ({ getDailyStats: async () => [] }));
vi.mock("@/components/participants/useParticipants", () => ({ useParticipantsDashboard: () => ({ data: undefined, isLoading: false }) }));
vi.mock("@/components/volatility/useVolatility", () => ({
  useIvRank: (symbol: string) => ({
    basis: "vix",
    basisLabel: "India VIX",
    current: 13.2,
    currentLabel: "India VIX",
    stats: { ivRank: symbol === "NIFTY" ? 34 : null, ivPercentile: 40, low: 10, high: 22, n: symbol === "NIFTY" ? 250 : 4, insufficient: symbol !== "NIFTY" },
    history: [],
    currentIsSample: false,
    currentIsDerived: false,
    historyIsSample: false,
    sampleBars: null,
    isLoading: false,
    historySummary: "",
  }),
}));
vi.mock("@/components/gex/GammaLevelsCard", () => ({ default: () => <div>Gamma card</div> }));
vi.mock("@/components/flow/PremiumTideCard", () => ({ default: () => <div>Tide card</div> }));
vi.mock("@/components/participants/FiiLongCard", () => ({
  default: () => {
    throw new Error("boom");
  },
}));
vi.mock("@/components/IVRankWidget", () => ({ IVRankDashboard: () => <div>IVR scanner</div> }));
vi.mock("@/components/ExpectedMoveWidget", () => ({ ExpectedMoveWidget: ({ symbol }: { symbol: string }) => <div>EM {symbol}</div> }));
vi.mock("recharts", async (orig) => {
  const mod = await orig<typeof import("recharts")>();
  return { ...mod, ResponsiveContainer: ({ children }: { children: ReactNode }) => <div style={{ width: 600, height: 200 }}>{children}</div> };
});

vi.mock("@/components/dashboard-builder/widgets/QuickLinksWidget", async (orig) => {
  const m = await orig<typeof import("@/components/dashboard-builder/widgets/QuickLinksWidget")>();
  return {
    default: (p: Parameters<typeof m.default>[0]) => {
      if (mode.crashLinks) throw new Error("boom");
      return m.default(p);
    },
  };
});

import Index from "@/pages/Index";
import Watchlist from "@/pages/Watchlist";
import { DASH_LAYOUT_KEY, DEFAULT_LAYOUT, SECTION_IDS, sectionMeta } from "./dashboardModel";
import { WATCHLIST_KEY } from "./watchlistModel";
import { TOUR_KEY } from "./onboarding";
import { WORKSPACES_KEY } from "./workspaces";
import { BOARDS_KEY, boardShareUrl, createWidget, type Board } from "@/lib/dashboards";

const LAZY = { timeout: 5000 };

function shell(ui: ReactElement, path = "/") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <TooltipProvider>{ui}</TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const h2s = () => screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
const saved = () => JSON.parse(localStorage.getItem(BOARDS_KEY) as string);
function setWidth(px: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: px });
  window.dispatchEvent(new Event("resize"));
}
function seedBoards(boards: Board[], activeId = boards[0].id) {
  localStorage.setItem(BOARDS_KEY, JSON.stringify({ version: 2, activeId, boards }));
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(TOUR_KEY, JSON.stringify({ step: 0, done: true }));
  mode.offline = false;
  mode.pcr = 0.95;
  mode.crashLinks = false;
  setWidth(1440);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("Dashboard page", () => {
  it("renders sections without leaked prompt text and isolates a crashing widget", async () => {
    shell(<Index />);
    expect(screen.getByRole("heading", { name: "Market dashboard" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Indices" })).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: /^NIFTY 50\s*:\s*open option chain$/ }, LAZY)).toHaveAttribute("href", "/option-chain?symbol=NIFTY");
    expect(screen.getAllByText("25,100.50").length).toBeGreaterThan(0);
    expect(await screen.findByText("Gamma card", undefined, LAZY)).toBeInTheDocument();
    // The FII card is lazy-loaded (it draws with recharts), so its error boundary shows a tick later.
    expect(await screen.findByText(/FII index futures long % could not be shown/, undefined, LAZY)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/'{3}|Do not make any visual\s+modifications/);
    expect(screen.getByText(/Not investment advice/)).toBeInTheDocument();
  });

  it("gives a first-time user the Market overview board: the same sections, in the same order, as before boards", async () => {
    shell(<Index />);
    expect(screen.getByRole("tab", { name: "Market overview" })).toHaveAttribute("aria-selected", "true");
    expect(h2s()).toEqual(DEFAULT_LAYOUT.order.map((id) => sectionMeta(id).title));
    expect(document.querySelector("[data-density]")).toHaveAttribute("data-density", "comfortable");
    expect(document.querySelectorAll("[data-size='Full']")).toHaveLength(SECTION_IDS.length);
    expect(await screen.findByText("IVR scanner", undefined, LAZY)).toBeInTheDocument();
    expect(await screen.findByText("EM SENSEX", undefined, LAZY)).toBeInTheDocument();
    // Opening the page does not write anything.
    expect(localStorage.getItem(BOARDS_KEY)).toBeNull();
    // Outside edit mode there are no handles or edit controls.
    expect(screen.queryByRole("button", { name: /^Reorder / })).not.toBeInTheDocument();
    expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
  });

  it("adopts a layout saved by the previous release, placing the new brief after indices", () => {
    const old = ["breadth", ...SECTION_IDS.filter((id) => id !== "breadth" && id !== "brief")];
    localStorage.setItem(DASH_LAYOUT_KEY, JSON.stringify({ order: old, hidden: ["indices"], density: "compact" }));
    shell(<Index />);
    expect(screen.queryByRole("heading", { name: "Indices" })).not.toBeInTheDocument();
    expect(h2s().slice(0, 2)).toEqual(["Market breadth", "Daily market brief"]);
    expect(document.querySelector("[data-density]")).toHaveAttribute("data-density", "compact");
    fireEvent.click(screen.getByRole("button", { name: /Board options/ }));
    expect(screen.getByRole("radio", { name: "compact" })).toHaveAttribute("aria-checked", "true");
  });

  it("migrates every workspace into a board and keeps the old key", () => {
    const ws = {
      version: 1,
      activeId: "tue",
      workspaces: [
        { id: "default", name: "My dashboard", layout: { order: [...SECTION_IDS], hidden: [], density: "comfortable" } },
        { id: "tue", name: "Tuesday", layout: { order: ["expiry", ...SECTION_IDS.filter((x) => x !== "expiry")], hidden: ["movers"], density: "compact" } },
      ],
    };
    localStorage.setItem(WORKSPACES_KEY, JSON.stringify(ws));
    shell(<Index />);
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["My dashboard", "Tuesday"]);
    expect(screen.getByRole("tab", { name: "Tuesday" })).toHaveAttribute("aria-selected", "true");
    expect(h2s()[0]).toBe("Expiries");
    expect(h2s()).not.toContain("Top movers");
    fireEvent.click(screen.getByRole("tab", { name: "My dashboard" }));
    expect(h2s()).toContain("Top movers");
    expect(saved().boards).toHaveLength(2);
    expect(JSON.parse(localStorage.getItem(WORKSPACES_KEY) as string)).toEqual(ws);
  });

  it("creates a board from a template, renames it, and deletes it with undo", () => {
    shell(<Index />);
    fireEvent.click(screen.getByRole("button", { name: "New board" }));
    fireEvent.change(screen.getByLabelText("Board name"), { target: { value: "Expiry day" } });
    fireEvent.click(screen.getByRole("radio", { name: /^Expiry/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create board" }));
    expect(screen.getByRole("tab", { name: "Expiry day" })).toHaveAttribute("aria-selected", "true");
    expect(h2s().slice(0, 3)).toEqual(["ATM straddle", "PCR and max pain", "GEX walls"]);

    fireEvent.click(screen.getByRole("button", { name: /Board options/ }));
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    fireEvent.change(screen.getByLabelText("Board name"), { target: { value: "BANKNIFTY desk" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("tab", { name: "BANKNIFTY desk" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Board options/ }));
    fireEvent.click(screen.getByRole("button", { name: "Delete board" }));
    expect(screen.queryByRole("tab", { name: "BANKNIFTY desk" })).not.toBeInTheDocument();
    expect(saved().boards.map((b: Board) => b.name)).toEqual(["Market overview"]);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByRole("tab", { name: "BANKNIFTY desk" })).toHaveAttribute("aria-selected", "true");
    expect(saved().boards.map((b: Board) => b.name)).toEqual(["Market overview", "BANKNIFTY desk"]);
  });

  it("edits a board: add from the library, resize, reorder by keyboard buttons, remove with undo, then Done", async () => {
    seedBoards([{ id: "b", name: "Mine", density: "comfortable", widgets: [createWidget("note", { id: "n", settings: { text: "Buy dips" } })] }]);
    shell(<Index />);
    expect(await screen.findByText("Buy dips", undefined, LAZY)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit board" }));
    fireEvent.click(screen.getByRole("button", { name: "Add widget" }));
    const sheet = screen.getByRole("dialog", { name: "Add widget" });
    fireEvent.change(within(sheet).getByLabelText("Search widgets"), { target: { value: "quick" } });
    expect(within(sheet).queryByRole("button", { name: "Add Mini option chain" })).not.toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "Add Quick links" }));
    expect(within(sheet).getByText("Added Quick links.")).toBeInTheDocument();
    fireEvent.keyDown(sheet, { key: "Escape" });

    expect(saved().boards[0].widgets.map((w: { type: string }) => w.type)).toEqual(["note", "quickLinks"]);
    choose(screen.getByLabelText("Width of Quick links"), "Wide");
    expect(saved().boards[0].widgets[1].size).toBe("Wide");
    // Desktop shows a drag handle with keyboard sorting; there are no up/down buttons.
    expect(screen.getByRole("button", { name: "Reorder Quick links" })).toHaveAttribute("aria-roledescription", "sortable");
    fireEvent.click(screen.getByRole("button", { name: "Duplicate Note" }));
    expect(saved().boards[0].widgets.map((w: { type: string }) => w.type)).toEqual(["note", "note", "quickLinks"]);
    fireEvent.click(screen.getAllByRole("button", { name: "Remove Note" })[0]);
    expect(saved().boards[0].widgets).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(saved().boards[0].widgets).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
    expect(await screen.findByRole("navigation", { name: "Pinned pages" }, LAZY)).toBeInTheDocument();
  });

  it("isolates a crashing board widget: the rest of the board still renders", async () => {
    mode.crashLinks = true;
    seedBoards([{ id: "b", name: "Mine", density: "comfortable", widgets: [createWidget("quickLinks", { id: "q" }), createWidget("note", { id: "n", settings: { text: "Still here" } })] }]);
    shell(<Index />);
    expect(await screen.findByText("Quick links could not be shown.", undefined, LAZY)).toBeInTheDocument();
    expect(await screen.findByText("Still here", undefined, LAZY)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Note" })).toBeInTheDocument();
  });

  it("renders as one column on a phone, with a board sheet and up/down buttons instead of dragging", () => {
    setWidth(375);
    seedBoards([
      { id: "a", name: "Morning scan", density: "comfortable", widgets: [createWidget("note", { id: "n1", size: "S" }), createWidget("quickLinks", { id: "q1", size: "L" })] },
      { id: "b", name: "Expiry day", density: "compact", widgets: [] },
    ]);
    shell(<Index />);
    const grid = document.querySelector("[data-columns]") as HTMLElement;
    expect(grid).toHaveAttribute("data-columns", "1");
    expect(grid).toHaveClass("grid-cols-1");
    // Widgets keep the desktop order.
    expect(h2s()).toEqual(["Note", "Quick links"]);
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Board: Morning scan/ }));
    expect(within(screen.getByRole("dialog", { name: "Boards" })).getAllByRole("button", { name: /Move .* (up|down)/ }).length).toBe(4);
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Boards" }), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Edit board" }));
    expect(screen.queryByRole("button", { name: /^Reorder / })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Move Quick links up" }));
    expect(h2s()).toEqual(["Quick links", "Note"]);
    expect(screen.getByLabelText("Width of Note")).toBeInTheDocument();
  });

  it("previews a shared board from the link before adding it", () => {
    const shared: Board = { id: "x", name: "Shared desk", density: "compact", widgets: [createWidget("note", { id: "n", settings: { text: "hi" } }), createWidget("pcrMaxPain", { id: "p", settings: { symbol: "BANKNIFTY" } })] };
    const url = boardShareUrl(shared, "https://example.test/").url!;
    shell(<Index />, `/${new URL(url).hash}`);
    const dialog = screen.getByRole("dialog", { name: "Shared board" });
    expect(within(dialog).getByText("Shared desk")).toBeInTheDocument();
    expect(within(dialog).getByText(/PCR and max pain · BANKNIFTY/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Add board" }));
    expect(screen.getByRole("tab", { name: "Shared desk" })).toHaveAttribute("aria-selected", "true");
    expect(saved().boards.map((b: Board) => b.name)).toEqual(["Market overview", "Shared desk"]);
  });

  it("says plainly when a share link is damaged", () => {
    shell(<Index />, "/#board=%%%");
    expect(within(screen.getByRole("dialog", { name: "Shared board" })).getByRole("alert")).toHaveTextContent(/damaged|readable/);
  });

  it("bands PCR neutrally between 0.7 and 1.2 with a Balanced chip and shows the daily brief", async () => {
    shell(<Index />);
    const brief = await screen.findByRole("list", { name: "Daily market brief" }, LAZY);
    expect(within(brief).getByRole("link", { name: /NIFTY PCR \(OI\)/ })).toHaveAttribute("href", "/max-pain-pcr?symbol=NIFTY");
    expect(within(brief).getByRole("link", { name: /OI walls/ })).toHaveTextContent("25,000 – 25,200");
    const pcrLink = await screen.findByRole("link", { name: /NIFTY PCR \(OI\): 0\.95/ }, LAZY);
    const tile = pcrLink.closest(".relative") as HTMLElement;
    expect(within(tile).getByText("Balanced")).toBeInTheDocument();
    expect(within(tile).getByText("0.95")).toHaveClass("text-foreground");
    expect(within(tile).queryByText("▲")).not.toBeInTheDocument();
    expect(within(tile).getByRole("button", { name: /What is/ })).toBeInTheDocument();
  });

  it("merges the IV rank mini cards into one card with a row per index", async () => {
    shell(<Index />);
    const card = (await screen.findByRole("heading", { name: /IV rank/, level: 3 }, LAZY)).closest("div.flex-col") as HTMLElement;
    expect(within(card).getByRole("link", { name: "NIFTY" })).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "BANKNIFTY" })).toBeInTheDocument();
    expect(within(card).getByText(/No history yet: 4 of 20 days/)).toBeInTheDocument();
  });

  it("never renders empty without the proxy: sample indices, movers and breadth plus one needs-live strip", async () => {
    mode.offline = true;
    shell(<Index />);
    expect(await screen.findByRole("link", { name: /^NIFTY 50\s*:\s*open option chain$/ }, LAZY)).toBeInTheDocument();
    expect(screen.getAllByText("24,250.00").length).toBeGreaterThan(0);
    expect(await screen.findByRole("heading", { name: "Top gainers" }, LAZY)).toBeInTheDocument();
    // One source tag for the whole page (in the header); sections report to the board note instead.
    await waitFor(() => expect(screen.getByTestId("board-source-note")).toHaveTextContent(/Indices/), LAZY);
    expect(screen.getAllByText("Sample data")).toHaveLength(1);
    expect(screen.queryByText("Sample")).not.toBeInTheDocument();
    expect(screen.queryByText(/^Sample, /)).not.toBeInTheDocument();
    expect(screen.queryByText("No gainers right now")).not.toBeInTheDocument();
    const strip = screen.getByRole("complementary", { name: "Needs live data" });
    expect(within(strip).getByText("GIFT Nifty")).toBeInTheDocument();
    expect(within(strip).getByText("PCR vs previous close")).toBeInTheDocument();
    expect(within(strip).getByRole("button", { name: /How to connect live data/ })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/npm run|VITE_/);
    // The strip comes after every populated section.
    const sections = Array.from(document.querySelectorAll("section[aria-labelledby^='dash-']"));
    expect(sections.length).toBeGreaterThan(5);
    expect(sections[sections.length - 1].compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("names sample widgets once in a board note, not on every tile", async () => {
    mode.offline = true;
    seedBoards([{ id: "b", name: "Desk", density: "comfortable", widgets: [createWidget("indexCard", { id: "i", settings: { symbol: "NIFTY" } }), createWidget("oiMovers", { id: "o" })] }]);
    shell(<Index />);
    const note = await screen.findByTestId("board-source-note", undefined, LAZY);
    await waitFor(() => expect(note).toHaveTextContent(/Sample data in Index card and OI movers/), LAZY);
    // Widgets report their source asynchronously; wait for the tags to settle before counting.
    await waitFor(() => expect(screen.getAllByText("Sample data")).toHaveLength(1), LAZY);
  });

  it("renders every compact widget from the library without a crash", async () => {
    const types = ["indexCard", "miniChain", "pcrMaxPain", "ivRank", "gexWalls", "straddle", "buildup", "oiMovers", "watchlist", "paperPnl", "alerts", "events", "note", "quickLinks"] as const;
    seedBoards([{ id: "all", name: "Everything", density: "comfortable", widgets: types.map((t, i) => createWidget(t, { id: `w${i}` })) }]);
    shell(<Index />);
    expect(await screen.findByRole("table", { name: /NIFTY option chain, 5 strikes each side/ }, LAZY)).toBeInTheDocument();
    expect(await screen.findByText("Call wall", undefined, LAZY)).toBeInTheDocument();
    expect(await screen.findByText("NIFTY PCR (OI)", undefined, LAZY)).toBeInTheDocument();
    expect(await screen.findByText("IV percentile", undefined, LAZY)).toBeInTheDocument();
    expect(await screen.findByText("Implied range", undefined, LAZY)).toBeInTheDocument();
    expect(await screen.findByRole("list", { name: "F&O stocks by build-up" }, LAZY)).toBeInTheDocument();
    expect(await screen.findByRole("list", { name: "Largest OI additions" }, LAZY)).toBeInTheDocument();
    expect(await screen.findByText("No open paper positions", undefined, LAZY)).toBeInTheDocument();
    expect(await screen.findByText("No alerts yet", undefined, LAZY)).toBeInTheDocument();
    expect(await screen.findByRole("navigation", { name: "Pinned pages" }, LAZY)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/Loading/)).not.toBeInTheDocument(), LAZY);
    expect(screen.queryByText(/could not be shown/)).not.toBeInTheDocument();
    expect(h2s()).toHaveLength(types.length);
  });

  it("changes a widget's symbol from its settings popover and edits a note in place", async () => {
    seedBoards([{ id: "b", name: "Mine", density: "comfortable", widgets: [createWidget("pcrMaxPain", { id: "p" }), createWidget("note", { id: "n" })] }]);
    shell(<Index />);
    fireEvent.click(await screen.findByRole("button", { name: "Write a note" }, LAZY));
    fireEvent.change(screen.getByLabelText("Note text"), { target: { value: "Watch 25,200 CE" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    expect(screen.getByText("Watch 25,200 CE")).toBeInTheDocument();
    expect(saved().boards[0].widgets[1].settings.text).toBe("Watch 25,200 CE");

    fireEvent.click(screen.getByRole("button", { name: "Edit board" }));
    fireEvent.click(screen.getByRole("button", { name: "Settings for PCR and max pain" }));
    const symbol = screen.getByLabelText("Symbol");
    fireEvent.click(symbol);
    fireEvent.change(screen.getByLabelText("Search a stock or index"), { target: { value: "HDFCBNK" } });
    expect(screen.getByText(/No symbol found/)).toBeInTheDocument();
    expect(saved().boards[0].widgets[0].settings.symbol).toBe("NIFTY");
    fireEvent.change(screen.getByLabelText("Search a stock or index"), { target: { value: "bank nifty" } });
    fireEvent.click(screen.getByRole("option", { name: "BANK NIFTY" }));
    expect(saved().boards[0].widgets[0].settings.symbol).toBe("BANKNIFTY");
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Bank PCR" } });
    fireEvent.blur(screen.getByLabelText("Title"));
    expect(screen.getByRole("heading", { name: "Bank PCR" })).toBeInTheDocument();
  });

  it("shows a five-step tour until it is finished or skipped", () => {
    localStorage.removeItem(TOUR_KEY);
    const { unmount } = shell(<Index />);
    expect(screen.getByText(/Step 1 of 5/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show me around" }));
    expect(screen.getByRole("heading", { name: "Start with the option chain" })).toHaveFocus();
    expect(screen.getByRole("link", { name: "Open option chain" })).toHaveAttribute("href", "/option-chain?symbol=NIFTY");
    fireEvent.click(screen.getByRole("button", { name: "Skip the tour" }));
    expect(screen.queryByText(/Step 2 of 5/)).not.toBeInTheDocument();
    unmount();
    shell(<Index />);
    expect(screen.queryByText(/Getting started/)).not.toBeInTheDocument();
  });

  it("dismisses the context line and remembers it", () => {
    const { unmount } = shell(<Index />);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss market context line" }));
    expect(screen.queryByRole("region", { name: "Market context" })).not.toBeInTheDocument();
    unmount();
    shell(<Index />);
    expect(screen.queryByRole("region", { name: "Market context" })).not.toBeInTheDocument();
  });
});

describe("Watchlist page", () => {
  it("validates symbols and offers suggestions", () => {
    localStorage.setItem(WATCHLIST_KEY, JSON.stringify({ version: 1, activeId: "main", lists: [{ id: "main", name: "Mine", symbols: ["RELIANCE", "INFY"] }] }));
    shell(<Watchlist />);
    fireEvent.click(screen.getByLabelText("Add symbol"));
    fireEvent.change(screen.getByLabelText("Search a stock or index"), { target: { value: "HDFCBNK" } });
    fireEvent.click(screen.getByRole("button", { name: "Use HDFCBNK" }));
    expect(screen.getByText(/not an NSE F&O underlying/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "HDFCBANK" }));
    expect(screen.getByText("Added HDFCBANK.")).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(WATCHLIST_KEY) as string).lists[0].symbols).toContain("HDFCBANK");
  });

  it("shows ban badges, sorts with aria-sort and formats volume in Indian units", () => {
    localStorage.setItem(WATCHLIST_KEY, JSON.stringify({ version: 1, activeId: "main", lists: [{ id: "main", name: "Mine", symbols: ["INFY", "RELIANCE"] }] }));
    shell(<Watchlist />);
    const table = screen.getByRole("table");
    expect(within(table).getByText("Ban")).toBeInTheDocument();
    expect(within(table).getByText(/Near ban 86%/)).toBeInTheDocument();
    expect(within(table).getByText("2.3 Cr")).toBeInTheDocument();
    const th = within(table).getByRole("columnheader", { name: /Chg %/ });
    expect(th).toHaveAttribute("aria-sort", "none");
    // LTP and Chg % share the price column (LTP over the signed change); each has its own sort button.
    fireEvent.click(within(th).getByRole("button", { name: /Chg %/ }));
    expect(th).toHaveAttribute("aria-sort", "descending");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(within(rows[0]).getByRole("rowheader").textContent).toMatch(/RELIANCE/);
  });

  it("shows labelled sample quotes when the proxy is offline", () => {
    mode.offline = true;
    localStorage.setItem(WATCHLIST_KEY, JSON.stringify({ version: 1, activeId: "main", lists: [{ id: "main", name: "Mine", symbols: ["NIFTY", "RELIANCE"] }] }));
    shell(<Watchlist />);
    expect(screen.getByRole("heading", { level: 1, name: /Watchlist/ })).toBeInTheDocument();
    expect(screen.getByText(/these are sample prices, changes, ranges and OI/)).toBeInTheDocument();
    const region = screen.getByRole("region", { name: /Watchlist “Mine” table/ });
    const table = within(region).getByRole("table");
    expect(within(table).getByText("24,250.00")).toBeInTheDocument();
    expect(within(table).queryByText("No quote")).not.toBeInTheDocument();
    expect(within(table).getAllByRole("rowheader")).toHaveLength(2);
    // Sparklines only where there are points: the sample index path for NIFTY, nothing for a sample stock.
    expect(within(table).getByRole("img", { name: /NIFTY sample intraday price line/ })).toBeInTheDocument();
    expect(within(table).queryByRole("img", { name: /RELIANCE/ })).not.toBeInTheDocument();
    // One price column: LTP over the signed change with a typographic minus, no ▲▼ chips.
    expect(within(table).getByText("−254.85 (1.04%)")).toBeInTheDocument();
    expect(table.textContent).not.toMatch(/[▲▼]/);
    // Phone list: each row links to its option chain and keeps the row actions behind one button.
    const phone = screen.getByRole("list", { name: /Watchlist “Mine”/ });
    expect(within(phone).getByRole("link", { name: "NIFTY" })).toHaveAttribute("href", "/option-chain?symbol=NIFTY");
    expect(within(phone).getByRole("button", { name: "Actions for RELIANCE" })).toBeInTheDocument();
  });

  it("creates a second named list", () => {
    shell(<Watchlist />);
    fireEvent.click(screen.getByRole("button", { name: /New list/ }));
    fireEvent.change(screen.getByLabelText("List name"), { target: { value: "Banks" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(screen.getByRole("tab", { name: /Banks/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByText(/This watchlist is empty/).length).toBeGreaterThan(0);
  });

  it("reloads when another tab saves, so its next edit does not overwrite that tab's work", () => {
    localStorage.setItem(WATCHLIST_KEY, JSON.stringify({ version: 1, activeId: "main", lists: [{ id: "main", name: "Mine", symbols: ["INFY"] }] }));
    shell(<Watchlist />);
    // Tab A adds RELIANCE and saves.
    const fromA = JSON.stringify({ version: 1, activeId: "main", lists: [{ id: "main", name: "Mine", symbols: ["INFY", "RELIANCE"] }] });
    localStorage.setItem(WATCHLIST_KEY, fromA);
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: WATCHLIST_KEY, newValue: fromA }));
    });
    // This tab (B) then adds TCS.
    choose(screen.getByLabelText("Add symbol"), "TCS");
    const saved = JSON.parse(localStorage.getItem(WATCHLIST_KEY) as string).lists[0].symbols;
    expect(saved).toEqual(expect.arrayContaining(["INFY", "RELIANCE", "TCS"]));
  });

  it("does not write the list back just by opening the page", () => {
    const raw = JSON.stringify({ version: 1, activeId: "main", lists: [{ id: "main", name: "Mine", symbols: ["INFY"] }] });
    localStorage.setItem(WATCHLIST_KEY, raw);
    const spy = vi.spyOn(Storage.prototype, "setItem");
    shell(<Watchlist />);
    expect(spy.mock.calls.filter((c) => c[0] === WATCHLIST_KEY)).toHaveLength(0);
    spy.mockRestore();
  });
});
