/**
 * Pivot levels from a completed session's high, low and close.
 *
 * Pure functions, no DOM: classic floor pivots (P, R1–R3, S1–S3), Camarilla (H3/H4, L3/L4) and a
 * helper that finds the previous completed session in a candle series. Invalid input returns null;
 * nothing is ever filled in.
 */
import { SESSION_TIMES, istDateString, nowIST } from "@/lib/options";

export interface SessionHLC {
  high: number;
  low: number;
  close: number;
}

export interface FloorPivots {
  P: number;
  R1: number;
  R2: number;
  R3: number;
  S1: number;
  S2: number;
  S3: number;
}

export interface CamarillaPivots {
  H3: number;
  H4: number;
  L3: number;
  L4: number;
}

const fin = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** A usable session: all three values positive and finite, low ≤ close ≤ high. */
export function isValidSession(s: Partial<SessionHLC> | null | undefined): s is SessionHLC {
  if (!s) return false;
  const { high, low, close } = s;
  if (!fin(high) || !fin(low) || !fin(close)) return false;
  if (!(low > 0) || high < low) return false;
  // Tolerate float noise at the edges (a close printed a paisa outside the range).
  const eps = Math.max(1e-9, high * 1e-6);
  return close >= low - eps && close <= high + eps;
}

/**
 * Classic floor pivots:
 *   P = (H + L + C) / 3
 *   R1 = 2P − L,  S1 = 2P − H
 *   R2 = P + (H − L),  S2 = P − (H − L)
 *   R3 = H + 2(P − L),  S3 = L − 2(H − P)
 */
export function floorPivots(s: Partial<SessionHLC> | null | undefined): FloorPivots | null {
  if (!isValidSession(s)) return null;
  const { high: H, low: L, close: C } = s;
  const P = (H + L + C) / 3;
  const range = H - L;
  return {
    P,
    R1: 2 * P - L,
    S1: 2 * P - H,
    R2: P + range,
    S2: P - range,
    R3: H + 2 * (P - L),
    S3: L - 2 * (H - P),
  };
}

/** Camarilla pivots (the commonly traded inner H3/L3 and breakout H4/L4): C ± (H − L) × 1.1 / 4 and / 2. */
export function camarillaPivots(s: Partial<SessionHLC> | null | undefined): CamarillaPivots | null {
  if (!isValidSession(s)) return null;
  const { high: H, low: L, close: C } = s;
  const r = (H - L) * 1.1;
  return { H3: C + r / 4, H4: C + r / 2, L3: C - r / 4, L4: C - r / 2 };
}

export interface PivotCandle {
  /** Unix seconds. */
  time: number;
  high: number;
  low: number;
  close: number;
}

export interface PreviousSession extends SessionHLC {
  /** IST date (yyyy-mm-dd) of the session the levels come from. */
  date: string;
}

/**
 * The last completed session in a candle series (daily or intraday): candles are grouped by IST
 * date and merged into one high / low / close. Today's group is skipped while its session is still
 * running (before 15:30 IST), so pivots always come from a finished day. Returns null when no
 * completed session exists or the merged values are not a valid session.
 */
export function previousSessionFromCandles(candles: readonly PivotCandle[] | null | undefined, now: Date = new Date()): PreviousSession | null {
  if (!candles || candles.length === 0) return null;
  const days = new Map<string, { high: number; low: number; close: number; last: number }>();
  for (const c of candles) {
    if (!c || !fin(c.time) || !fin(c.high) || !fin(c.low) || !fin(c.close)) continue;
    const date = istDateString(new Date(c.time * 1000));
    if (!date) continue;
    const d = days.get(date);
    if (!d) days.set(date, { high: c.high, low: c.low, close: c.close, last: c.time });
    else {
      d.high = Math.max(d.high, c.high);
      d.low = Math.min(d.low, c.low);
      if (c.time >= d.last) {
        d.close = c.close;
        d.last = c.time;
      }
    }
  }
  const today = istDateString(now);
  const t = nowIST(now);
  const todayDone = fin(t.hh) && t.hh * 60 + t.mm >= SESSION_TIMES.close;
  const dates = [...days.keys()].sort();
  for (let i = dates.length - 1; i >= 0; i--) {
    const date = dates[i];
    if (date > today || (date === today && !todayDone)) continue;
    const d = days.get(date)!;
    const s = { high: d.high, low: d.low, close: d.close };
    return isValidSession(s) ? { ...s, date } : null;
  }
  return null;
}
