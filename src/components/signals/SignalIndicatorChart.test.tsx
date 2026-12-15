import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  buildSimulatedSession,
  computeAtr,
  computeBasketSummary,
  computeDailyLevels,
  computeSessionVwap,
  computeSuperTrend,
  DEFAULT_SIGNAL_CONFIG,
  evaluateSignals,
  scanIntradayTrades,
} from "@/lib/signals/niftySignalEngine";
import {
  buildSignalMarkers,
  computeBasketZoomRange,
  computeZoomedLogicalRange,
  panBasketZoomRange,
  prepareChartSeriesData,
} from "./signalChartData";
import { SignalIndicatorChart } from "./SignalIndicatorChart";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

if (typeof HTMLElement !== "undefined" && !HTMLElement.prototype.scrollIntoView) {
  HTMLElement.prototype.scrollIntoView = vi.fn();
}

function buildChartProps(scenario: "call-buy" | "sell-exit" = "sell-exit") {
  const sessionDateIst = "2026-12-02";
  const sim = buildSimulatedSession(scenario, sessionDateIst, "5m");
  const ceCandles = sim.candlesByStrike[sim.ceStrike].ce;
  const peCandles = sim.candlesByStrike[sim.peStrike].pe;
  const basket = computeBasketSummary({
    strikes: sim.strikes,
    centerStrike: sim.centerStrike,
    sessionDateIst,
    candlesByStrike: sim.candlesByStrike,
    baseCandlesByStrike: sim.baseCandlesByStrike,
    baseOi: sim.baseOi,
    chain: sim.chain,
  });
  const ceLast = ceCandles.length - 1;
  const peLast = peCandles.length - 1;
  const latestBasket = basket.series[basket.series.length - 1];

  const evaluated = evaluateSignals({
    ceStrike: sim.ceStrike,
    peStrike: sim.peStrike,
    ceCandle: ceCandles[ceLast],
    peCandle: peCandles[peLast],
    pairedCallCandle: ceCandles[ceLast],
    cePrevCandleHigh: ceCandles[ceLast - 1].high,
    pePrevCandleHigh: peCandles[peLast - 1].high,
    ceAtr: computeAtr(ceCandles, 14)[ceLast],
    peAtr: computeAtr(peCandles, 14)[peLast],
    ceSt: computeSuperTrend(ceCandles, 5, 1.5)[ceLast],
    peSt: computeSuperTrend(peCandles, 5, 1.5)[peLast],
    ceVwap: computeSessionVwap(ceCandles, sessionDateIst)[ceLast],
    peVwap: computeSessionVwap(peCandles, sessionDateIst)[peLast],
    ceLevels: computeDailyLevels(ceCandles, sessionDateIst, 5),
    peLevels: computeDailyLevels(peCandles, sessionDateIst, 5),
    pairedCallLevels: computeDailyLevels(ceCandles, sessionDateIst, 5),
    ceBasketPct: basket.cePriceChangePct,
    peBasketPct: basket.pePriceChangePct,
    ce2Up: latestBasket.ce2Up,
    pe2Dn: latestBasket.pe2Dn,
    pe2Up: latestBasket.pe2Up,
    ce2Dn: latestBasket.ce2Dn,
    ceUpCount3: latestBasket.ceUpCount3,
    peDnCount3: latestBasket.peDnCount3,
    peUpCount3: latestBasket.peUpCount3,
    ceDnCount3: latestBasket.ceDnCount3,
    ceOiChange: basket.ceOiChange,
    peOiChange: basket.peOiChange,
    hasBaseData: basket.hasBaseData,
    vix: sim.vix,
    config: DEFAULT_SIGNAL_CONFIG,
  });

  const scan = scanIntradayTrades({
    ceStrike: sim.ceStrike,
    peStrike: sim.peStrike,
    sessionDateIst,
    ceCandles,
    peCandles,
    pairedCallCandles: ceCandles,
    basketSeries: basket.series,
    vix: sim.vix,
    config: DEFAULT_SIGNAL_CONFIG,
  });

  return {
    evalCeStrike: sim.ceStrike,
    evalPeStrike: sim.peStrike,
    ceCandles,
    peCandles,
    callEval: evaluated.call,
    putEval: evaluated.put,
    activeCallTrade: scan.activeCall,
    activePutTrade: scan.activePut,
    timeline: scan.events,
    basketSeries: basket.series,
    basketStrikes: sim.strikes,
    config: DEFAULT_SIGNAL_CONFIG,
    sessionDateIst,
    isReplaying: true,
  };
}

