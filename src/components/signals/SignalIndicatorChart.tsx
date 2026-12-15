import { useEffect, useMemo, useRef, useState } from "react";
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  HistogramSeries,
  LineSeries,
  LineStyle,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type Time,
} from "lightweight-charts";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  BarChart3,
  Calendar,
  CandlestickChart,
  ChevronLeft,
  ChevronRight,
  Layers,
  Maximize2,
  Minimize2,
  RotateCcw,
  TrendingDown,
  TrendingUp,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getChartColors, useChartThemeKey } from "@/hooks/useIsDark";
import {
  axisProps,
  chartColors,
  gridProps,
  legendStyle,
  resolveTokenColor,
  seriesColor,
  tooltipCursor,
  tooltipItemStyle,
  tooltipLabelStyle,
  tooltipStyle,
} from "@/lib/chartTheme";
import { formatCompactIN } from "@/lib/options";
import {
  toIstParts,
  type ActiveTradeState,
  type BasketBarPoint,
  type IntradayTradeEvent,
  type OptionCandle,
  type SideEvaluation,
  type SignalConfig,
  type SuperTrendPoint,
} from "@/lib/signals/niftySignalEngine";
import { cn } from "@/lib/utils";
import {
  buildSignalMarkers,
  CHART_DAY_SCOPE_OPTIONS,
  computeBasketZoomRange,
  computeZoomedLogicalRange,
  panBasketZoomRange,
  prepareChartSeriesData,
  toLwColor,
  type ChartViewMode,
  type PreparedSignalBar,
  type SessionScope,
} from "./signalChartData";

export interface SignalIndicatorChartProps {
  evalCeStrike: number;
  evalPeStrike: number;
  ceCandles: OptionCandle[];
  peCandles: OptionCandle[];
  callEval: SideEvaluation;
  putEval: SideEvaluation;
  activeCallTrade: ActiveTradeState | null;
  activePutTrade: ActiveTradeState | null;
  timeline: IntradayTradeEvent[];
  basketSeries: BasketBarPoint[];
  basketStrikes?: number[];
  config: SignalConfig;
  sessionDateIst: string;
  isReplaying: boolean;
  availableDates?: string[];
  selectedDate?: string;
  onSelectDate?: (dateIst: string) => void;
}

interface IndicatorFlags {
  superTrend: boolean;
  vwap: boolean;
  atr: boolean;
  oiChange: boolean;
  prevHigh: boolean;
  srLevels: boolean;
  tradeLevels: boolean;
  signals: boolean;
  volume: boolean;
}

const DEFAULT_INDICATORS: IndicatorFlags = {
  superTrend: true,
  vwap: true,
  atr: true,
  oiChange: true,
  prevHigh: false,
  srLevels: true,
  tradeLevels: true,
  signals: true,
  volume: true,
};

const TOKEN_FALLBACK = {
  dark: {
    info: "hsl(211 78% 68%)",
    warning: "hsl(38 92% 60%)",
    muted: "hsl(72 6% 64%)",
    grid: "hsl(212 14% 12%)",
    chart2: "hsl(211 78% 68%)",
    chart3: "hsl(271 76% 68%)",
    primary: "hsl(17.9 85.5% 53.9%)",
  },
  light: {
    info: "hsl(212.6 80% 33.3%)",
    warning: "hsl(35 90% 42%)",
    muted: "hsl(337 10% 40%)",
    grid: "hsl(54 14% 89%)",
    chart2: "hsl(212.6 80% 33.3%)",
    chart3: "hsl(271 60% 45%)",
    primary: "hsl(17.9 85.5% 53.9%)",
  },
} as const;

const finitePos = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

function getLwPalette(isDark: boolean) {
  const c = getChartColors(isDark);
  const fb = TOKEN_FALLBACK[isDark ? "dark" : "light"];
  return {
    bullish: toLwColor(c.bullish),
    bearish: toLwColor(c.bearish),
    primary: toLwColor(c.primary),
    text: toLwColor(c.text),
    grid: toLwColor(resolveTokenColor("chart-grid", fb.grid, 0.6)),
    crosshair: toLwColor(resolveTokenColor("muted-foreground", fb.muted, 0.5)),
    info: toLwColor(resolveTokenColor("info", fb.info)),
    warning: toLwColor(resolveTokenColor("warning", fb.warning)),
    muted: toLwColor(resolveTokenColor("muted-foreground", fb.muted, 0.65)),
    atr: toLwColor(resolveTokenColor("chart-3", fb.chart3)),
    volUp: toLwColor(`hsl(${c.bullishRaw} / 0.28)`),
    volDown: toLwColor(`hsl(${c.bearishRaw} / 0.24)`),
  };
}

function fmtPrice(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return v.toFixed(digits);
}

interface TogglePillDef {
  key: keyof IndicatorFlags;
  label: string;
  swatchClass: string;
}

