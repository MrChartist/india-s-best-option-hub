import { cloneElement, useState, type ReactElement } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { black76Price, forwardFromSpot, generateSampleChain, getExpiries, timeToExpiryYears, type Leg } from "@/lib/options";
import type { OptionChainHookData } from "@/hooks/useMarketData";
import type { AdjustContext, AdjustmentSpec } from "@/lib/strategyLab/adjustments";
import { makePin, savePins } from "@/lib/strategyLab/compare";
import { strategyMetrics } from "@/lib/strategyLab/metrics";
import type { ReplayReader } from "@/lib/strategyLab/replay";
import { AdjustPanel } from "./AdjustPanel";
import { ComparePanel } from "./ComparePanel";
import { ReplayControl } from "./ReplayControl";
import { encodeShare, toBuilderLegs, type BuilderLeg } from "./strategyState";

// ───────────────────────────── Environment ─────────────────────────────

beforeAll(() => {
  if (!("ResizeObserver" in window)) {
    class RO {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    Object.defineProperty(window, "ResizeObserver", { value: RO, configurable: true, writable: true });
    Object.defineProperty(globalThis, "ResizeObserver", { value: RO, configurable: true, writable: true });
  }
  // Radix Select calls these on open in jsdom.
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
});

vi.mock("recharts", async (importOriginal) => {
  const mod = await importOriginal<typeof import("recharts")>();
  return { ...mod, ResponsiveContainer: ({ children }: { children: ReactElement }) => cloneElement(children, { width: 800, height: 300 }) };
});

function setViewport(width: number) {
  Object.defineProperty(window, "innerWidth", { value: width, configurable: true, writable: true });
  window.dispatchEvent(new Event("resize"));
}

const VIEWPORTS = [
  ["desktop", 1280],
  ["phone (375 px)", 375],
] as const;

// ───────────────────────────── Fixtures ─────────────────────────────

const NOW = new Date("2026-10-19T05:00:00Z");
const EXP1 = "2026-10-27";
const EXP2 = "2026-11-03";
const SPOT = 25000;
const LOT = 65;
const R = 0.065;
const SIGMA = 0.14;

const model = (l: Leg) => {
  const T = timeToExpiryYears(l.expiry, NOW);
  return l.type === "FUT" ? forwardFromSpot(SPOT, T, R, 0) : black76Price({ F: forwardFromSpot(SPOT, T, R, 0), K: l.strike, T, r: R, sigma: SIGMA, type: l.type });
};
const ctx: AdjustContext = { spot: SPOT, step: 50, now: NOW, r: R, q: 0, atmIv: SIGMA, expiries: [EXP1, EXP2], lotSizeFor: () => LOT, price: (l) => ({ premium: model(l), iv: SIGMA }) };
const metricsInput = { spot: SPOT, now: NOW, r: R, q: 0, atmIv: SIGMA, smile: () => SIGMA, roundTrip: false };
const leg = (o: Partial<Leg> & Pick<Leg, "type" | "side" | "strike">): Leg => ({ symbol: "NIFTY", expiry: EXP1, lots: 1, lotSize: LOT, premium: 0, iv: SIGMA, ...o });
const priced = (legs: Leg[]): BuilderLeg[] => toBuilderLegs(legs.map((l) => ({ ...l, premium: Math.round(model(l) * 100) / 100 })));
const straddle = priced([leg({ type: "CE", side: "SELL", strike: 25000 }), leg({ type: "PE", side: "SELL", strike: 25000 })]);

function AdjustHarness({ onApply, onDiscard, initial }: { onApply: (n: number) => void; onDiscard: () => void; initial: AdjustmentSpec }) {
  const [spec, setSpec] = useState(initial);
  return <AdjustPanel legs={straddle} ctx={ctx} metricsInput={metricsInput} spec={spec} onSpecChange={setSpec} onApply={(r) => onApply(r.legs.length)} onDiscard={onDiscard} />;
}

afterEach(() => {
  cleanup();
  setViewport(1024);
});

// ───────────────────────────── Adjust ─────────────────────────────

describe.each(VIEWPORTS)("Adjust panel at %s", (_label, width) => {
  beforeEach(() => setViewport(width));

  it("previews wings as an iron fly with before/after figures, then applies", () => {
    const onApply = vi.fn();
    const onDiscard = vi.fn();
    render(<AdjustHarness onApply={onApply} onDiscard={onDiscard} initial={{ kind: "add-wings", width: 4 }} />);
    const panel = screen.getByRole("region", { name: "Adjust strategy" });
    expect(within(panel).getAllByText("Convert to iron fly").length).toBeGreaterThan(0);
    expect(within(panel).getByRole("img", { name: /Payoff before and after: Convert to iron fly/ })).toBeInTheDocument();
    // Legend: dashed before, solid after.
    const legend = within(panel).getByRole("list", { name: "Legend" });
    expect(within(legend).getByText("Before (current)")).toBeInTheDocument();
    expect(within(legend).getByText(/After: Convert to iron fly/)).toBeInTheDocument();
    // The table: max loss goes from unlimited to capped, and that change is marked better.
    const table = within(panel).getByRole("table");
    const lossRow = within(table).getByRole("rowheader", { name: "Max loss" }).closest("tr") as HTMLElement;
    const cells = within(lossRow).getAllByRole("cell");
    expect(cells[0]).toHaveTextContent("Unlimited");
    expect(cells[1].textContent).toMatch(/^−₹/);
    // Desktop: a Change column. Phone: the change sits under the After figure (three columns).
    const change = width < 768 ? cells[1] : cells[2];
    expect(cells).toHaveLength(width < 768 ? 2 : 3);
    expect(change).toHaveTextContent(/Now capped/);
    expect(change).toHaveTextContent("(better)");
    for (const label of ["Net credit", "Max profit", "Breakevens", "Prob. of profit", "Delta", "Theta / day", "Margin (approx.)"]) {
      expect(within(table).getByRole("rowheader", { name: label })).toBeInTheDocument();
    }
    fireEvent.click(within(panel).getByRole("button", { name: /Apply/ }));
    expect(onApply).toHaveBeenCalledWith(4);
    fireEvent.click(within(panel).getByRole("button", { name: /Discard/ }));
    expect(onDiscard).toHaveBeenCalled();
  });

  it("switches adjustment, steps the roll and says why when an adjustment cannot apply", () => {
    render(<AdjustHarness onApply={vi.fn()} onDiscard={vi.fn()} initial={{ kind: "roll", leg: 0, steps: 1 }} />);
    const panel = screen.getByRole("region", { name: "Adjust strategy" });
    expect(within(panel).getAllByText(/Roll 25,000 CE up to 25,050/).length).toBeGreaterThan(0);
    fireEvent.click(within(panel).getByRole("button", { name: "Roll by: more" }));
    expect(within(panel).getAllByText(/Roll 25,000 CE up to 25,100/).length).toBeGreaterThan(0);
    expect(within(panel).getByText(/Booked on the legs closed/)).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole("radio", { name: "Add a hedge" }));
    expect(within(panel).getByRole("status")).toHaveTextContent(/already within a quarter lot/);
    expect(within(panel).getByRole("button", { name: /Apply/ })).toBeDisabled();
  });
});

