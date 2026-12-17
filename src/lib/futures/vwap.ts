/**
 * Session VWAP for intraday candles, pure and unit tested.
 *
 *   typical price = (high + low + close) ÷ 3
 *   VWAP          = Σ(typical × volume) ÷ Σ volume, cumulative within one IST session
 *
 * The running sums reset at the first candle of each IST calendar date. Before any volume has
 * traded in a session (or for candles without volume, such as index candles) VWAP is null.
 */
import { istDateString } from "@/lib/options";

export interface IntradayCandle {
  /** Unix seconds. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface VwapPoint extends IntradayCandle {
  /** IST session date, yyyy-mm-dd. */
  session: string;
  typical: number;
  vwap: number | null;
}

const fin = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

export function typicalPrice(c: Pick<IntradayCandle, "high" | "low" | "close">): number {
  return (c.high + c.low + c.close) / 3;
}

/** VWAP per candle (input in any order; output ascending by time). */
export function vwapSeries(candles: readonly IntradayCandle[]): VwapPoint[] {
  const sorted = candles.filter((c) => fin(c.time) && fin(c.close)).sort((a, b) => a.time - b.time);
  let session = "";
  let pv = 0;
  let vol = 0;
  return sorted.map((c) => {
    const day = istDateString(new Date(c.time * 1000));
    if (day !== session) {
      session = day;
      pv = 0;
      vol = 0;
    }
    const high = fin(c.high) ? c.high : c.close;
    const low = fin(c.low) ? c.low : c.close;
    const typical = typicalPrice({ high, low, close: c.close });
    const v = fin(c.volume) && c.volume > 0 ? c.volume : 0;
    pv += typical * v;
    vol += v;
    return { ...c, high, low, session, typical, vwap: vol > 0 ? Math.round((pv / vol) * 100) / 100 : null };
  });
}

/** Candles of the latest IST session only. */
export function lastSession<T extends { time: number }>(candles: readonly T[]): T[] {
  if (candles.length === 0) return [];
  const sorted = [...candles].sort((a, b) => a.time - b.time);
  const last = istDateString(new Date(sorted[sorted.length - 1].time * 1000));
  return sorted.filter((c) => istDateString(new Date(c.time * 1000)) === last);
}
