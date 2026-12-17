import { useRef, useEffect, useState, useMemo, useCallback } from "react";
import { createChart, ColorType, CandlestickSeries, HistogramSeries, LineSeries, LineStyle, type AutoscaleInfo, type IChartApi, type IPriceLine, type ISeriesApi, type SeriesType, type Time } from "lightweight-charts";
import { rangePillClass, rangePillGroupClass, resolveTokenColor } from "@/lib/chartTheme";
import { formatDateIST, formatINR, formatNumberIN } from "@/lib/options";
import { expectedMoveCone } from "@/components/option-chain/chartOverlays";
import { KeyLevelChips, KeyLevelLadder, LevelLabelLayer } from "@/components/option-chain/KeyLevels";
import {
  buildKeyLevels,
  floorPivots,
  placeLabels,
  previousSessionFromCandles,
  readKeyLevelToggles,
  visibleKeyLevels,
  writeKeyLevelToggles,
  type KeyLevel,
  type KeyLevelGroup,
  type KeyLevelInput,
  type KeyLevelToggles,
  type PlacedLabel,
  type SessionHLC,
} from "@/lib/levels";
import { cn } from "@/lib/utils";
import { useChartData } from "@/hooks/useChartData";
import { useChartThemeKey, getChartColors } from "@/hooks/useIsDark";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { BarChart3, Loader2, CandlestickChart, LineChart } from "lucide-react";

const TIME_RANGES = ["1W", "1M", "3M", "6M", "1Y"] as const;
type TimeRange = (typeof TIME_RANGES)[number];

export interface ExpectedMoveBand {
  /** ISO expiry the band belongs to. */
  expiry: string;
  upper: number;
  lower: number;
}

export type ChartLevelKind = "callWall" | "putWall" | "flip" | "maxPain" | "absGamma" | "breakeven";

export interface ChartLevel {
  price: number;
  label: string;
  kind: ChartLevelKind;
}

/** IV-implied cone from the last candle to expiry (1σ and 2σ by default). */
export interface ExpectedMoveConeSpec {
  expiry: string;
  /** Centre price: the chain forward or spot. */
  anchor: number;
  /** Annualised IV as a decimal (0.14 = 14%). */
  iv: number;
  sigmas?: number[];
}

/**
 * "Key levels" mode: pivots from the previous session plus option-derived levels and the ±1σ
 * expected move, each a thin line with a capsule label, with group toggles and a price-ladder
 * fallback when there are no candles.
 */
export interface KeyLevelsSpec {
  /** Option-derived levels, spot and the expected move (pivots are added here). */
  levels: Omit<KeyLevelInput, "pivots">;
  /**
   * Session for the pivots when the candles hold no completed session (e.g. from the index quote
   * after the close, or a labelled sample session). `source` reads after "Pivots from".
   */
  fallbackSession?: (SessionHLC & { source: string }) | null;
  /** Expiry the expected move runs to (for the explainer). */
  expiry?: string;
}

interface ChartOverlays {
  /** Expected-move bands drawn as dashed price lines (one pair per expiry). */
  expectedMoveBands?: ExpectedMoveBand[];
  /** Key option levels (walls, gamma flip, max pain) drawn as price lines. */
  levels?: ChartLevel[];
  /** Expected-move cone(s) projected to expiry. */
  expectedMoveCone?: ExpectedMoveConeSpec;
  /** Strategy breakevens drawn as price lines. */
  breakevens?: number[];
  /** Short note under the chart about where the overlays come from (e.g. "Levels from sample chain"). */
  overlayNote?: string;
  /** Key levels (pivots + option levels + expected move) with capsule labels and toggles. */
  keyLevels?: KeyLevelsSpec;
}

/** Token used for each level kind. CE OI walls are resistance (bearish), PE OI walls support (bullish). */
const LEVEL_TOKEN: Record<ChartLevelKind, string> = {
  callWall: "chart-call",
  putWall: "chart-put",
  flip: "warning",
  maxPain: "chart-1",
  absGamma: "info",
  breakeven: "primary",
};