describe("SignalIndicatorChart helpers", () => {
  it("computes SuperTrend, VWAP, ATR, and Ref(H,-1) with prior-day warmup before slicing to today", () => {
    const sim = buildSimulatedSession("call-buy", "2026-12-02", "5m");
    const raw = sim.candlesByStrike[sim.ceStrike].ce;
    // Duplicate and shuffle one candle to verify deduplication + chronological sort
    const unsorted = [raw[raw.length - 1], ...raw];

    const todayOnly = prepareChartSeriesData(unsorted, "2026-12-02", DEFAULT_SIGNAL_CONFIG, "today");
    expect(todayOnly.hasPriorSession).toBe(true);
    expect(todayOnly.bars).toHaveLength(10);
    // Warmup from prior session ensures first today bar already has ATR, ST, VWAP, and Ref(H,-1)
    expect(todayOnly.bars[0].atr).not.toBeNull();
    expect(todayOnly.bars[0].st).not.toBeNull();
    expect(todayOnly.bars[0].vwap).not.toBeNull();
    expect(todayOnly.bars[0].prevHigh).not.toBeNull();

    const allBars = prepareChartSeriesData(unsorted, "2026-12-02", DEFAULT_SIGNAL_CONFIG, "all");
    expect(allBars.bars).toHaveLength(raw.length);
  });

  it("slices candles across 1D, 2D, 3D, 5D, and 1W (up to 7 sessions)", () => {
    const dates = [
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
    ];
    const multiDayCandles = dates.flatMap((d, idx) => {
      const t0915 = Math.floor(Date.parse(`${d}T09:15:00+05:30`) / 1000);
      return [0, 1, 2].map((barIdx) => {
        const base = 100 + idx * 5 + barIdx;
        return {
          time: t0915 + barIdx * 300,
          open: base,
          high: base + 3,
          low: base - 2,
          close: base + 1,
          volume: 10000,
        };
      });
    });

    const d1 = prepareChartSeriesData(multiDayCandles, "2026-12-10", DEFAULT_SIGNAL_CONFIG, "today");
    const d2 = prepareChartSeriesData(multiDayCandles, "2026-12-10", DEFAULT_SIGNAL_CONFIG, "2d");
    const d3 = prepareChartSeriesData(multiDayCandles, "2026-12-10", DEFAULT_SIGNAL_CONFIG, "3d");
    const d5 = prepareChartSeriesData(multiDayCandles, "2026-12-10", DEFAULT_SIGNAL_CONFIG, "5d");
    const w1 = prepareChartSeriesData(multiDayCandles, "2026-12-10", DEFAULT_SIGNAL_CONFIG, "1w");

    expect(d1.availableSessionCount).toBe(8);
    expect(d1.bars).toHaveLength(3);
    expect(d2.bars).toHaveLength(6);
    expect(d3.bars).toHaveLength(9);
    expect(d5.bars).toHaveLength(15);
    expect(w1.bars).toHaveLength(21); // 7 sessions × 3 bars
    expect(w1.bars[0].dateIst).toBe("2026-12-02");
  });

  it("builds chronological BUY, FILL, and EXIT markers for the active leg", () => {
    const props = buildChartProps("sell-exit");
    const visible = new Set(props.ceCandles.map((c) => c.time));
    const markers = buildSignalMarkers(props.timeline, "CE", "buy", visible, {
      bullish: "green",
      bearish: "red",
      info: "blue",
      warning: "amber",
    });

    expect(markers.length).toBeGreaterThanOrEqual(2);
    expect(markers.some((m) => m.text === "BUY")).toBe(true);
    expect(markers.some((m) => m.text === "FILL")).toBe(true);
    expect(markers.some((m) => m.text === "TSL" || m.text === "SL" || m.text === "TG")).toBe(true);

    // Ensure markers are strictly sorted ascending by time
    for (let i = 1; i < markers.length; i++) {
      expect(Number(markers[i].time)).toBeGreaterThanOrEqual(Number(markers[i - 1].time));
    }
  });

  it("computes zoom in, zoom out, and pan ranges for both candlestick and basket views", () => {
    const zoomedIn = computeZoomedLogicalRange({ from: 0, to: 30 }, 30, "in");
    expect(zoomedIn.to - zoomedIn.from).toBeLessThan(30);
    expect(zoomedIn.to).toBeGreaterThanOrEqual(27);

    const zoomedOut = computeZoomedLogicalRange(zoomedIn, 30, "out");
    expect(zoomedOut.to - zoomedOut.from).toBeGreaterThan(zoomedIn.to - zoomedIn.from);

    // Basket slice zoom + pan
    const b1 = computeBasketZoomRange(null, 20, "in");
    expect(b1).not.toBeNull();
    expect(b1![1]).toBe(19);
    expect(b1![1] - b1![0]).toBeLessThan(19);

    const pannedLeft = panBasketZoomRange(b1!, 20, "left");
    expect(pannedLeft[0]).toBeLessThan(b1![0]);
    expect(pannedLeft[1] - pannedLeft[0]).toBe(b1![1] - b1![0]);

    const bReset = computeBasketZoomRange(b1, 20, "reset");
    expect(bReset).toBeNull();
  });

  it("populates perStrikeOi across all 5 strikes summing to aggregate ceOiChange and peOiChange", () => {
    const props = buildChartProps("call-buy");
    const lastPt = props.basketSeries[props.basketSeries.length - 1];
    expect(lastPt.perStrikeOi).toBeDefined();
    const strikeKeys = Object.keys(lastPt.perStrikeOi!).map(Number);
    expect(strikeKeys).toHaveLength(5);
    const sumCe = strikeKeys.reduce((acc, s) => acc + lastPt.perStrikeOi![s].ceOiChange, 0);
    const sumPe = strikeKeys.reduce((acc, s) => acc + lastPt.perStrikeOi![s].peOiChange, 0);
    expect(sumCe).toBe(lastPt.ceOiChange);
    expect(sumPe).toBe(lastPt.peOiChange);
  });
});

