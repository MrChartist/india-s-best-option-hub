import type { SeriesMarker, Time } from "lightweight-charts";
import {
  computeAtr,
  computeSessionVwap,
  computeSuperTrend,
  toIstParts,
  type IntradayTradeEvent,
  type OptionCandle,
  type SignalConfig,
  type SignalTradeMode,
  type SuperTrendPoint,
} from "@/lib/signals/niftySignalEngine";

export type ChartViewMode = "CE" | "PE" | "BASKET";
export type SessionScope = "today" | "2d" | "3d" | "5d" | "1w" | "all";

export const CHART_DAY_SCOPE_OPTIONS: ReadonlyArray<{
  value: Exclude<SessionScope, "all">;
  label: string;
  days: number;
  title: string;
}> = [
  { value: "today", label: "1D", days: 1, title: "Selected session day (1 day)" },
  { value: "2d", label: "2D", days: 2, title: "Last 2 trading days" },
  { value: "3d", label: "3D", days: 3, title: "Last 3 trading days" },
  { value: "5d", label: "5D", days: 5, title: "Last 5 trading days (1 market week)" },
  { value: "1w", label: "1W", days: 7, title: "Up to 1 week (7 trading sessions)" },
];

const SESSION_SCOPE_DAYS: Record<Exclude<SessionScope, "all">, number> = {
  today: 1,
  "2d": 2,
  "3d": 3,
  "5d": 5,
  "1w": 7,
};

export interface PreparedSignalBar {
  candle: OptionCandle;
  timeIst: string;
  dateIst: string;
  st: SuperTrendPoint | null;
  vwap: number | null;
  atr: number | null;
  prevHigh: number | null;
}

/**
 * Convert CSS Color 4 `hsl(H S% L% [/ A])` strings into `rgb(r, g, b)` / `rgba(r, g, b, a)`
 * so lightweight-charts' ColorParser works uniformly in browsers and jsdom.
 */
