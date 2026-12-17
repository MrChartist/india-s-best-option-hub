/**
 * Several payoff curves on one spot grid, for the adjust (before/after) and compare charts. Each
 * curve is the strategy's P&L at its own front expiry (later legs of a calendar at model value),
 * plus any P&L already booked, via strategyValueAt from @/lib/options.
 */
import { resolveLegIVs, strategyValueAt, toISTDate, type Leg } from "@/lib/options";
import { frontExpiry } from "@/lib/strategyTemplates";

export interface OverlayCurve {
  legs: Leg[];
  /** Constant P&L added to every point (cash booked by an adjustment). */
  booked?: number;
}

export interface OverlayInput {
  curves: OverlayCurve[];
  spot: number;
  now: Date;
  r: number;
  q: number;
  /** Half-width of the range as a fraction of spot (0.06 = ±6%). */
  zoom: number;
  steps?: number;
  /** Evaluate at this time instead of each curve's front expiry (a what-if date). */
  atDate?: Date;
}

export type OverlayRow = { spot: number } & Record<`s${number}`, number>;

/** Grid across ±zoom of spot, with every strike of every curve and the spot itself included. */
export function overlayGrid(curves: OverlayCurve[], spot: number, zoom: number, steps = 160): number[] {
  if (!(spot > 0) || !(zoom > 0)) return [];
  const lo = spot * (1 - zoom);
  const hi = spot * (1 + zoom);
  const set = new Set<number>();
  for (let i = 0; i <= steps; i++) set.add(Math.round((lo + ((hi - lo) * i) / steps) * 100) / 100);
  set.add(Math.round(spot * 100) / 100);
  for (const c of curves) for (const l of c.legs) if (l.type !== "FUT" && l.strike >= lo && l.strike <= hi) set.add(l.strike);
  return [...set].sort((a, b) => a - b);
}

/** Rows { spot, s0, s1, … }: s<i> is curve i's P&L (rounded to the rupee), NaN when it has no legs. */
export function overlaySeries(o: OverlayInput): OverlayRow[] {
  const grid = overlayGrid(o.curves, o.spot, o.zoom, o.steps);
  const prepared = o.curves.map((c) => {
    const on = c.legs.filter((l) => l.enabled !== false);
    const front = frontExpiry(on);
    return {
      legs: resolveLegIVs(on, { spot: o.spot, now: o.now, r: o.r, q: o.q }),
      at: o.atDate ?? (front ? toISTDate(front, "15:30") : o.now),
      booked: Number.isFinite(c.booked) ? (c.booked as number) : 0,
    };
  });
  return grid.map((S) => {
    const row = { spot: S } as OverlayRow;
    prepared.forEach((p, i) => {
      row[`s${i}`] = p.legs.length ? Math.round(strategyValueAt(p.legs, S, { now: o.now, atDate: p.at, r: o.r, q: o.q }) + p.booked) : NaN;
    });
    return row;
  });
}