export function SignalIndicatorChart({
  evalCeStrike,
  evalPeStrike,
  ceCandles,
  peCandles,
  callEval,
  putEval,
  activeCallTrade,
  activePutTrade,
  timeline,
  basketSeries,
  basketStrikes,
  config,
  sessionDateIst,
  isReplaying,
  availableDates,
  selectedDate,
  onSelectDate,
}: SignalIndicatorChartProps) {
  const [view, setView] = useState<ChartViewMode>("CE");
  const [sessionScope, setSessionScope] = useState<SessionScope>("today");
  const [indicators, setIndicators] = useState<IndicatorFlags>(DEFAULT_INDICATORS);
  const [hoveredTime, setHoveredTime] = useState<number | null>(null);
  const [isCandleZoomed, setIsCandleZoomed] = useState(false);
  const [basketRange, setBasketRange] = useState<[number, number] | null>(null);
  const [oiChartMode, setOiChartMode] = useState<"total" | "strikes-ce" | "strikes-pe">("total");
  const [isFullWindow, setIsFullWindow] = useState(false);
  const [viewportHeight, setViewportHeight] = useState(() =>
    typeof window !== "undefined" ? window.innerHeight : 800,
  );

  const themeKey = useChartThemeKey();
  const isDark = themeKey.startsWith("dark");

  const activeLeg: "CE" | "PE" = view === "PE" ? "PE" : "CE";
  const activeStrike = activeLeg === "CE" ? evalCeStrike : evalPeStrike;
  const activeEval = activeLeg === "CE" ? callEval : putEval;
  const activeTrade = activeLeg === "CE" ? activeCallTrade : activePutTrade;
  const rawCandles = activeLeg === "CE" ? ceCandles : peCandles;

  const { bars, hasPriorSession, availableSessionCount } = useMemo(
    () => prepareChartSeriesData(rawCandles, sessionDateIst, config, sessionScope),
    [rawCandles, sessionDateIst, config, sessionScope],
  );

  const barByTime = useMemo(() => {
    const map = new Map<number, PreparedSignalBar>();
    for (const b of bars) map.set(b.candle.time, b);
    return map;
  }, [bars]);

  const visibleTimes = useMemo(() => new Set(bars.map((b) => b.candle.time)), [bars]);

  const displayBar = useMemo(() => {
    if (bars.length === 0) return null;
    if (hoveredTime !== null) {
      const hit = barByTime.get(hoveredTime);
      if (hit) return hit;
    }
    return bars[bars.length - 1];
  }, [bars, hoveredTime, barByTime]);

  const basketByTime = useMemo(() => {
    const map = new Map<number, BasketBarPoint>();
    for (const pt of basketSeries) map.set(pt.time, pt);
    return map;
  }, [basketSeries]);

  const displayBasketPt = useMemo(() => {
    if (displayBar) {
      const hit = basketByTime.get(displayBar.candle.time);
      if (hit) return hit;
    }
    return basketSeries.length > 0 ? basketSeries[basketSeries.length - 1] : null;
  }, [displayBar, basketByTime, basketSeries]);

  const resolvedStrikes = useMemo(() => {
    if (basketStrikes && basketStrikes.length > 0) return basketStrikes;
    const sample = basketSeries.find((pt) => pt.perStrikeOi)?.perStrikeOi;
    return sample ? Object.keys(sample).map(Number).sort((a, b) => a - b) : [];
  }, [basketStrikes, basketSeries]);

  const toggleIndicator = (key: keyof IndicatorFlags) => {
    setIndicators((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Clear stale hover timestamp when switching legs/views
  useEffect(() => {
    setHoveredTime(null);
  }, [view, sessionScope]);

  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const stSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const vwapSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const prevHighSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const atrSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const peOiSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const ceOiSeriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const fittedKeyRef = useRef<string>("");
  const userZoomedRef = useRef(false);
  const programmaticRangeRef = useRef(false);
  const savedLogicalRangeRef = useRef<{ from: number; to: number } | null>(null);

  // Full-window Escape key, viewport resize tracking & body scroll lock
  useEffect(() => {
    if (!isFullWindow) return;
    setViewportHeight(window.innerHeight);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsFullWindow(false);
    };
    const onResize = () => setViewportHeight(window.innerHeight);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
    };
  }, [isFullWindow]);

  const hasCandles = view !== "BASKET" && bars.length > 0;
  const showOiPane = indicators.oiChange && basketSeries.length > 0;
  const chartHeight = isFullWindow
    ? Math.max(440, viewportHeight - 220)
    : 290 + (indicators.atr ? 85 : 0) + (showOiPane ? 95 : 0);

  // 1. Create / recreate lightweight-charts instance when layout, theme, or ATR pane changes
  useEffect(() => {
    const container = chartContainerRef.current;
    if (!container || !hasCandles) return;

    const pal = getLwPalette(isDark);

    let chart: IChartApi;
    try {
      chart = createChart(container, {
        width: Math.max(container.clientWidth, 300),
        height: chartHeight,
        layout: {
          background: { type: ColorType.Solid, color: "transparent" },
          textColor: pal.text,
          fontFamily: "'Inter', 'SF Pro', system-ui, sans-serif",
          fontSize: 11,
        },
        grid: {
          vertLines: { color: pal.grid },
          horzLines: { color: pal.grid },
        },
        crosshair: {
          vertLine: { color: pal.crosshair, width: 1, style: LineStyle.Dashed, labelBackgroundColor: pal.primary },
          horzLine: { color: pal.crosshair, width: 1, style: LineStyle.Dashed, labelBackgroundColor: pal.primary },
        },
        localization: {
          timeFormatter: (time: Time) => {
            if (typeof time === "number") {
              const p = toIstParts(time);
              return `${p.date.slice(5)} ${p.hhmm} IST`;
            }
            return String(time);
          },
        },
        rightPriceScale: {
          borderVisible: false,
          scaleMargins: { top: 0.08, bottom: 0.22 },
        },
        timeScale: {
          borderVisible: false,
          timeVisible: true,
          secondsVisible: false,
          rightOffset: 3,
          minBarSpacing: 1.5,
          maxBarSpacing: 50,
          tickMarkFormatter: (time: Time) => {
            if (typeof time !== "number") return null;
            const p = toIstParts(time);
            return p.hhmm === "09:15" ? `${p.date.slice(5)} ${p.hhmm}` : p.hhmm;
          },
        },
        handleScroll: {
          mouseWheel: true,
          pressedMouseMove: true,
          horzTouchDrag: true,
          vertTouchDrag: true,
        },
        handleScale: {
          mouseWheel: true,
          pinch: true,
          axisPressedMouseMove: { time: true, price: true },
          axisDoubleClickReset: { time: true, price: true },
        },
      });
    } catch {
      // Headless JSDOM environments without a 2D canvas context skip native canvas rendering gracefully
      return;
    }

    chartRef.current = chart;

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: pal.bullish,
      downColor: pal.bearish,
      borderUpColor: pal.bullish,
      borderDownColor: pal.bearish,
      wickUpColor: pal.bullish,
      wickDownColor: pal.bearish,
    });
    candleSeriesRef.current = candleSeries;
    markersRef.current = createSeriesMarkers(candleSeries, []);

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: "volume" },
      priceScaleId: "volume",
    });
    volumeSeries.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    volumeSeriesRef.current = volumeSeries;

    const stSeries = chart.addSeries(LineSeries, {
      lineWidth: 2,
      crosshairMarkerVisible: true,
      crosshairMarkerRadius: 3,
      priceLineVisible: false,
      lastValueVisible: true,
      title: `ST(${config.stPeriod},${config.stMultiplier})`,
    });
    stSeriesRef.current = stSeries;

    const vwapSeries = chart.addSeries(LineSeries, {
      color: pal.info,
      lineWidth: 2,
      lineStyle: LineStyle.Solid,
      crosshairMarkerVisible: true,
      crosshairMarkerRadius: 3,
      priceLineVisible: false,
      lastValueVisible: true,
      title: "VWAP",
    });
    vwapSeriesRef.current = vwapSeries;

    const prevHighSeries = chart.addSeries(LineSeries, {
      color: pal.muted,
      lineWidth: 1,
      lineStyle: LineStyle.Dotted,
      crosshairMarkerVisible: false,
      priceLineVisible: false,
      lastValueVisible: false,
      title: "Ref(H,-1)",
    });
    prevHighSeriesRef.current = prevHighSeries;

    if (indicators.atr) {
      const atrSeries = chart.addSeries(
        LineSeries,
        {
          color: pal.atr,
          lineWidth: 2,
          crosshairMarkerVisible: true,
          crosshairMarkerRadius: 3,
          priceLineVisible: false,
          lastValueVisible: true,
          title: `ATR(${config.atrPeriod})`,
        },
        1,
      );
      atrSeriesRef.current = atrSeries;
      const panes = chart.panes();
      if (panes[1]) panes[1].setHeight(isFullWindow ? 105 : 80);
    } else {
      atrSeriesRef.current = null;
    }

    if (showOiPane) {
      const oiPaneIdx = indicators.atr ? 2 : 1;
      const oiPriceFormat = {
        type: "custom" as const,
        formatter: (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}L`,
      };
      const peOiSeries = chart.addSeries(
        LineSeries,
        {
          color: pal.bullish,
          lineWidth: 2,
          crosshairMarkerVisible: true,
          crosshairMarkerRadius: 3,
          priceLineVisible: false,
          lastValueVisible: true,
          title: "PE OI Δ(5S)",
          priceFormat: oiPriceFormat,
        },
        oiPaneIdx,
      );
      peOiSeries.createPriceLine({
        price: 0,
        color: pal.muted,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: false,
        title: "",
      });
      peOiSeriesRef.current = peOiSeries;

      const ceOiSeries = chart.addSeries(
        LineSeries,
        {
          color: pal.bearish,
          lineWidth: 2,
          crosshairMarkerVisible: true,
          crosshairMarkerRadius: 3,
          priceLineVisible: false,
          lastValueVisible: true,
          title: "CE OI Δ(5S)",
          priceFormat: oiPriceFormat,
        },
        oiPaneIdx,
      );
      ceOiSeriesRef.current = ceOiSeries;

      const panes = chart.panes();
      if (panes[oiPaneIdx]) panes[oiPaneIdx].setHeight(isFullWindow ? 120 : 90);
    } else {
      peOiSeriesRef.current = null;
      ceOiSeriesRef.current = null;
    }

    fittedKeyRef.current = "";

    const handleCrosshair = (param: { time?: Time }) => {
      if (typeof param.time === "number") {
        setHoveredTime(param.time);
      } else {
        setHoveredTime(null);
      }
    };
    chart.subscribeCrosshairMove(handleCrosshair);

    const handleVisibleRangeChange = () => {
      if (programmaticRangeRef.current) return;
      if (!userZoomedRef.current) {
        userZoomedRef.current = true;
        setIsCandleZoomed(true);
      }
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(handleVisibleRangeChange);

    const resizeObserver = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && w > 0) chart.applyOptions({ width: w });
    });
    resizeObserver.observe(container);

    return () => {
      if (userZoomedRef.current) {
        const curRange = chart.timeScale().getVisibleLogicalRange();
        if (curRange) savedLogicalRangeRef.current = { from: curRange.from, to: curRange.to };
      }
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleVisibleRangeChange);
      chart.unsubscribeCrosshairMove(handleCrosshair);
      resizeObserver.disconnect();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      stSeriesRef.current = null;
      vwapSeriesRef.current = null;
      prevHighSeriesRef.current = null;
      volumeSeriesRef.current = null;
      atrSeriesRef.current = null;
      peOiSeriesRef.current = null;
      ceOiSeriesRef.current = null;
      markersRef.current = null;
      priceLinesRef.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- series data & height updates run in separate effects
  }, [hasCandles, themeKey, indicators.atr, showOiPane, config.stPeriod, config.stMultiplier, config.atrPeriod]);

  // Keep chart width/height synced cleanly when toggling full-window or resizing viewport
  useEffect(() => {
    const chart = chartRef.current;
    const container = chartContainerRef.current;
    if (!chart) return;
    chart.applyOptions({
      height: chartHeight,
      ...(container && container.clientWidth > 0 ? { width: container.clientWidth } : {}),
    });
    const panes = chart.panes();
    if (indicators.atr && panes[1]) {
      panes[1].setHeight(isFullWindow ? 105 : 80);
    }
    if (showOiPane) {
      const oiPaneIdx = indicators.atr ? 2 : 1;
      if (panes[oiPaneIdx]) panes[oiPaneIdx].setHeight(isFullWindow ? 120 : 90);
    }
  }, [chartHeight, isFullWindow, indicators.atr, showOiPane]);

  // 2. Push candle & indicator series data whenever bars or indicator visibility changes
  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    if (!chart || !candleSeries || bars.length === 0) return;

    const pal = getLwPalette(isDark);
    const fitKey = `${activeLeg}:${activeStrike}:${sessionDateIst}:${sessionScope}:${config.timeframe}`;
    const keyChanged = fittedKeyRef.current !== fitKey;
    if (keyChanged) {
      userZoomedRef.current = false;
      savedLogicalRangeRef.current = null;
      setIsCandleZoomed(false);
    }
    const shouldPreserveRange = !keyChanged && (userZoomedRef.current || !isReplaying);
    const visibleRange = shouldPreserveRange
      ? (savedLogicalRangeRef.current ?? chart.timeScale().getVisibleLogicalRange())
      : null;

    candleSeries.setData(
      bars.map((b) => ({
        time: b.candle.time as Time,
        open: b.candle.open,
        high: b.candle.high,
        low: b.candle.low,
        close: b.candle.close,
      })),
    );

    if (volumeSeriesRef.current) {
      volumeSeriesRef.current.applyOptions({ visible: indicators.volume });
      volumeSeriesRef.current.setData(
        indicators.volume
          ? bars
              .filter((b) => (b.candle.volume ?? 0) > 0)
              .map((b) => ({
                time: b.candle.time as Time,
                value: b.candle.volume ?? 0,
                color: b.candle.close >= b.candle.open ? pal.volUp : pal.volDown,
              }))
          : [],
      );
    }

    if (stSeriesRef.current) {
      stSeriesRef.current.applyOptions({
        visible: indicators.superTrend,
        title: `ST(${config.stPeriod},${config.stMultiplier})`,
      });
      stSeriesRef.current.setData(
        indicators.superTrend
          ? bars
              .filter((b): b is PreparedSignalBar & { st: SuperTrendPoint } => b.st !== null)
              .map((b) => ({
                time: b.candle.time as Time,
                value: b.st.value,
                color: b.st.direction === 1 ? pal.bullish : pal.bearish,
              }))
          : [],
      );
    }

    if (vwapSeriesRef.current) {
      vwapSeriesRef.current.applyOptions({ visible: indicators.vwap });
      vwapSeriesRef.current.setData(
        indicators.vwap
          ? bars
              .filter((b): b is PreparedSignalBar & { vwap: number } => b.vwap !== null)
              .map((b) => ({
                time: b.candle.time as Time,
                value: b.vwap,
              }))
          : [],
      );
    }

    if (prevHighSeriesRef.current) {
      prevHighSeriesRef.current.applyOptions({ visible: indicators.prevHigh });
      prevHighSeriesRef.current.setData(
        indicators.prevHigh
          ? bars
              .filter((b): b is PreparedSignalBar & { prevHigh: number } => b.prevHigh !== null)
              .map((b) => ({
                time: b.candle.time as Time,
                value: b.prevHigh,
              }))
          : [],
      );
    }

    if (atrSeriesRef.current) {
      atrSeriesRef.current.applyOptions({
        visible: indicators.atr,
        title: `ATR(${config.atrPeriod})`,
      });
      atrSeriesRef.current.setData(
        indicators.atr
          ? bars
              .filter((b): b is PreparedSignalBar & { atr: number } => b.atr !== null)
              .map((b) => ({
                time: b.candle.time as Time,
                value: b.atr,
              }))
          : [],
      );
    }

    if (peOiSeriesRef.current && ceOiSeriesRef.current) {
      const minTime = bars[0].candle.time;
      const maxTime = bars[bars.length - 1].candle.time;
      const oiMap = new Map<number, BasketBarPoint>();
      for (const pt of basketSeries) {
        if (pt.time >= minTime && pt.time <= maxTime) {
          oiMap.set(pt.time, pt);
        }
      }
      const oiPoints = [...oiMap.values()].sort((a, b) => a.time - b.time);
      peOiSeriesRef.current.applyOptions({ visible: showOiPane });
      ceOiSeriesRef.current.applyOptions({ visible: showOiPane });
      if (showOiPane) {
        peOiSeriesRef.current.setData(
          oiPoints.map((pt) => ({
            time: pt.time as Time,
            value: Number((pt.peOiChange / 100_000).toFixed(3)),
          })),
        );
        ceOiSeriesRef.current.setData(
          oiPoints.map((pt) => ({
            time: pt.time as Time,
            value: Number((pt.ceOiChange / 100_000).toFixed(3)),
          })),
        );
      } else {
        peOiSeriesRef.current.setData([]);
        ceOiSeriesRef.current.setData([]);
      }
    }

    if (markersRef.current) {
      const markerColors = {
        bullish: pal.bullish,
        bearish: pal.bearish,
        info: pal.info,
        warning: pal.warning,
      };
      markersRef.current.setMarkers(
        indicators.signals
          ? buildSignalMarkers(timeline, activeLeg, config.tradeMode, visibleTimes, markerColors)
          : [],
      );
    }

    programmaticRangeRef.current = true;
    try {
      if (visibleRange) {
        chart.timeScale().setVisibleLogicalRange(visibleRange);
      } else {
        chart.timeScale().fitContent();
      }
      fittedKeyRef.current = fitKey;
      savedLogicalRangeRef.current = null;
    } finally {
      programmaticRangeRef.current = false;
    }
  }, [
    bars,
    activeLeg,
    activeStrike,
    sessionDateIst,
    sessionScope,
    config.timeframe,
    config.stPeriod,
    config.stMultiplier,
    config.atrPeriod,
    config.tradeMode,
    indicators,
    timeline,
    visibleTimes,
    basketSeries,
    showOiPane,
    isDark,
    themeKey,
    isReplaying,
    hasCandles,
  ]);

  // 3. Redraw horizontal S/R & Trade SL/TSL/TG price lines
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    if (!candleSeries || bars.length === 0) return;

    for (const pl of priceLinesRef.current) {
      candleSeries.removePriceLine(pl);
    }
    const nextLines: IPriceLine[] = [];
    const pal = getLwPalette(isDark);

    if (indicators.srLevels) {
      const dl = activeEval.metrics.dailyLevels;
      const srDefs: Array<{ price: number | null; title: string; color: string; style: LineStyle }> = [
        { price: dl.prevDayHigh, title: "PDH", color: pal.bearish, style: LineStyle.Dashed },
        { price: dl.prevDayLow, title: "PDL", color: pal.bullish, style: LineStyle.Dashed },
        { price: dl.prevDayClose, title: "PDC", color: pal.muted, style: LineStyle.Dotted },
        { price: dl.dayOpen, title: "Open", color: pal.info, style: LineStyle.SparseDotted },
      ];
      for (const s of srDefs) {
        if (!finitePos(s.price)) continue;
        nextLines.push(
          candleSeries.createPriceLine({
            price: s.price,
            color: s.color,
            lineWidth: 1,
            lineStyle: s.style,
            axisLabelVisible: true,
            title: s.title,
          }),
        );
      }
    }

    if (indicators.tradeLevels) {
      if (activeTrade?.status === "OPEN" && activeTrade.side === activeLeg) {
        const defs = [
          { price: activeTrade.entryPrice, title: "Entry", color: pal.info, style: LineStyle.Solid, width: 1 as const },
          { price: activeTrade.initialSl, title: "Init SL", color: pal.bearish, style: LineStyle.Dashed, width: 1 as const },
          { price: activeTrade.tsl, title: "TSL", color: pal.warning, style: LineStyle.Solid, width: 2 as const },
          {
            price: activeTrade.target,
            title: activeTrade.targetExtended ? "Target (Extended → TSL)" : "Target",
            color: pal.bullish,
            style: LineStyle.Solid,
            width: 2 as const,
          },
        ];
        for (const d of defs) {
          if (!finitePos(d.price)) continue;
          nextLines.push(
            candleSeries.createPriceLine({
              price: d.price,
              color: d.color,
              lineWidth: d.width,
              lineStyle: d.style,
              axisLabelVisible: true,
              title: d.title,
            }),
          );
        }
      } else if (config.tradeMode === "buy") {
        const { initialSl, target } = activeEval.projectedLevels;
        if (finitePos(initialSl)) {
          nextLines.push(
            candleSeries.createPriceLine({
              price: initialSl,
              color: pal.bearish,
              lineWidth: 1,
              lineStyle: LineStyle.SparseDotted,
              axisLabelVisible: true,
              title: "Proj SL",
            }),
          );
        }
        if (finitePos(target)) {
          nextLines.push(
            candleSeries.createPriceLine({
              price: target,
              color: pal.bullish,
              lineWidth: 1,
              lineStyle: LineStyle.SparseDotted,
              axisLabelVisible: true,
              title: "Proj TG",
            }),
          );
        }
      }
    }

    priceLinesRef.current = nextLines;
  }, [
    bars.length,
    indicators.srLevels,
    indicators.tradeLevels,
    activeEval,
    activeTrade,
    activeLeg,
    config.tradeMode,
    isDark,
    themeKey,
    hasCandles,
  ]);

  const basketChartData = useMemo(
    () =>
      basketSeries.map((pt) => {
        const row: Record<string, number | string> = {
          time: pt.time,
          timeIst: toIstParts(pt.time).hhmm,
          cePct: Number(pt.cePriceChangePct.toFixed(2)),
          pePct: Number(pt.pePriceChangePct.toFixed(2)),
          diffPct: Number(pt.priceChangeDiff.toFixed(2)),
          ceOiLakhs: Number((pt.ceOiChange / 100_000).toFixed(2)),
          peOiLakhs: Number((pt.peOiChange / 100_000).toFixed(2)),
        };
        if (pt.perStrikeOi) {
          for (const s of resolvedStrikes) {
            const entry = pt.perStrikeOi[s];
            row[`ceOi_${s}`] = entry ? Number((entry.ceOiChange / 100_000).toFixed(2)) : 0;
            row[`peOi_${s}`] = entry ? Number((entry.peOiChange / 100_000).toFixed(2)) : 0;
          }
        }
        return row;
      }),
    [basketSeries, resolvedStrikes],
  );

  // Reset basket zoom if dataset shrinks below current slice
  useEffect(() => {
    setBasketRange((cur) => {
      if (!cur) return null;
      if (basketChartData.length <= 4 || cur[1] >= basketChartData.length) return null;
      return cur;
    });
  }, [basketChartData.length, config.timeframe]);

  const visibleBasketData = useMemo(() => {
    if (!basketRange) return basketChartData;
    return basketChartData.slice(basketRange[0], basketRange[1] + 1);
  }, [basketChartData, basketRange]);

  const handleZoom = (direction: "in" | "out") => {
    if (view === "BASKET") {
      setBasketRange((cur) => computeBasketZoomRange(cur, basketChartData.length, direction));
      return;
    }
    const chart = chartRef.current;
    if (!chart || bars.length === 0) return;
    const currentRange = chart.timeScale().getVisibleLogicalRange() ?? {
      from: 0,
      to: Math.max(1, bars.length - 1),
    };
    const nextRange = computeZoomedLogicalRange(currentRange, bars.length, direction);
    userZoomedRef.current = true;
    setIsCandleZoomed(true);
    programmaticRangeRef.current = true;
    try {
      chart.timeScale().setVisibleLogicalRange(nextRange);
    } finally {
      programmaticRangeRef.current = false;
    }
  };

  const handleResetZoom = () => {
    if (view === "BASKET") {
      setBasketRange(null);
      return;
    }
    const chart = chartRef.current;
    userZoomedRef.current = false;
    savedLogicalRangeRef.current = null;
    setIsCandleZoomed(false);
    if (!chart) return;
    programmaticRangeRef.current = true;
    try {
      chart.timeScale().fitContent();
      chart.priceScale("right", 0).applyOptions({ autoScale: true });
      if (indicators.atr) {
        chart.priceScale("right", 1).applyOptions({ autoScale: true });
      }
      if (showOiPane) {
        chart.priceScale("right", indicators.atr ? 2 : 1).applyOptions({ autoScale: true });
      }
    } finally {
      programmaticRangeRef.current = false;
    }
  };

  const handleBasketPan = (direction: "left" | "right") => {
    setBasketRange((cur) => {
      if (!cur) return null;
      return panBasketZoomRange(cur, basketChartData.length, direction);
    });
  };

  const hasChartData = view === "BASKET" ? basketChartData.length > 0 : bars.length > 0;
  const isZoomed = view === "BASKET" ? basketRange !== null : isCandleZoomed;

  const togglePills: TogglePillDef[] = [
    { key: "superTrend", label: `ST(${config.stPeriod},${config.stMultiplier})`, swatchClass: "bg-bullish" },
    { key: "vwap", label: "VWAP", swatchClass: "bg-info" },
    { key: "atr", label: `ATR(${config.atrPeriod})`, swatchClass: "bg-chart-3" },
    { key: "oiChange", label: "OI (5-Strike)", swatchClass: "bg-chart-put" },
    { key: "prevHigh", label: "Ref(H,-1)", swatchClass: "bg-muted-foreground" },
    { key: "srLevels", label: "PDH/PDL/Open", swatchClass: "bg-bearish" },
    { key: "tradeLevels", label: "SL/TSL/TG", swatchClass: "bg-warning" },
    { key: "signals", label: "Signals", swatchClass: "bg-primary" },
    { key: "volume", label: "Vol", swatchClass: "bg-muted-foreground/60" },
  ];

  const dl = activeEval.metrics.dailyLevels;

  return (
    <div
      data-testid={isFullWindow ? "signal-chart-full-window" : undefined}
      className={cn(
        isFullWindow &&
          "fixed inset-0 z-50 flex flex-col overflow-y-auto bg-background p-3 sm:p-5",
      )}
    >
      <Card className={cn(isFullWindow && "flex flex-1 flex-col shadow-float")}>
      <CardHeader className="pb-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <CandlestickChart className="h-4 w-4 text-primary" aria-hidden="true" />
            <CardTitle className="text-sm font-semibold">
              Signal &amp; Indicators Graph
            </CardTitle>
            {view !== "BASKET" ? (
              <Badge variant="outline" className="font-num text-xs">
                NIFTY {activeStrike > 0 ? activeStrike : "—"} {activeLeg} · {config.timeframe}
              </Badge>
            ) : (
              <Badge variant="outline" className="font-num text-xs">
                5-Strike Basket % &amp; OI · {config.timeframe}
              </Badge>
            )}
            {view !== "BASKET" && config.tradeMode === "sell" && (
              <Badge variant="secondary" className="text-[10px]">
                Signal leg (sells {activeLeg === "CE" ? "PE" : "CE"})
              </Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div
              role="group"
              aria-label="Chart series selector"
              className="inline-flex h-8 items-center rounded-md border border-input bg-background p-0.5"
            >
              <Button
                type="button"
                size="sm"
                variant={view === "CE" ? "default" : "ghost"}
                onClick={() => setView("CE")}
                aria-pressed={view === "CE"}
                className={cn("h-7 px-2.5 font-num text-xs", view !== "CE" && "text-muted-foreground hover:text-foreground")}
              >
                <TrendingUp className="mr-1 h-3 w-3 text-bullish" aria-hidden="true" />
                {evalCeStrike > 0 ? `${evalCeStrike} CE` : "CALL (CE)"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant={view === "PE" ? "default" : "ghost"}
                onClick={() => setView("PE")}
                aria-pressed={view === "PE"}
                className={cn("h-7 px-2.5 font-num text-xs", view !== "PE" && "text-muted-foreground hover:text-foreground")}
              >
                <TrendingDown className="mr-1 h-3 w-3 text-bearish" aria-hidden="true" />
                {evalPeStrike > 0 ? `${evalPeStrike} PE` : "PUT (PE)"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant={view === "BASKET" ? "default" : "ghost"}
                onClick={() => setView("BASKET")}
                aria-pressed={view === "BASKET"}
                className={cn("h-7 px-2.5 text-xs", view !== "BASKET" && "text-muted-foreground hover:text-foreground")}
              >
                <BarChart3 className="mr-1 h-3 w-3" aria-hidden="true" />
                5-Strike Basket
              </Button>
            </div>

            {availableDates && availableDates.length > 0 && onSelectDate && (
              <Select
                value={selectedDate || sessionDateIst}
                onValueChange={(v) => onSelectDate(v === availableDates[0] ? "" : v)}
              >
                <SelectTrigger
                  className="h-8 w-[142px] font-num text-xs"
                  aria-label="Graph session date"
                  title="Select session date (up to 1 week)"
                >
                  <Calendar className="mr-1.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {availableDates.slice(0, 7).map((d, idx) => (
                    <SelectItem key={d} value={d} className="font-num text-xs">
                      {idx === 0 ? `${d} (Latest)` : d}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            {view !== "BASKET" && hasCandles && (
              <div
                role="group"
                aria-label="Chart day range"
                title={`Select chart span up to 1 week (${availableSessionCount} trading day${availableSessionCount === 1 ? "" : "s"} loaded)`}
                className="inline-flex h-8 items-center rounded-md border border-input bg-background p-0.5"
              >
                {CHART_DAY_SCOPE_OPTIONS.map((opt) => {
                  const active = sessionScope === opt.value;
                  const disabled = opt.days > 1 && !hasPriorSession;
                  return (
                    <Button
                      key={opt.value}
                      type="button"
                      size="sm"
                      variant={active ? "secondary" : "ghost"}
                      disabled={disabled}
                      onClick={() => setSessionScope(opt.value)}
                      aria-pressed={active}
                      title={
                        disabled
                          ? "Load multi-day candles in Live mode to view multiple days"
                          : opt.title
                      }
                      className="h-7 px-2 font-num text-xs"
                    >
                      {opt.label}
                    </Button>
                  );
                })}
              </div>
            )}

            <div
              role="group"
              aria-label="Chart zoom controls"
              title="Scroll / pinch to zoom · Drag to pan · Double-click axis to reset"
              className="inline-flex h-8 items-center rounded-md border border-input bg-background p-0.5"
            >
              {view === "BASKET" && basketRange !== null && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => handleBasketPan("left")}
                    disabled={basketRange[0] <= 0}
                    aria-label="Pan left"
                    title="Pan earlier"
                    className="h-7 px-1.5"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => handleBasketPan("right")}
                    disabled={basketRange[1] >= basketChartData.length - 1}
                    aria-label="Pan right"
                    title="Pan later"
                    className="h-7 px-1.5"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </>
              )}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => handleZoom("out")}
                disabled={!hasChartData || (view === "BASKET" && basketRange === null)}
                aria-label="Zoom out"
                title="Zoom out"
                className="h-7 px-2"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => handleZoom("in")}
                disabled={!hasChartData || (view === "BASKET" && basketChartData.length <= 5)}
                aria-label="Zoom in"
                title="Zoom in"
                className="h-7 px-2"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                size="sm"
                variant={isZoomed ? "secondary" : "ghost"}
                onClick={handleResetZoom}
                disabled={!hasChartData}
                aria-label="Reset zoom"
                title="Fit all bars / Reset zoom"
                className="h-7 px-2 text-xs"
              >
                <RotateCcw className="mr-1 h-3 w-3" />
                Fit
              </Button>
            </div>

            <Button
              type="button"
              size="sm"
              variant={isFullWindow ? "default" : "outline"}
              onClick={() => setIsFullWindow((prev) => !prev)}
              aria-pressed={isFullWindow}
              aria-label={isFullWindow ? "Exit full window" : "Open graph in full window"}
              title={isFullWindow ? "Exit full window (Esc)" : "Open graph in full window"}
              className="h-8 px-2.5 text-xs"
            >
              {isFullWindow ? (
                <>
                  <Minimize2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                  Exit Full
                </>
              ) : (
                <>
                  <Maximize2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                  Full Window
                </>
              )}
            </Button>
          </div>
        </div>

        {/* Indicator Toggle Chips & Live Crosshair Readout */}
        {view !== "BASKET" && (
          <div className="mt-2 flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Chart indicators">
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground mr-0.5">
                <Layers className="h-3 w-3" aria-hidden="true" />
                Indicators:
              </span>
              {togglePills.map((pill) => {
                const active = indicators[pill.key];
                return (
                  <button
                    key={pill.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleIndicator(pill.key)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-num text-[11px] transition-colors",
                      active
                        ? "border-border bg-secondary text-foreground font-medium"
                        : "border-border/50 bg-transparent text-muted-foreground opacity-60 hover:opacity-90",
                    )}
                  >
                    <span className={cn("h-2 w-2 rounded-full", pill.swatchClass)} aria-hidden="true" />
                    {pill.label}
                  </button>
                );
              })}
            </div>

            {displayBar && (
              <div
                aria-label="Candle and indicator readout"
                className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border/60 bg-muted/30 px-2.5 py-1.5 font-num text-[11px]"
              >
                <span className="font-semibold text-foreground">
                  {sessionScope !== "today" ? `${displayBar.dateIst} · ` : ""}
                  {displayBar.timeIst} IST
                </span>
                <span className="text-muted-foreground">
                  O <strong className="text-foreground">{fmtPrice(displayBar.candle.open)}</strong>
                </span>
                <span className="text-muted-foreground">
                  H <strong className="text-foreground">{fmtPrice(displayBar.candle.high)}</strong>
                </span>
                <span className="text-muted-foreground">
                  L <strong className="text-foreground">{fmtPrice(displayBar.candle.low)}</strong>
                </span>
                <span className="text-muted-foreground">
                  C{" "}
                  <strong className={displayBar.candle.close >= displayBar.candle.open ? "text-bullish" : "text-bearish"}>
                    {fmtPrice(displayBar.candle.close)}
                  </strong>
                </span>
                <span className="text-muted-foreground">
                  VWAP <strong className="text-info">{fmtPrice(displayBar.vwap)}</strong>
                </span>
                <span className="text-muted-foreground">
                  ST{" "}
                  <strong className={displayBar.st?.direction === 1 ? "text-bullish" : displayBar.st?.direction === -1 ? "text-bearish" : "text-foreground"}>
                    {fmtPrice(displayBar.st?.value)}
                    {displayBar.st ? (displayBar.st.direction === 1 ? " ↑" : " ↓") : ""}
                  </strong>
                </span>
                <span className="text-muted-foreground">
                  ATR <strong className="text-foreground">{fmtPrice(displayBar.atr)}</strong>
                </span>
                <span className="text-muted-foreground">
                  Ref(H,-1) <strong className="text-foreground">{fmtPrice(displayBar.prevHigh)}</strong>
                </span>
                {(displayBar.candle.volume ?? 0) > 0 && (
                  <span className="text-muted-foreground">
                    Vol <strong className="text-foreground">{formatCompactIN(displayBar.candle.volume ?? 0)}</strong>
                  </span>
                )}
                {displayBasketPt && (
                  <>
                    <span className="text-muted-foreground">
                      PE OI(5){" "}
                      <strong className="text-bullish">
                        {displayBasketPt.peOiChange >= 0 ? "+" : ""}
                        {(displayBasketPt.peOiChange / 100_000).toFixed(2)}L
                      </strong>
                    </span>
                    <span className="text-muted-foreground">
                      CE OI(5){" "}
                      <strong className="text-bearish">
                        {displayBasketPt.ceOiChange >= 0 ? "+" : ""}
                        {(displayBasketPt.ceOiChange / 100_000).toFixed(2)}L
                      </strong>
                    </span>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </CardHeader>

      <CardContent className={cn("space-y-2 pt-0", isFullWindow && "flex flex-1 flex-col")}>
        {view !== "BASKET" ? (
          bars.length > 0 ? (
            <>
              <div
                ref={chartContainerRef}
                data-testid="signal-indicator-chart-canvas"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "+" || e.key === "=") {
                    e.preventDefault();
                    handleZoom("in");
                  } else if (e.key === "-" || e.key === "_") {
                    e.preventDefault();
                    handleZoom("out");
                  } else if (e.key === "0") {
                    e.preventDefault();
                    handleResetZoom();
                  }
                }}
                aria-label="Signal candlestick and indicator chart. Use + or - keys, mouse wheel, or pinch to zoom."
                className="w-full overflow-hidden rounded-lg border border-border/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                style={{ minHeight: chartHeight }}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-num">
                  {indicators.srLevels && (
                    <>
                      <span>PDH: <strong className="text-foreground">₹{fmtPrice(dl.prevDayHigh, 1)}</strong></span>
                      <span>PDL: <strong className="text-foreground">₹{fmtPrice(dl.prevDayLow, 1)}</strong></span>
                      <span>PDC: <strong className="text-foreground">₹{fmtPrice(dl.prevDayClose, 1)}</strong></span>
                      <span>Open: <strong className="text-foreground">₹{fmtPrice(dl.dayOpen, 1)}</strong></span>
                    </>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-num">
                  {indicators.tradeLevels && activeTrade?.status === "OPEN" && activeTrade.side === activeLeg ? (
                    <>
                      <span>Entry: <strong className="text-info">₹{activeTrade.entryPrice.toFixed(1)}</strong></span>
                      <span>SL: <strong className="text-bearish">₹{activeTrade.initialSl.toFixed(1)}</strong></span>
                      <span>TSL: <strong className="text-warning">₹{activeTrade.tsl.toFixed(1)}</strong></span>
                      <span>TG: <strong className="text-bullish">₹{activeTrade.target.toFixed(1)}</strong></span>
                    </>
                  ) : indicators.tradeLevels && config.tradeMode === "buy" ? (
                    <>
                      <span>Proj SL: <strong className="text-bearish">₹{fmtPrice(activeEval.projectedLevels.initialSl, 1)}</strong></span>
                      <span>Proj TG: <strong className="text-bullish">₹{fmtPrice(activeEval.projectedLevels.target, 1)}</strong></span>
                    </>
                  ) : null}
                  <span className="font-sans text-[10.5px]">
                    Scroll / pinch or +/- to zoom · Drag to pan · Double-click axis to fit
                  </span>
                </div>
              </div>
            </>
          ) : (
            <div className="flex h-[220px] flex-col items-center justify-center rounded-lg border border-dashed border-border/70 px-4 text-center text-sm text-muted-foreground">
              <CandlestickChart className="mb-2 h-6 w-6 opacity-60" aria-hidden="true" />
              <p className="font-medium text-foreground">No option candles loaded yet for NIFTY {activeStrike > 0 ? `${activeStrike} ${activeLeg}` : activeLeg}</p>
              <p className="mt-1 max-w-md text-xs">
                Connect Upstox in Broker Settings for live intraday option candles, or switch the <strong>Signal mode</strong> above to a Replay scenario (e.g., CALL Buy / SELL Exit) to inspect candlesticks and indicators.
              </p>
            </div>
          )
        ) : basketChartData.length > 0 ? (
          <div className="grid gap-3 lg:grid-cols-2" data-testid="signal-basket-charts">
            <div className="rounded-lg border border-border/60 p-2.5">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="font-semibold">5-Strike Price Change % (vs 09:15)</span>
                <span className="font-num text-[11px] text-muted-foreground">
                  Threshold: +{config.minPremiumChangePct}% / Opp &lt; {config.oppMaxChangePct}%
                </span>
              </div>
              <figure
                className={cn(
                  "m-0 w-full",
                  isFullWindow ? "h-[340px] lg:h-[calc(100dvh-260px)] min-h-[300px]" : "h-[230px]",
                )}
                aria-label="5-Strike CE% vs PE% price change chart"
              >
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={visibleBasketData} syncId="signal-basket-sync" margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                    <CartesianGrid {...gridProps} />
                    <XAxis dataKey="timeIst" {...axisProps} minTickGap={18} />
                    <YAxis {...axisProps} width={44} tickFormatter={(v: number) => `${v}%`} />
                    <ReferenceLine y={0} stroke={chartColors.muted} strokeDasharray="3 3" />
                    <ReferenceLine y={config.minPremiumChangePct} stroke={chartColors.bullish} strokeDasharray="4 4" strokeOpacity={0.65} />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      labelStyle={tooltipLabelStyle}
                      itemStyle={tooltipItemStyle}
                      cursor={tooltipCursor}
                      labelFormatter={(label: string) => `${label} IST`}
                      formatter={(value: number, name: string) => [`${value >= 0 ? "+" : ""}${value.toFixed(2)}%`, name]}
                    />
                    <Legend wrapperStyle={legendStyle} />
                    <Line type="monotone" dataKey="cePct" name="CE Basket %" stroke={chartColors.bullish} strokeWidth={2} dot={false} isAnimationActive={false} />
                    <Line type="monotone" dataKey="pePct" name="PE Basket %" stroke={chartColors.bearish} strokeWidth={2} dot={false} isAnimationActive={false} />
                    <Line type="monotone" dataKey="diffPct" name="DIF (CE−PE)" stroke={chartColors.primary} strokeWidth={1.5} strokeDasharray="4 2" dot={false} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </figure>
            </div>

            <div className="rounded-lg border border-border/60 p-2.5">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold">5-Strike Intraday OI Change (Lakhs)</span>
                <div className="flex items-center gap-1.5">
                  {resolvedStrikes.length > 0 && (
                    <div
                      role="group"
                      aria-label="5-Strike OI display mode"
                      className="inline-flex h-6 items-center rounded border border-input bg-background p-0.5"
                    >
                      {(
                        [
                          { value: "total", label: "Total" },
                          { value: "strikes-ce", label: "5 Strikes CE" },
                          { value: "strikes-pe", label: "5 Strikes PE" },
                        ] as const
                      ).map((opt) => {
                        const active = oiChartMode === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setOiChartMode(opt.value)}
                            aria-pressed={active}
                            className={cn(
                              "rounded px-1.5 py-0.5 text-[10.5px] transition-colors",
                              active
                                ? "bg-secondary font-semibold text-foreground"
                                : "text-muted-foreground hover:text-foreground",
                            )}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <span className="font-num text-[11px] text-muted-foreground">
                    PUT OI &gt; CALL OI favors CALL
                  </span>
                </div>
              </div>
              <figure
                className={cn(
                  "m-0 w-full",
                  isFullWindow ? "h-[340px] lg:h-[calc(100dvh-260px)] min-h-[300px]" : "h-[230px]",
                )}
                aria-label="5-Strike Intraday CALL vs PUT OI change chart"
              >
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={visibleBasketData} syncId="signal-basket-sync" margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                    <CartesianGrid {...gridProps} />
                    <XAxis dataKey="timeIst" {...axisProps} minTickGap={18} />
                    <YAxis {...axisProps} width={48} tickFormatter={(v: number) => `${v}L`} />
                    <ReferenceLine y={0} stroke={chartColors.muted} strokeDasharray="3 3" />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      labelStyle={tooltipLabelStyle}
                      itemStyle={tooltipItemStyle}
                      cursor={tooltipCursor}
                      labelFormatter={(label: string) => `${label} IST`}
                      formatter={(value: number, name: string) => [`${value >= 0 ? "+" : ""}${value.toFixed(2)}L`, name]}
                    />
                    <Legend wrapperStyle={legendStyle} />
                    {oiChartMode === "total" ? (
                      <>
                        <Line type="monotone" dataKey="peOiLakhs" name="PUT OI Chg (L)" stroke={chartColors.put} strokeWidth={2} dot={false} isAnimationActive={false} />
                        <Line type="monotone" dataKey="ceOiLakhs" name="CALL OI Chg (L)" stroke={chartColors.call} strokeWidth={2} dot={false} isAnimationActive={false} />
                      </>
                    ) : (
                      resolvedStrikes.map((strike, idx) => {
                        const isCe = oiChartMode === "strikes-ce";
                        return (
                          <Line
                            key={strike}
                            type="monotone"
                            dataKey={isCe ? `ceOi_${strike}` : `peOi_${strike}`}
                            name={`${strike} ${isCe ? "CE" : "PE"} OI`}
                            stroke={seriesColor(idx)}
                            strokeWidth={2}
                            dot={false}
                            isAnimationActive={false}
                          />
                        );
                      })
                    )}
                  </LineChart>
                </ResponsiveContainer>
              </figure>
            </div>
          </div>
        ) : (
          <div className="flex h-[220px] flex-col items-center justify-center rounded-lg border border-dashed border-border/70 px-4 text-center text-sm text-muted-foreground">
            <BarChart3 className="mb-2 h-6 w-6 opacity-60" aria-hidden="true" />
            <p className="font-medium text-foreground">No 5-strike basket time series available yet</p>
            <p className="mt-1 max-w-md text-xs">
              Switch to a Replay scenario or connect Upstox to plot intraday CE% vs PE% and cumulative OI momentum.
            </p>
          </div>
        )}
      </CardContent>
      </Card>
    </div>
  );
}