/** Tailwind swatch classes matching LEVEL_TOKEN, for the overlay legend. */
const LEVEL_SWATCH: Record<ChartLevelKind, string> = {
  callWall: "bg-chart-call",
  putWall: "bg-chart-put",
  flip: "bg-warning",
  maxPain: "bg-chart-1",
  absGamma: "bg-info",
  breakeven: "bg-primary",
};

const finitePos = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;

/** Token values from index.css, used only when CSS variables cannot be read (SSR/tests). */
const TOKEN_FALLBACK = {
  dark: { info: "hsl(211 78% 68%)", muted: "hsl(72 6% 64%)", grid: "hsl(212 14% 12%)" },
  light: { info: "hsl(212.6 80% 33.3%)", muted: "hsl(337 10% 40%)", grid: "hsl(54 14% 89%)" },
} as const;

/** All price-line levels: explicit levels plus breakevens. */
function allLevels(o: ChartOverlays): ChartLevel[] {
  const be = (o.breakevens ?? []).filter(finitePos).map((b, i, arr): ChartLevel => ({ price: b, label: arr.length > 1 ? `BE ${i + 1}` : "Breakeven", kind: "breakeven" }));
  return [...(o.levels ?? []), ...be];
}

/** Line colour token and alpha per key-level tone. */
const KEY_TONE_TOKEN: Record<KeyLevel["tone"], [string, number]> = {
  ink: ["foreground", 0.75],
  muted: ["muted-foreground", 0.6],
  bull: ["bullish", 0.6],
  bear: ["bearish", 0.6],
};
const KEY_STROKE: Record<KeyLevel["stroke"], LineStyle> = { solid: LineStyle.Solid, dashed: LineStyle.Dashed, dotted: LineStyle.Dotted };

function drawKeyLevels(series: ISeriesApi<SeriesType>, levels: readonly KeyLevel[], isDark: boolean): IPriceLine[] {
  const fb = TOKEN_FALLBACK[isDark ? "dark" : "light"];
  return levels.map((l) => {
    const [token, alpha] = KEY_TONE_TOKEN[l.tone];
    return series.createPriceLine({
      price: l.price,
      color: resolveTokenColor(token, fb.muted, alpha),
      lineWidth: 1,
      lineStyle: KEY_STROKE[l.stroke],
      // The capsule on the right carries the label and price; the axis stays clean.
      axisLabelVisible: false,
      lineVisible: true,
      title: "",
    });
  });
}

/** Key-level inputs with tick noise removed (2 decimals), as a stable string key. */
function stableKeyLevelsKey(k: KeyLevelsSpec | undefined): string {
  if (!k) return "";
  const r2 = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? Math.round(x * 100) / 100 : null);
  const l = k.levels;
  const fs = k.fallbackSession;
  return JSON.stringify({
    levels: {
      spot: r2(l.spot),
      callWall: r2(l.callWall),
      putWall: r2(l.putWall),
      maxPain: r2(l.maxPain),
      gammaFlip: r2(l.gammaFlip),
      absGamma: r2(l.absGamma),
      expectedMove: l.expectedMove ? { upper: r2(l.expectedMove.upper), lower: r2(l.expectedMove.lower) } : null,
    },
    fallbackSession: fs ? { high: r2(fs.high), low: r2(fs.low), close: r2(fs.close), source: fs.source } : null,
    expiry: k.expiry ?? "",
  });
}

/** Share of the visible price range a key level may extend the autoscale by (keeps far walls off). */
const AUTOSCALE_REACH = 0.12;

