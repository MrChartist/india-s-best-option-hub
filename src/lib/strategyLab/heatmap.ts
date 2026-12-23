/**
 * P&L heatmap: model P&L on a spot × date grid, and the colour for each cell. Values come from
 * pnlMatrix in @/lib/options (Black-76 per leg on its own expiry and IV); colours come from the
 * gain/loss tokens, which swap under the colour-blind palette (html[data-palette="cvd"]).
 */
import { calendarDaysBetween, istDateString, pnlMatrix, toISTDate, type Leg } from "@/lib/options";
import { tokenColor } from "@/lib/chartTheme";

export interface HeatGridInput {
  legs: Leg[];
  /** Underlying prices for the rows. */
  spots: number[];
  /** Evaluation times for the columns. */
  dates: Date[];
  now: Date;
  /** Spot today, used to solve missing leg IVs from their premiums. */
  spot: number;
  r: number;
  q: number;
  /** Parallel IV shift in decimal vol points. */
  ivShift?: number;
}

export interface HeatGrid {
  values: number[][];
  /** Largest |P&L| in the grid (at least 1), the scale's end. */
  maxAbs: number;
  min: number;
  max: number;
}

export function pnlHeatGrid(o: HeatGridInput): HeatGrid {
  if (!o.legs.length || !o.spots.length || !o.dates.length) return { values: [], maxAbs: 1, min: NaN, max: NaN };
  const values = pnlMatrix(o.legs, o.spots, o.dates, { ivShift: o.ivShift ?? 0, now: o.now, spot: o.spot, r: o.r, q: o.q });
  const flat = values.flat().filter(Number.isFinite);
  return {
    values,
    maxAbs: Math.max(1, ...flat.map(Math.abs)),
    min: flat.length ? Math.min(...flat) : NaN,
    max: flat.length ? Math.max(...flat) : NaN,
  };
}

/** Cell fill strength 0..0.6: a gamma curve so small P&L still shows a tint. */
export function heatAlpha(v: number, maxAbs: number): number {
  if (!Number.isFinite(v) || !(maxAbs > 0)) return 0;
  return Math.min(1, Math.pow(Math.abs(v) / maxAbs, 0.7)) * 0.5;
}

/** Background for a cell: the gain token above zero, the loss token below, by token so CVD mode swaps them. */
export function heatCellColor(v: number, maxAbs: number): string {
  if (!Number.isFinite(v)) return "transparent";
  return tokenColor(v >= 0 ? "bullish" : "bearish", heatAlpha(v, maxAbs));
}

/** Calendar days from `at` to the 15:30 IST expiry (0 on expiry day). */
export function daysToExpiry(at: Date, expiry: string): number {
  const d = calendarDaysBetween(istDateString(at), expiry);
  return Number.isFinite(d) ? Math.max(0, d) : NaN;
}

/** Calendar days after `now` (T+n). */
export function daysFromNow(at: Date, now: Date): number {
  const d = calendarDaysBetween(istDateString(now), istDateString(at));
  return Number.isFinite(d) ? Math.max(0, d) : NaN;
}

/** The 15:30 IST close on `isoDate`. */
export function closeOn(isoDate: string): Date {
  return toISTDate(isoDate, "15:30");
}