// ───────────────────────────── Compare ─────────────────────────────

describe.each(VIEWPORTS)("Compare panel at %s", (_label, width) => {
  beforeEach(() => {
    localStorage.clear();
    setViewport(width);
    const condor = priced([
      leg({ type: "CE", side: "SELL", strike: 25300 }),
      leg({ type: "CE", side: "BUY", strike: 25500 }),
      leg({ type: "PE", side: "SELL", strike: 24700 }),
      leg({ type: "PE", side: "BUY", strike: 24500 }),
    ]);
    const longCall = priced([leg({ type: "CE", side: "BUY", strike: 25000 })]);
    savePins([
      makePin({ name: "Short straddle", symbol: "NIFTY", origin: "current", legs: straddle, at: NOW.getTime() }),
      makePin({ name: "Iron condor", symbol: "NIFTY", origin: "template", legs: condor, at: NOW.getTime() }),
      makePin({ name: "Long call", symbol: "NIFTY", origin: "saved", legs: longCall, at: NOW.getTime() }),
    ]);
  });

  const renderCompare = (onOpen = vi.fn()) =>
    render(
      <ComparePanel
        symbol="NIFTY"
        currentName="Short straddle"
        currentLegs={straddle}
        resolveCtx={null}
        today="2026-10-19"
        spot={SPOT}
        now={NOW}
        r={R}
        q={0}
        lotSizeFor={() => LOT}
        metricsFor={(legs) => strategyMetrics(legs, metricsInput)}
        onOpen={onOpen}
      />,
    );

  it("overlays the pinned payoffs with a legend and marks the best value per row", () => {
    const onOpen = vi.fn();
    renderCompare(onOpen);
    const panel = screen.getByRole("region", { name: "Compare strategies" });
    expect(within(panel).getByRole("img", { name: /Payoff of Short straddle, Iron condor, Long call at expiry/ })).toBeInTheDocument();
    const legend = within(panel).getByRole("list", { name: "Legend" });
    expect(within(legend).getAllByRole("listitem")).toHaveLength(3);
    expect(within(panel).getByText("3/3")).toBeInTheDocument();

    if (width < 768) {
      expect(within(panel).queryByRole("table")).not.toBeInTheDocument();
      const cards = within(within(panel).getByRole("list", { name: "Pinned strategies (swipe)" })).getAllByRole("listitem");
      expect(cards).toHaveLength(3);
      // The long call is the only one with unlimited profit: best on that card.
      const call = cards.find((c) => c.getAttribute("aria-label") === "Long call")!;
      const profit = within(call).getByText("Max profit").parentElement as HTMLElement;
      expect(profit).toHaveTextContent("Unlimited");
      expect(profit).toHaveTextContent("(best)");
      // The condor caps the loss: best max loss.
      const condor = cards.find((c) => c.getAttribute("aria-label") === "Iron condor")!;
      expect(within(condor).getByText("Max loss").parentElement).toHaveTextContent("(best)");
    } else {
      const table = within(panel).getByRole("table");
      const row = (label: string) => within(within(table).getByRole("rowheader", { name: label }).closest("tr") as HTMLElement).getAllByRole("cell");
      expect(row("Max profit")[2]).toHaveTextContent("Unlimited");
      expect(row("Max profit")[2]).toHaveTextContent("(best)");
      expect(row("Max loss")[1]).toHaveTextContent("(best)");
      expect(row("Net credit")[0]).toHaveTextContent("(best)");
      // Greeks are a matter of view: never marked.
      expect(row("Delta").some((c) => c.textContent?.includes("(best)"))).toBe(false);
    }
    fireEvent.click(within(panel).getByRole("button", { name: "Open Iron condor in the builder" }));
    expect(onOpen).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ strike: 25300, side: "SELL" })]), "Iron condor");
    fireEvent.click(within(panel).getByRole("button", { name: "Unpin Long call" }));
    expect(within(panel).getByText("2/3")).toBeInTheDocument();
  });
});