describe("SignalIndicatorChart component", () => {
  it("renders OHLC & indicator readout, indicator toggles, leg switcher, and 5-Strike Basket view", () => {
    const props = buildChartProps("sell-exit");
    const onSelectDate = vi.fn();
    const weekDates = [
      "2026-12-02",
      "2026-12-01",
      "2026-11-30",
      "2026-11-27",
      "2026-11-26",
      "2026-11-25",
      "2026-11-24",
    ];
    render(
      <SignalIndicatorChart
        {...props}
        availableDates={weekDates}
        selectedDate=""
        onSelectDate={onSelectDate}
      />,
    );

    expect(screen.getByText(/Signal & Indicators Graph/i)).toBeInTheDocument();
    expect(screen.getByText(/NIFTY 24800 CE · 5m/i)).toBeInTheDocument();
    expect(screen.getByTestId("signal-indicator-chart-canvas")).toBeInTheDocument();

    // Chart day-range selector (1D .. 1W) and graph date picker up to 1 week
    const d1Btn = screen.getByRole("button", { name: "1D" });
    const d5Btn = screen.getByRole("button", { name: "5D" });
    const w1Btn = screen.getByRole("button", { name: "1W" });
    expect(d1Btn).toHaveAttribute("aria-pressed", "true");
    expect(d5Btn).not.toBeDisabled();
    fireEvent.click(w1Btn);
    expect(w1Btn).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(d1Btn);
    expect(d1Btn).toHaveAttribute("aria-pressed", "true");

    const dateTrigger = screen.getByRole("combobox", { name: /Graph session date/i });
    fireEvent.keyDown(dateTrigger, { key: "ArrowDown" });
    const oldestOption = screen.getByRole("option", { name: "2026-11-24" });
    fireEvent.click(oldestOption);
    expect(onSelectDate).toHaveBeenCalledWith("2026-11-24");

    // Indicator readout strip shows latest bar OHLC + VWAP + ST + ATR + Ref(H,-1) + 5-strike OI
    const readout = screen.getByLabelText("Candle and indicator readout");
    expect(readout).toHaveTextContent(/VWAP/);
    expect(readout).toHaveTextContent(/ST/);
    expect(readout).toHaveTextContent(/ATR/);
    expect(readout).toHaveTextContent(/Ref\(H,-1\)/);
    expect(readout).toHaveTextContent(/PE OI\(5\)/);
    expect(readout).toHaveTextContent(/CE OI\(5\)/);

    // Indicator toggles work cleanly (including OI 5-Strike)
    const oiToggle = screen.getByRole("button", { name: /OI \(5-Strike\)/i });
    expect(oiToggle).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(oiToggle);
    expect(oiToggle).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(oiToggle);
    expect(oiToggle).toHaveAttribute("aria-pressed", "true");

    const stToggle = screen.getByRole("button", { name: /ST\(5,1\.5\)/i });
    expect(stToggle).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(stToggle);
    expect(stToggle).toHaveAttribute("aria-pressed", "false");

    const prevHighToggle = screen.getByRole("button", { name: /Ref\(H,-1\)/i });
    expect(prevHighToggle).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(prevHighToggle);
    expect(prevHighToggle).toHaveAttribute("aria-pressed", "true");

    // Switch to PUT leg
    fireEvent.click(screen.getByRole("button", { name: /24900 PE/i }));
    expect(screen.getByText(/NIFTY 24900 PE · 5m/i)).toBeInTheDocument();

    // Switch to 5-Strike Basket chart view & verify OI breakdown mode + zoom / pan / reset controls
    fireEvent.click(screen.getByRole("button", { name: /5-Strike Basket/i }));
    expect(screen.getByTestId("signal-basket-charts")).toBeInTheDocument();
    expect(screen.getByText(/5-Strike Price Change % \(vs 09:15\)/i)).toBeInTheDocument();
    expect(screen.getByText(/5-Strike Intraday OI Change \(Lakhs\)/i)).toBeInTheDocument();

    const oiTotalBtn = screen.getByRole("button", { name: "Total" });
    const oiCe5Btn = screen.getByRole("button", { name: "5 Strikes CE" });
    const oiPe5Btn = screen.getByRole("button", { name: "5 Strikes PE" });
    expect(oiTotalBtn).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(oiCe5Btn);
    expect(oiCe5Btn).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(oiPe5Btn);
    expect(oiPe5Btn).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(oiTotalBtn);
    expect(oiTotalBtn).toHaveAttribute("aria-pressed", "true");

    const zoomInBtn = screen.getByRole("button", { name: /Zoom in/i });
    const zoomOutBtn = screen.getByRole("button", { name: /Zoom out/i });
    const resetBtn = screen.getByRole("button", { name: /Reset zoom/i });
    expect(zoomOutBtn).toBeDisabled();

    fireEvent.click(zoomInBtn);
    expect(zoomOutBtn).not.toBeDisabled();
    expect(screen.getByRole("button", { name: /Pan left/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Pan right/i })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: /Pan left/i }));
    expect(screen.getByRole("button", { name: /Pan right/i })).not.toBeDisabled();

    fireEvent.click(resetBtn);
    expect(zoomOutBtn).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Pan left/i })).not.toBeInTheDocument();

    // Open in full window and close with Escape or Exit Full button
    const fullBtn = screen.getByRole("button", { name: /Open graph in full window/i });
    expect(fullBtn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(fullBtn);
    expect(screen.getByTestId("signal-chart-full-window")).toBeInTheDocument();
    const exitFullBtn = screen.getByRole("button", { name: /Exit full window/i });
    expect(exitFullBtn).toHaveAttribute("aria-pressed", "true");

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("signal-chart-full-window")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Open graph in full window/i }));
    expect(screen.getByTestId("signal-chart-full-window")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Exit full window/i }));
    expect(screen.queryByTestId("signal-chart-full-window")).not.toBeInTheDocument();
  });
});