function drawCone(chart: IChartApi, o: ChartOverlays, anchorTime: number, isDark: boolean, quiet = false): ISeriesApi<"Line">[] {
  const c = o.expectedMoveCone;
  const out: ISeriesApi<"Line">[] = [];
  if (!c) return out;
  const fb = TOKEN_FALLBACK[isDark ? "dark" : "light"];
  const bands = expectedMoveCone({ anchorTime, anchor: c.anchor, iv: c.iv, expiry: c.expiry, sigmas: c.sigmas });
  for (const band of bands) {
    const color = resolveTokenColor("info", fb.info, band.k <= 1 ? 0.85 : 0.5);
    for (const [pts, sign] of [[band.upper, "+"], [band.lower, "−"]] as const) {
      if (pts.length < 2) continue;
      const line = chart.addSeries(LineSeries, {
        color,
        lineWidth: 1,
        lineStyle: band.k <= 1 ? LineStyle.Dashed : LineStyle.SparseDotted,
        crosshairMarkerVisible: false,
        priceLineVisible: false,
        lastValueVisible: !quiet,
        title: quiet ? "" : `${sign}${band.k}σ`,
      });
      line.setData(pts.map((p) => ({ time: p.time as Time, value: p.value })));
      out.push(line);
    }
  }
  return out;
}

function drawOverlays(series: ISeriesApi<SeriesType>, o: ChartOverlays, isDark: boolean): IPriceLine[] {
  const out: IPriceLine[] = [];
  const fb = TOKEN_FALLBACK[isDark ? "dark" : "light"];
  const bands = (o.expectedMoveBands ?? []).filter((b) => b && finitePos(b.upper) && finitePos(b.lower));
  bands.forEach((b, i) => {
    const color = resolveTokenColor("info", fb.info, Math.max(0.45, 0.9 - i * 0.2));
    const tag = b.expiry ? formatDateIST(b.expiry).split(" ").slice(0, 2).join(" ") : "";
    for (const [price, side] of [[b.upper, "+1σ"], [b.lower, "−1σ"]] as const) {
      out.push(series.createPriceLine({ price, color, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: `EM ${side}${tag ? ` ${tag}` : ""}` }));
    }
  });
  for (const l of allLevels(o)) {
    if (!l || !finitePos(l.price)) continue;
    const color = resolveTokenColor(LEVEL_TOKEN[l.kind] ?? "muted-foreground", fb.muted);
    out.push(
      series.createPriceLine({
        price: l.price,
        color,
        lineWidth: l.kind === "flip" || l.kind === "breakeven" ? 2 : 1,
        lineStyle: l.kind === "maxPain" ? LineStyle.Dotted : l.kind === "flip" || l.kind === "breakeven" ? LineStyle.Solid : LineStyle.LargeDashed,
        axisLabelVisible: true,
        title: l.label,
      }),
    );
  }
  return out;
}

/** Strike-like rounding step for a price: 50 for NIFTY-sized prices, 5 for ~1,000. */
function roundStep(price: number): number {
  if (!finitePos(price)) return 1;
  return (10 ** Math.floor(Math.log10(price)) / 1000) * 5;
}

/**
 * Overlay inputs with live-noise removed: the cone anchor is rounded to a
 * strike-like step and IV to 0.1 vol, the gamma flip to a tenth of that step.
 * Tick-by-tick float jitter then leaves the overlay key unchanged.
 */
function stableOverlayKey(o: ChartOverlays): string {
  const c = o.expectedMoveCone;
  const cone =
    c && finitePos(c.anchor) && finitePos(c.iv)
      ? { ...c, anchor: Math.round(c.anchor / roundStep(c.anchor)) * roundStep(c.anchor), iv: Math.round(c.iv * 1000) / 1000 }
      : null;
  const levels = (o.levels ?? []).map((l) =>
    l.kind === "flip" && finitePos(l.price) ? { ...l, price: Math.round(l.price / (roundStep(l.price) / 10)) * (roundStep(l.price) / 10) } : l,
  );
  return JSON.stringify({ b: o.expectedMoveBands ?? [], l: levels, c: cone, be: o.breakevens ?? [] });
}

