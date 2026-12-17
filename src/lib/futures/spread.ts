/**
 * Calendar spreads over time from daily futures views, pure and unit tested.
 * next − near and far − near in points (and next − near as % of near), one point per trade date.
 * The series are positional (near, next, far on that day), so they roll at each expiry.
 */
import type { FuturesView } from "./model";

const fin = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const r2 = (x: number) => Math.round(x * 100) / 100;

export interface SpreadPoint {
  date: string;
  near: number | null;
  next: number | null;
  far: number | null;
  /** next − near, points. */
  nextNear: number | null;
  /** far − next, points. */
  farNext: number | null;
  /** far − near, points. */
  farNear: number | null;
  /** (next − near) ÷ near × 100. */
  nextNearPct: number | null;
  /** True when the near contract changed from the previous point (an expiry roll). */
  rolled: boolean;
}

const diff = (a: number | null, b: number | null) => (fin(a) && fin(b) ? r2(a - b) : null);

export function calendarSpreadSeries(views: readonly FuturesView[], last = 60): SpreadPoint[] {
  const sorted = [...views].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).slice(-last);
  let prevNear: string | null = null;
  return sorted.map((v) => {
    const [n0, n1, n2] = v.series;
    const near = n0?.price ?? null;
    const next = n1?.price ?? null;
    const far = n2?.price ?? null;
    const rolled = prevNear !== null && !!n0 && n0.expiry !== prevNear;
    prevNear = n0?.expiry ?? prevNear;
    const nn = diff(next, near);
    return {
      date: v.date,
      near,
      next,
      far,
      nextNear: nn,
      farNext: diff(far, next),
      farNear: diff(far, near),
      nextNearPct: nn !== null && fin(near) && near > 0 ? Math.round((nn / near) * 1e4) / 100 : null,
      rolled,
    };
  });
}