export function toLwColor(color: string): string {
  const m =
    /^hsla?\(\s*([+-]?\d*\.?\d+)\s*[,\s]\s*([+-]?\d*\.?\d+)%\s*[,\s]\s*([+-]?\d*\.?\d+)%(?:\s*[/,]\s*([+-]?\d*\.?\d+)(%)?)?\s*\)$/i.exec(
      color.trim(),
    );
  if (!m) return color;
  const h = ((Number(m[1]) % 360) + 360) % 360;
  const s = Math.max(0, Math.min(1, Number(m[2]) / 100));
  const l = Math.max(0, Math.min(1, Number(m[3]) / 100));
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m0 = l - c / 2;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (h < 60) [r1, g1, b1] = [c, x, 0];
  else if (h < 120) [r1, g1, b1] = [x, c, 0];
  else if (h < 180) [r1, g1, b1] = [0, c, x];
  else if (h < 240) [r1, g1, b1] = [0, x, c];
  else if (h < 300) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];
  const r = Math.round((r1 + m0) * 255);
  const g = Math.round((g1 + m0) * 255);
  const b = Math.round((b1 + m0) * 255);
  if (m[4] !== undefined) {
    const a = Math.max(0, Math.min(1, m[5] ? Number(m[4]) / 100 : Number(m[4])));
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * Sort & deduplicate candles ascending by timestamp, compute SuperTrend, VWAP, ATR and
 * Ref(H, -1) on the full sequence (preserving warmup across prior session bars), then
 * slice to the requested day range (`1D` up to `1W` / `all`) anchored at `sessionDateIst`.
 */
export function prepareChartSeriesData(
  candles: OptionCandle[],
  sessionDateIst: string,
  config: SignalConfig,
  sessionScope: SessionScope,
): { bars: PreparedSignalBar[]; hasPriorSession: boolean; availableSessionCount: number } {
  if (candles.length === 0) return { bars: [], hasPriorSession: false, availableSessionCount: 0 };

  const dedupedMap = new Map<number, OptionCandle>();
  for (const c of candles) {
    if (c && Number.isFinite(c.time) && Number.isFinite(c.close)) {
      dedupedMap.set(c.time, c);
    }
  }
  const sorted = [...dedupedMap.values()].sort((a, b) => a.time - b.time);
  if (sorted.length === 0) return { bars: [], hasPriorSession: false, availableSessionCount: 0 };

  const stArr = computeSuperTrend(sorted, config.stPeriod, config.stMultiplier);
  const vwapArr = computeSessionVwap(sorted);
  const atrArr = computeAtr(sorted, config.atrPeriod);

  let hasPriorSession = false;
  const distinctDatesSet = new Set<string>();
  const enriched: PreparedSignalBar[] = sorted.map((candle, i) => {
    const parts = toIstParts(candle.time);
    if (parts.date < sessionDateIst) hasPriorSession = true;
    distinctDatesSet.add(parts.date);
    return {
      candle,
      timeIst: parts.hhmm,
      dateIst: parts.date,
      st: stArr[i],
      vwap: vwapArr[i],
      atr: atrArr[i],
      prevHigh: i > 0 ? sorted[i - 1].high : null,
    };
  });

  const datesUpToSession = [...distinctDatesSet].filter((d) => d <= sessionDateIst).sort();
  const availableSessionCount = datesUpToSession.length > 0 ? datesUpToSession.length : distinctDatesSet.size;

  if (sessionScope === "all") {
    return { bars: enriched, hasPriorSession, availableSessionCount };
  }

  const dayLimit = SESSION_SCOPE_DAYS[sessionScope] ?? 1;
  if (dayLimit === 1) {
    const todayBars = enriched.filter((b) => b.dateIst === sessionDateIst);
    if (todayBars.length > 0) {
      return { bars: todayBars, hasPriorSession, availableSessionCount };
    }
    return { bars: enriched, hasPriorSession, availableSessionCount };
  }

  const anchorDates = datesUpToSession.length > 0 ? datesUpToSession : [...distinctDatesSet].sort();
  const targetDates = new Set(anchorDates.slice(-dayLimit));
  const scopedBars = enriched.filter((b) => targetDates.has(b.dateIst));
  return {
    bars: scopedBars.length > 0 ? scopedBars : enriched,
    hasPriorSession,
    availableSessionCount,
  };
}

/** Build sorted lightweight-charts v5 markers for SIGNAL / FILL / EXIT events. */
export function buildSignalMarkers(
  timeline: IntradayTradeEvent[],
  activeLeg: "CE" | "PE",
  tradeMode: SignalTradeMode,
  visibleTimes: Set<number>,
  colors: { bullish: string; bearish: string; info: string; warning: string },
): SeriesMarker<Time>[] {
  const markers: SeriesMarker<Time>[] = [];
  const chronological = [...timeline].sort((a, b) => a.time - b.time);

  for (const ev of chronological) {
    if (!visibleTimes.has(ev.time)) continue;
    const matchLeg = ev.triggeredBy ?? ev.side;
    if (matchLeg !== activeLeg) continue;

    if (ev.eventType === "SIGNAL" || (!ev.eventType && ev.action === "BUY")) {
      markers.push({
        time: ev.time as Time,
        position: "belowBar",
        shape: "arrowUp",
        color: tradeMode === "sell" ? colors.warning : colors.bullish,
        text: tradeMode === "sell" ? `SELL ${ev.side}` : "BUY",
        size: 1.2,
      });
    } else if (ev.eventType === "FILL" && ev.side === activeLeg) {
      markers.push({
        time: ev.time as Time,
        position: "belowBar",
        shape: "circle",
        color: colors.info,
        text: "FILL",
        size: 0.9,
      });
    } else if (ev.eventType === "EXIT" && ev.side === activeLeg) {
      const isWin = (ev.pnlPoints ?? 0) >= 0;
      markers.push({
        time: ev.time as Time,
        position: "aboveBar",
        shape: "arrowDown",
        color: isWin ? colors.bullish : colors.bearish,
        text: ev.exitType ?? "EXIT",
        size: 1.2,
      });
    }
  }

  return markers;
}

/**
 * Compute next logical range for lightweight-charts zoom in/out buttons.
 * Keeps the latest bar anchored when near the right edge; otherwise zooms around midpoint.
 */
export function computeZoomedLogicalRange(
  current: { from: number; to: number },
  totalBars: number,
  direction: "in" | "out",
  factor = 0.65,
): { from: number; to: number } {
  if (totalBars <= 0) return { from: 0, to: 1 };
  const span = Math.max(1, current.to - current.from);
  const minSpan = Math.min(5, Math.max(1, totalBars));
  const maxSpan = Math.max(totalBars + 4, 12);
  const nextSpan =
    direction === "in" ? Math.max(minSpan, span * factor) : Math.min(maxSpan, span / factor);

  const nearRightEdge = current.to >= totalBars - 2.5;
  let from: number;
  let to: number;
  if (nearRightEdge) {
    to = Math.max(current.to, Math.min(totalBars + 2, nextSpan - 1));
    from = to - nextSpan;
  } else {
    const mid = (current.from + current.to) / 2;
    from = mid - nextSpan / 2;
    to = mid + nextSpan / 2;
  }

  if (to > totalBars + 3) {
    const shift = to - (totalBars + 3);
    to -= shift;
    from -= shift;
  }
  if (from < -2) {
    const shift = -2 - from;
    from += shift;
    to = Math.min(totalBars + 3, to + shift);
  }

  return { from, to };
}

/**
 * Compute zoomed [startIdx, endIdx] slice for the 5-Strike Basket Recharts view.
 * Returns null when showing the full dataset.
 */
export function computeBasketZoomRange(
  current: [number, number] | null,
  totalPoints: number,
  direction: "in" | "out" | "reset",
  factor = 0.65,
): [number, number] | null {
  if (direction === "reset" || totalPoints <= 4) return null;
  const [curStart, curEnd] = current ?? [0, totalPoints - 1];
  const curSpan = Math.max(1, curEnd - curStart + 1);
  const minSpan = Math.min(5, totalPoints);

  if (direction === "in") {
    const nextSpan = Math.max(minSpan, Math.round(curSpan * factor));
    if (nextSpan >= totalPoints) return null;
    const nearRight = curEnd >= totalPoints - 2;
    if (nearRight) {
      return [Math.max(0, totalPoints - nextSpan), totalPoints - 1];
    }
    const mid = Math.round((curStart + curEnd) / 2);
    const start = Math.max(0, Math.min(totalPoints - nextSpan, mid - Math.floor(nextSpan / 2)));
    return [start, start + nextSpan - 1];
  }

  if (current === null) return null;
  const nextSpan = Math.min(totalPoints, Math.max(curSpan + 2, Math.round(curSpan / factor)));
  if (nextSpan >= totalPoints) return null;
  const mid = Math.round((curStart + curEnd) / 2);
  const start = Math.max(0, Math.min(totalPoints - nextSpan, mid - Math.floor(nextSpan / 2)));
  return [start, start + nextSpan - 1];
}

/** Shift a zoomed 5-Strike Basket [startIdx, endIdx] window left or right. */
export function panBasketZoomRange(
  current: [number, number],
  totalPoints: number,
  direction: "left" | "right",
): [number, number] {
  const [start, end] = current;
  const span = end - start + 1;
  const step = Math.max(1, Math.round(span * 0.3));
  const nextStart =
    direction === "left"
      ? Math.max(0, start - step)
      : Math.min(Math.max(0, totalPoints - span), start + step);
  return [nextStart, Math.min(totalPoints - 1, nextStart + span - 1)];
}
