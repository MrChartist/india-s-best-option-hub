/**
 * Watchlist row model: the row shape, small formatters and the hook that finds sparkline points
 * for a row without inventing any.
 */
import { useMemo } from "react";
import type { SortDir, SortKey, SortableRow } from "@/components/dashboard/watchlistModel";
import { useStoredCandles } from "@/hooks/useMarketData";
import { useSparklineData } from "@/hooks/useChartData";
import { formatDateIST, formatNumberIN, formatPct, formatSigned, istDateString } from "@/lib/options";

export interface WatchRow extends SortableRow {
  open: number;
  high: number;
  low: number;
  prevClose: number;
  kind: "stock" | "index" | "none";
  /** Muted second line under the symbol: the index name, the sector, or nothing. */
  subtitle: string;
  /** Quote from the labelled sample snapshot (proxy offline). */
  sample: boolean;
}

export type SortState = { key: SortKey | null; dir: SortDir };

export const n2 = (v: number) => formatNumberIN(v, 2, { minDecimals: 2 });

export const chainHref = (symbol: string) => `/option-chain?symbol=${encodeURIComponent(symbol)}`;

export function toneText(v: number): string {
  if (v > 0) return "text-bullish";
  if (v < 0) return "text-bearish";
  return "text-muted-foreground";
}

/** "−254.85 (1.04%)": signed points (typographic minus), unsigned percent in brackets. */
export function changeLine(r: Pick<WatchRow, "change" | "changePercent">): string {
  return `${formatSigned(r.change, 2)} (${formatPct(Math.abs(r.changePercent))})`;
}

interface Trend {
  values: number[];
  /** Short visible label: "1D", a date for an older session, or "3M". */
  label: string;
  /** Spoken label for the sparkline. */
  spoken: string;
  baseline?: number;
}

/**
 * Points for a row's sparkline, without inventing any:
 * - sample rows: the sample intraday path generated with the sample index quote, if there is one
 *   (sample stocks have none, so they show nothing: a real history would not match a sample price);
 * - live rows: today's (or the last saved session's) 5-minute closes from the local database,
 *   otherwise the three-month daily closes.
 */
export function useRowTrend(r: WatchRow, samplePath?: readonly number[]): Trend | null {
  const live = r.hasData && !r.sample;
  const { data: stored, isFetched } = useStoredCandles(r.symbol, "5");
  const intraday = useMemo(() => {
    if (!live) return null;
    const candles = stored?.candles ?? [];
    if (candles.length < 3) return null;
    const lastDay = istDateString(new Date(candles[candles.length - 1].time));
    const values = candles.filter((c) => istDateString(new Date(c.time)) === lastDay).map((c) => c.close);
    if (values.length < 3) return null;
    const today = lastDay === istDateString(new Date());
    return { values, label: today ? "1D" : formatDateIST(lastDay).replace(/ \d{4}$/, ""), today };
  }, [stored, live]);
  const { data: closes } = useSparklineData(r.symbol, live && isFetched && !intraday);
  return useMemo((): Trend | null => {
    const base = r.prevClose > 0 ? r.prevClose : undefined;
    if (r.sample) {
      if (samplePath && samplePath.length > 2) return { values: [...samplePath], label: "1D", spoken: `${r.symbol} sample intraday price line with previous close`, baseline: base };
      return null;
    }
    if (intraday) return { values: intraday.values, label: intraday.label, spoken: `${r.symbol} ${intraday.today ? "intraday" : `${intraday.label} session`} price line with previous close`, baseline: base };
    if (live && closes && closes.length > 2) {
      const first = closes[0];
      const last = closes[closes.length - 1];
      const pct = first > 0 ? ((last - first) / first) * 100 : 0;
      return { values: closes, label: "3M", spoken: `${r.symbol} 3-month trend, ${pct >= 0 ? "up" : "down"} ${Math.abs(pct).toFixed(1)} percent` };
    }
    return null;
  }, [r.sample, r.prevClose, r.symbol, samplePath, intraday, live, closes]);
}