// ───────────────────────────── Replay ─────────────────────────────

describe("Replay control", () => {
  it("says plainly when nothing is stored for the date and loads nothing", async () => {
    const reader: ReplayReader = { snapshots: vi.fn(async () => []), eod: vi.fn(async () => null) };
    const onLoaded = vi.fn();
    render(<ReplayControl symbol="NIFTY" today="2026-12-17" legExpiries={[]} active={null} onLoaded={onLoaded} onExit={vi.fn()} reader={reader} />);
    fireEvent.click(screen.getByRole("button", { name: /Replay/ }));
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-12-10" } });
    fireEvent.click(screen.getByRole("button", { name: /Load 10 Dec 2026/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/No stored prices for NIFTY on 10 Dec 2026/);
    expect(onLoaded).not.toHaveBeenCalled();
    expect(reader.eod).toHaveBeenCalledWith("NIFTY", "2026-12-10");
  });
});

// ───────────────────────────── Page: undo/redo, shortcuts, share round-trip ─────────────────────────────

const FRONT = getExpiries("NIFTY", new Date(), 4).map((e) => e.date)[0];
const pageChain = generateSampleChain({ symbol: "NIFTY", spot: SPOT, expiry: FRONT, strikes: 61 });
const hookData: OptionChainHookData = {
  chain: pageChain.chain,
  spotPrice: SPOT,
  expiries: [],
  expiry: FRONT,
  lotSize: LOT,
  stepSize: 50,
  maxPain: SPOT,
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

vi.mock("@/hooks/useMarketData", () => ({
  useLiveOptionChain: () => ({ data: hookData, isLoading: false, isFetching: false, isError: false, error: null, refetch: vi.fn() }),
  useExpiryList: () => ({ data: undefined, isLoading: false }),
  useLiveIndices: () => ({ data: undefined }),
  isLiveSession: () => false,
  buildSampleChainData: vi.fn(async () => hookData),
}));
vi.mock("@/lib/marketApi", () => ({
  fetchLiveOptionChain: vi.fn(async () => ({ chain: hookData.chain, spotPrice: SPOT, source: "sample", stale: true })),
}));

import StrategyBuilder from "@/pages/StrategyBuilder";
import { __resetPreferencesCache } from "@/lib/preferences";

let lastLocation = "";
function LocationProbe() {
  const loc = useLocation();
  lastLocation = `${loc.pathname}${loc.search}`;
  return null;
}

function renderPage(url: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route
              path="/strategy-builder"
              element={
                <>
                  <StrategyBuilder />
                  <LocationProbe />
                </>
              }
            />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

const legCount = () => within(screen.getByRole("list", { name: "Strategy legs" })).getAllByRole("listitem").length;

describe("Strategy builder page: polish", () => {
  beforeEach(() => {
    localStorage.clear();
    __resetPreferencesCache();
    lastLocation = "";
  });

  it("C/P add legs; ⌘Z undoes, ⇧⌘Z and Ctrl+Y redo; the toolbar buttons follow", async () => {
    const legs = toBuilderLegs([{ symbol: "NIFTY", type: "CE", side: "SELL", strike: 25200, expiry: FRONT, lots: 1, lotSize: LOT, premium: 50, iv: 0.13 }]);
    const s = encodeShare({ symbol: "NIFTY", legs, pricedAt: Date.now(), source: "sample" });
    renderPage(`/strategy-builder?s=${s}`);
    fireEvent.click(await screen.findByRole("button", { name: /Edit a copy/ }));
    expect(legCount()).toBe(1);
    const undoBtn = screen.getByRole("button", { name: "Undo" });
    expect(undoBtn).toBeDisabled();

    fireEvent.keyDown(document.body, { key: "c" });
    fireEvent.keyDown(document.body, { key: "p" });
    expect(legCount()).toBe(3);
    expect(undoBtn).toBeEnabled();

    fireEvent.keyDown(document.body, { key: "z", metaKey: true });
    expect(legCount()).toBe(2);
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(legCount()).toBe(1);
    expect(undoBtn).toBeDisabled();
    fireEvent.keyDown(document.body, { key: "z", metaKey: true, shiftKey: true });
    expect(legCount()).toBe(2);
    fireEvent.keyDown(document.body, { key: "y", ctrlKey: true });
    expect(legCount()).toBe(3);
    fireEvent.click(undoBtn);
    expect(legCount()).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "Redo" }));
    expect(legCount()).toBe(3);
  });

  it("B/S set the side and +/− change lots of the selected leg, each undoable", async () => {
    const legs = toBuilderLegs([{ symbol: "NIFTY", type: "PE", side: "BUY", strike: 24800, expiry: FRONT, lots: 1, lotSize: LOT, premium: 40, iv: 0.13 }]);
    renderPage(`/strategy-builder?s=${encodeShare({ symbol: "NIFTY", legs, pricedAt: Date.now(), source: "sample" })}`);
    fireEvent.click(await screen.findByRole("button", { name: /Edit a copy/ }));
    const item = within(screen.getByRole("list", { name: "Strategy legs" })).getAllByRole("listitem")[0];
    fireEvent.focus(item.querySelector("[tabindex], button, input") ?? item);
    fireEvent.click(item);
    const lotsInput = () => within(screen.getByRole("list", { name: "Strategy legs" })).getAllByRole("spinbutton").find((el) => /lot/i.test(el.getAttribute("aria-label") ?? "")) as HTMLInputElement;
    expect(lotsInput().value).toBe("1");
    fireEvent.keyDown(document.body, { key: "+" });
    fireEvent.keyDown(document.body, { key: "=" });
    expect(lotsInput().value).toBe("3");
    fireEvent.keyDown(document.body, { key: "-" });
    expect(lotsInput().value).toBe("2");
    fireEvent.keyDown(document.body, { key: "s" });
    expect(screen.getByRole("button", { name: /^Side SELL/ })).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: "b" });
    expect(screen.getByRole("button", { name: /^Side BUY/ })).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(screen.getByRole("button", { name: /^Side SELL/ })).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    expect(screen.getByRole("button", { name: /^Side BUY/ })).toBeInTheDocument();
    expect(lotsInput().value).toBe("2");
  });

  it("a share link with an adjustment opens straight into Adjust with that adjustment", async () => {
    const legs = toBuilderLegs([
      { symbol: "NIFTY", type: "CE", side: "SELL", strike: 25000, expiry: FRONT, lots: 1, lotSize: LOT, premium: 120, iv: 0.13 },
      { symbol: "NIFTY", type: "PE", side: "SELL", strike: 25000, expiry: FRONT, lots: 1, lotSize: LOT, premium: 110, iv: 0.13 },
    ]);
    const s = encodeShare({ symbol: "NIFTY", legs, pricedAt: Date.now(), source: "sample" });
    renderPage(`/strategy-builder?s=${s}&adj=add-wings.4`);
    const panel = await screen.findByRole("region", { name: "Adjust strategy" });
    await waitFor(() => expect(within(panel).getAllByText("Convert to iron fly").length).toBeGreaterThan(0));
    expect(within(panel).getByRole("group", { name: "Wing width" })).toHaveTextContent("4 strikes out");
    expect(screen.getByRole("radio", { name: "Adjust" })).toHaveAttribute("aria-checked", "true");
    expect(lastLocation).toBe("/strategy-builder");

    // Copying the share link from here carries the adjustment again.
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const trigger = screen.getByRole("button", { name: /Save & share/ });
    act(() => {
      trigger.focus();
    });
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: /Copy share link/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const url = new URL((writeText.mock.calls[0] as unknown as [string])[0]);
    expect(url.searchParams.get("adj")).toBe("add-wings.4");
    expect(url.searchParams.get("s")).toBeTruthy();

    // Apply: four legs, and one undo step back to the straddle.
    fireEvent.click(within(panel).getByRole("button", { name: /Apply/ }));
    expect(legCount()).toBe(4);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(legCount()).toBe(2);
  });
});