interface StockChartProps extends ChartOverlays {
  symbol: string;
  /** Inline mode renders directly, otherwise renders inside a Card */
  inline?: boolean;
  /** Initial height in pixels */
  height?: number;
  /** Time range the chart opens on (default 3M). */
  defaultRange?: TimeRange;
  /** If provided, renders as a Sheet (drawer) */
  asSheet?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

function ChartCore({
  symbol,
  height = 340,
  expectedMoveBands,
  levels,
  expectedMoveCone: cone,
  breakevens,
  overlayNote,
  keyLevels,
  defaultRange = "3M",
}: {
  symbol: string;
  height?: number;
  defaultRange?: TimeRange;
} & ChartOverlays) {
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const [range, setRange] = useState<TimeRange>(defaultRange);
  const [chartType, setChartType] = useState<"candle" | "line">("candle");
  const { data: candles, isLoading, error } = useChartData(symbol, range);
  const themeKey = useChartThemeKey();
  const isDark = themeKey.startsWith("dark");
  // Stable key so new array identities (and tick-level float noise) do not redraw the overlays.
  const overlayKey = stableOverlayKey({ expectedMoveBands, levels, expectedMoveCone: cone, breakevens });
  const overlays = useMemo((): ChartOverlays => {
    const parsed = JSON.parse(overlayKey) as { b: ExpectedMoveBand[]; l: ChartLevel[]; c: ExpectedMoveConeSpec | null; be: number[] };
    return { expectedMoveBands: parsed.b, levels: parsed.l, expectedMoveCone: parsed.c ?? undefined, breakevens: parsed.be };
  }, [overlayKey]);
  const legend = useMemo(() => allLevels(overlays).filter((l) => finitePos(l.price)), [overlays]);

  // ── Key levels ──
  const keyKey = stableKeyLevelsKey(keyLevels);
  const keySpec = useMemo(() => (keyKey ? (JSON.parse(keyKey) as KeyLevelsSpec) : null), [keyKey]);
  const [toggles, setTogglesState] = useState<KeyLevelToggles>(() => readKeyLevelToggles());
  const setToggles = useCallback((t: KeyLevelToggles) => {
    setTogglesState(t);
    writeKeyLevelToggles(t);
  }, []);
  const candleSession = useMemo(() => (keySpec ? previousSessionFromCandles(candles) : null), [keySpec, candles]);
  const pivotSession = candleSession ?? keySpec?.fallbackSession ?? null;
  const pivotSource = candleSession ? `the ${formatDateIST(candleSession.date)} session (chart candles)` : keySpec?.fallbackSession?.source ?? "";
  const allKeyLevels = useMemo(
    () => (keySpec ? buildKeyLevels({ ...keySpec.levels, pivots: floorPivots(pivotSession) }) : []),
    [keySpec, pivotSession],
  );
  const shownKeyLevels = useMemo(() => visibleKeyLevels(allKeyLevels, toggles), [allKeyLevels, toggles]);
  const availableGroups = useMemo(() => new Set(allKeyLevels.map((l) => l.group).filter((g): g is KeyLevelGroup => g !== "spot")), [allKeyLevels]);
  const keyModeRef = useRef(false);
  keyModeRef.current = !!keySpec;
  const shownKeyRef = useRef<KeyLevel[]>([]);
  shownKeyRef.current = shownKeyLevels;
  const keyLinesRef = useRef<IPriceLine[]>([]);
  const [placed, setPlaced] = useState<{ labels: PlacedLabel<KeyLevel>[]; right: number } | null>(null);

  const mainSeriesRef = useRef<ISeriesApi<SeriesType> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const coneSeriesRef = useRef<ISeriesApi<"Line">[]>([]);
  const fittedRef = useRef(false);
  const hasCandles = !!candles && candles.length > 0;
  const lastTime = hasCandles ? candles[candles.length - 1].time : null;

  // 1. Build the chart once per symbol, range, type, height and theme. Data and
  //    overlay updates below reuse it, so polls keep the user's zoom and pan.
  useEffect(() => {
    const container = chartContainerRef.current;
    if (!container || !hasCandles) return;

    const colors = getChartColors(isDark);
    const fb = TOKEN_FALLBACK[isDark ? "dark" : "light"];
    const gridColor = resolveTokenColor("chart-grid", fb.grid, 0.5);
    // Solid, faint vertical crosshair with an ink price/time label (orange stays the brand accent, not price).
    const crosshairColor = resolveTokenColor("foreground", fb.muted, 0.3);
    const inkLabel = resolveTokenColor("foreground", fb.muted);

    const chart = createChart(container, {
      width: container.clientWidth,
      height,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: colors.text,
        fontFamily: "'Inter', 'SF Pro', system-ui, sans-serif",
        fontSize: 11,
      },
      grid: {
        vertLines: { visible: false },
        horzLines: { color: gridColor },
      },
      crosshair: {
        vertLine: { color: crosshairColor, width: 1, style: LineStyle.Solid, labelBackgroundColor: inkLabel },
        horzLine: { color: crosshairColor, width: 1, style: LineStyle.Dashed, labelBackgroundColor: inkLabel },
      },
      rightPriceScale: {
        borderVisible: false,
        scaleMargins: { top: 0.1, bottom: 0.25 },
      },
      timeScale: {
        borderVisible: false,
        timeVisible: range === "1W",
        secondsVisible: false,
        rightOffset: 3,
        minBarSpacing: range === "1W" ? 3 : 4,
      },
      handleScroll: { mouseWheel: true, pressedMouseMove: true },
      handleScale: { mouseWheel: true, pinch: true },
    });
    chartRef.current = chart;

    // Let shown key levels near the visible range widen the autoscale, so nearby walls and pivots
    // stay on screen; far levels (beyond AUTOSCALE_REACH of the range's midpoint) do not squash it.
    const autoscaleInfoProvider = (original: () => AutoscaleInfo | null): AutoscaleInfo | null => {
      const res = original();
      const extra = shownKeyRef.current;
      if (!res?.priceRange || extra.length === 0) return res;
      let { minValue, maxValue } = res.priceRange;
      const mid = (minValue + maxValue) / 2;
      for (const l of extra) {
        if (!(mid > 0) || Math.abs(l.price / mid - 1) > AUTOSCALE_REACH) continue;
        minValue = Math.min(minValue, l.price);
        maxValue = Math.max(maxValue, l.price);
      }
      return { ...res, priceRange: { minValue, maxValue } };
    };

    mainSeriesRef.current =
      chartType === "candle"
        ? chart.addSeries(CandlestickSeries, {
            autoscaleInfoProvider,
            upColor: colors.bullish,
            downColor: colors.bearish,
            borderUpColor: colors.bullish,
            borderDownColor: colors.bearish,
            wickUpColor: colors.bullish,
            wickDownColor: colors.bearish,
          })
        : chart.addSeries(LineSeries, {
            autoscaleInfoProvider,
            color: colors.bullish,
            lineWidth: 2,
            lineType: 0,
            crosshairMarkerVisible: true,
            crosshairMarkerRadius: 4,
            crosshairMarkerBorderWidth: 2,
            lastPriceAnimation: 0,
          });

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: "volume" },
      priceScaleId: "volume",
    });
    volumeSeries.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
    volumeSeriesRef.current = volumeSeries;
    fittedRef.current = false;

    const resizeObserver = new ResizeObserver((entries) => {
      const { width: w } = entries[0].contentRect;
      chart.applyOptions({ width: w });
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      chart.remove();
      chartRef.current = null;
      mainSeriesRef.current = null;
      volumeSeriesRef.current = null;
      priceLinesRef.current = [];
      coneSeriesRef.current = [];
      keyLinesRef.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isDark is part of themeKey
  }, [hasCandles, height, chartType, range, themeKey, symbol]);

  // 2. Push candles and volume into the existing series, keeping the visible range.
  useEffect(() => {
    const chart = chartRef.current;
    const main = mainSeriesRef.current;
    if (!chart || !main || !candles || candles.length === 0) return;
    const colors = getChartColors(isDark);
    const visible = fittedRef.current ? chart.timeScale().getVisibleLogicalRange() : null;

    if (chartType === "candle") {
      main.setData(candles.map((c) => ({ time: c.time as Time, open: c.open, high: c.high, low: c.low, close: c.close })));
    } else {
      const isPositive = candles[candles.length - 1].close >= candles[0].close;
      main.applyOptions({ color: isPositive ? colors.bullish : colors.bearish });
      main.setData(candles.map((c) => ({ time: c.time as Time, value: c.close })));
    }

    // Volume histogram — tinted to match the theme's bullish/bearish palette
    const volumeData = candles
      .filter((c) => c.volume && c.volume > 0)
      .map((c, i, arr) => ({
        time: c.time as Time,
        value: c.volume!,
        color: i > 0 && c.close >= arr[i - 1].close ? `hsl(${colors.bullishRaw} / 0.25)` : `hsl(${colors.bearishRaw} / 0.2)`,
      }));
    volumeSeriesRef.current?.setData(volumeData);

    if (visible) chart.timeScale().setVisibleLogicalRange(visible);
    else {
      chart.timeScale().fitContent();
      // Key levels: leave room on the right for the capsule column so it does not cover the
      // latest candles (about 120 px, in bars at the fitted spacing).
      if (keyModeRef.current) {
        const spacing = chart.timeScale().options().barSpacing;
        if (spacing > 0) {
          chart.timeScale().applyOptions({ rightOffset: Math.min(60, Math.ceil(120 / spacing)) });
          chart.timeScale().fitContent();
        }
      }
      fittedRef.current = true;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuild deps re-run this after a new chart
  }, [candles, chartType, themeKey, hasCandles, height, range, symbol]);

  // 3. Redraw price lines and the cone on the existing chart when overlays change.
  useEffect(() => {
    const chart = chartRef.current;
    const main = mainSeriesRef.current;
    if (!chart || !main || lastTime == null) return;
    for (const pl of priceLinesRef.current) main.removePriceLine(pl);
    for (const pl of keyLinesRef.current) main.removePriceLine(pl);
    for (const series of coneSeriesRef.current) chart.removeSeries(series);
    priceLinesRef.current = drawOverlays(main, overlays, isDark);
    keyLinesRef.current = keySpec ? drawKeyLevels(main, shownKeyLevels, isDark) : [];
    // In key-levels mode the cone follows the "Expected move" toggle and leaves the axis to the capsules.
    coneSeriesRef.current = !keySpec || toggles.expected ? drawCone(chart, overlays, lastTime, isDark, !!keySpec) : [];
    // Re-run the autoscale with the new levels.
    chart.priceScale("right").applyOptions({ autoScale: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuild deps re-run this after a new chart
  }, [overlays, keySpec, shownKeyLevels, toggles.expected, lastTime, themeKey, hasCandles, height, chartType, range, symbol]);

  // 4. Capsule labels: follow the price scale on pan, zoom, resize and data updates (rAF-throttled).
  useEffect(() => {
    const chart = chartRef.current;
    const main = mainSeriesRef.current;
    const container = chartContainerRef.current;
    if (!chart || !main || !container || !keySpec) {
      setPlaced(null);
      return;
    }
    let raf1 = 0;
    let raf2 = 0;
    const measure = () => {
      const paneH = Math.max(0, height - chart.timeScale().height());
      const items = shownKeyRef.current.flatMap((level) => {
        const y = main.priceToCoordinate(level.price);
        return y !== null && Number.isFinite(y) && y >= 0 && y <= paneH ? [{ level, lineY: y }] : [];
      });
      setPlaced({ labels: placeLabels(items, paneH), right: chart.priceScale("right").width() });
    };
    // Two frames: the chart repaints (and re-autoscales) on the first.
    const schedule = () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(measure);
      });
    };
    const onPointer = (e: PointerEvent) => {
      if (e.buttons) schedule();
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(schedule);
    container.addEventListener("wheel", schedule, { passive: true });
    container.addEventListener("pointermove", onPointer);
    container.addEventListener("pointerup", schedule);
    container.addEventListener("dblclick", schedule);
    const ro = new ResizeObserver(schedule);
    ro.observe(container);
    schedule();
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(schedule);
      container.removeEventListener("wheel", schedule);
      container.removeEventListener("pointermove", onPointer);
      container.removeEventListener("pointerup", schedule);
      container.removeEventListener("dblclick", schedule);
      ro.disconnect();
    };
  }, [keySpec, shownKeyLevels, candles, themeKey, hasCandles, height, chartType, range, symbol]);

  const lastCandle = candles?.[candles.length - 1];
  const firstCandle = candles?.[0];
  const priceChange =
    lastCandle && firstCandle
      ? ((lastCandle.close - firstCandle.close) / firstCandle.close) * 100
      : 0;

  return (
    <div className="space-y-2">
      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup
            type="single"
            value={range}
            onValueChange={(v) => v && setRange(v as TimeRange)}
            className={rangePillGroupClass}
            aria-label="Time range"
          >
            {TIME_RANGES.map((r) => (
              <ToggleGroupItem key={r} value={r} className={rangePillClass}>
                {r}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>

          <ToggleGroup
            type="single"
            value={chartType}
            onValueChange={(v) => v && setChartType(v as "candle" | "line")}
            className={rangePillGroupClass}
            aria-label="Chart type"
          >
            <ToggleGroupItem value="candle" aria-label="Candles" className={cn(rangePillClass, "w-8 min-w-0 px-0")}>
              <CandlestickChart className="h-3.5 w-3.5" />
            </ToggleGroupItem>
            <ToggleGroupItem value="line" aria-label="Line" className={cn(rangePillClass, "w-8 min-w-0 px-0")}>
              <LineChart className="h-3.5 w-3.5" />
            </ToggleGroupItem>
          </ToggleGroup>
        </div>

        <div className="flex items-center gap-2">
          {lastCandle && (
            <>
              <span className="font-num text-[14px] font-[550] tabular-nums">
                {formatINR(lastCandle.close)}
              </span>
              <span className={cn("font-num text-[13px] font-medium tabular-nums", priceChange >= 0 ? "text-bullish" : "text-bearish")}>
                {priceChange >= 0 ? "+" : "−"}
                {Math.abs(priceChange).toFixed(2)}%
              </span>
              <span className="text-[12px] text-muted-foreground">{range}</span>
            </>
          )}
          {isLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
        </div>
      </div>

      {keySpec && (
        <KeyLevelChips
          toggles={toggles}
          onChange={setToggles}
          available={availableGroups}
          unavailableReason={{
            pivots: "Pivots need the previous session's high, low and close: no completed session in the candles or the index quote yet",
            gamma: "Gamma levels are not available for this chain",
            expected: "Needs ATM IV and an expiry",
          }}
        />
      )}

      {/* Chart Container */}
      <div className="relative">
        {isLoading && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-background/60 backdrop-blur-sm rounded-lg">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading chart…
            </div>
          </div>
        )}
        {error && !candles && !keySpec && (
          <div className="flex items-center justify-center h-[200px] text-sm text-muted-foreground">
            Price history is unavailable. Start the local proxy for candles; the levels below still come from the chain.
          </div>
        )}
        <div ref={chartContainerRef} className="w-full rounded-lg overflow-hidden" />
        {keySpec && hasCandles && placed && <LevelLabelLayer labels={placed.labels} right={placed.right} />}
        {candles && candles.length === 0 && !isLoading && !keySpec && (
          <div className="flex h-[200px] items-center justify-center px-4 text-center text-sm text-muted-foreground">
            No price history for {symbol} right now. Start the local proxy for candles; the option levels below still come from the chain.
          </div>
        )}
        {keySpec && !hasCandles && !isLoading && (
          <div className="space-y-1">
            <p className="text-[11px] text-muted-foreground">No price history for {symbol} right now, so the levels are drawn on a price ladder (crowded levels are spread apart; the left column gives each distance from spot). Start the local proxy for candles.</p>
            <KeyLevelLadder levels={shownKeyLevels} height={height} spot={keySpec.levels.spot ?? undefined} />
          </div>
        )}
      </div>
      {keySpec && (
        <p className="text-[11px] leading-4 text-muted-foreground">
          {availableGroups.has("pivots") && pivotSource ? <>Pivots from {pivotSource}. </> : <>No completed session for pivots. </>}
          <span className="text-bearish">Red</span> = resistance-type (R1–R3, call wall), <span className="text-bullish">green</span> = support-type (S1–S3, put wall); max pain, γ flip, abs γ and ±1σ{keySpec.expiry ? ` to ${formatDateIST(keySpec.expiry)}` : ""} from the chain.
          {overlayNote ? <span className="block text-[10.5px]">{overlayNote}</span> : null}
        </p>
      )}
      {!keySpec && (legend.length > 0 || overlays.expectedMoveCone) && (
        <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground" aria-label="Chart overlays">
          {legend.map((l) => (
            <li key={`${l.kind}-${l.price}`} className="inline-flex items-center gap-1">
              <span className={cn("h-0.5 w-3 rounded-full", LEVEL_SWATCH[l.kind])} aria-hidden="true" />
              <span>{l.label}</span>
              <span className="font-num tabular-nums text-foreground">{formatNumberIN(l.price, l.price % 1 ? 2 : 0)}</span>
            </li>
          ))}
          {overlays.expectedMoveCone && (
            <li className="inline-flex items-center gap-1">
              <span className="h-0.5 w-3 rounded-full bg-info" aria-hidden="true" />
              <span>1σ / 2σ cone to {formatDateIST(overlays.expectedMoveCone.expiry)} at {(overlays.expectedMoveCone.iv * 100).toFixed(1)}% IV</span>
            </li>
          )}
          {overlayNote && <li className="basis-full text-[10.5px]">{overlayNote}</li>}
        </ul>
      )}
    </div>
  );
}

/**
 * Full interactive stock chart component.
 * Can render inline (as a Card) or as a Sheet (drawer).
 */
export function StockChart({
  symbol,
  inline = false,
  height = 340,
  asSheet = false,
  open = false,
  onOpenChange,
  expectedMoveBands,
  levels,
  expectedMoveCone,
  breakevens,
  overlayNote,
  keyLevels,
  defaultRange,
}: StockChartProps) {
  const overlayProps = { expectedMoveBands, levels, expectedMoveCone, breakevens, overlayNote, keyLevels, defaultRange };
  if (asSheet) {
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent side="bottom" className="h-[480px]">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2 text-base">
              <BarChart3 className="h-4 w-4 text-primary" />
              {symbol} price chart
            </SheetTitle>
            <SheetDescription className="sr-only">Price chart for {symbol}</SheetDescription>
          </SheetHeader>
          <div className="mt-3">
            <ChartCore symbol={symbol} height={380} {...overlayProps} />
          </div>
        </SheetContent>
      </Sheet>
    );
  }

  if (inline) {
    return <ChartCore symbol={symbol} height={height} {...overlayProps} />;
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-primary" />
          {symbol} price chart
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ChartCore symbol={symbol} height={height} {...overlayProps} />
      </CardContent>
    </Card>
  );
}
