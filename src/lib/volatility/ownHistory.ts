/**
 * Own IV and skew history: the end-of-day rows the local proxy derives after the close
 * (GET /api/x/iv-history, server/lib/ivHistory.mjs). One row per trading day per symbol, from real
 * chains only; days the proxy missed come back as `gaps` and are never filled in here either.
 *
 * IV rank and percentile prefer this history once it holds OWN_HISTORY_MIN_DAYS days, labelled
 * "Own history · N days". Before that the UI shows "Collecting history · N of 60 days".
 */
import { proxyGet } from "@/lib/api/proxyClient";
import type { IvPoint } from "./history";

export const OWN_HISTORY_MIN_DAYS = 60;
/** Days requested from the proxy: the full 2-year retention. */
export const OWN_HISTORY_FETCH_DAYS = 730;

export const MONEYNESS_KEYS = ["90", "95", "100", "105", "110"] as const;
export type MoneynessKey = (typeof MONEYNESS_KEYS)[number];

export interface OwnExpirySlot {
  expiry: string;
  dte: number;
}

/** One end-of-day row (all IVs in percent). */
export interface OwnIvRow {
  v: 1;
  date: string;
  symbol: string;
  ts: number;
  spot: number | null;
  source: "snapshot" | "chain";
  expiries: { near: OwnExpirySlot | null; next: OwnExpirySlot | null; monthly: OwnExpirySlot | null };
  atm: { near: number | null; next: number | null; monthly: number | null };
  iv30: number | null;
  skewExpiry: string | null;
  skewDte: number | null;
  iv25c: number | null;
  iv25p: number | null;
  /** 25-delta call IV − 25-delta put IV. Negative when puts are richer. */
  rr25: number | null;
  /** (25Δ call IV + 25Δ put IV) / 2 − ATM IV. Positive when the wings are richer than ATM. */
  bf25: number | null;
  moneyness: Partial<Record<MoneynessKey, number | null>>;
  pcr: number | null;
  maxPain: number | null;
  pcrExpiry: string | null;
}

export interface OwnIvHistory {
  symbol: string;
  days: number;
  from: string;
  to: string;
  count: number;
  minDaysForRank: number;
  ready: boolean;
  since: string | null;
  holidaysKnown: boolean;
  gaps: string[];
  rows: OwnIvRow[];
}

export interface OwnHistoryFetch {
  data: OwnIvHistory | null;
  reason?: string;
  /** The desktop app's native proxy answers 501: own history needs the Node proxy. */
  notPorted: boolean;
}

export type OwnHistoryStatus = "loading" | "ready" | "collecting" | "empty" | "not-ported" | "offline";

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Keep only well-formed rows, oldest first, one per date. */
export function sanitizeOwnRows(rows: unknown): OwnIvRow[] {
  if (!Array.isArray(rows)) return [];
  const byDate = new Map<string, OwnIvRow>();
  for (const r of rows as OwnIvRow[]) {
    if (!r || typeof r !== "object" || !ISO_RE.test(String(r.date))) continue;
    byDate.set(r.date, {
      ...r,
      atm: { near: num(r.atm?.near), next: num(r.atm?.next), monthly: num(r.atm?.monthly) },
      expiries: r.expiries ?? { near: null, next: null, monthly: null },
      iv30: num(r.iv30),
      rr25: num(r.rr25),
      bf25: num(r.bf25),
      iv25c: num(r.iv25c),
      iv25p: num(r.iv25p),
      moneyness: r.moneyness ?? {},
    });
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export async function fetchOwnIvHistory(symbol: string, days = OWN_HISTORY_FETCH_DAYS, signal?: AbortSignal): Promise<OwnHistoryFetch> {
  const env = await proxyGet<OwnIvHistory>("/api/x/iv-history", { symbol: symbol.toUpperCase(), days }, { signal, timeoutMs: 10_000 });
  const reason = env.meta.reason;
  if (env.data && Array.isArray(env.data.rows)) {
    const rows = sanitizeOwnRows(env.data.rows);
    return { data: { ...env.data, gaps: Array.isArray(env.data.gaps) ? env.data.gaps : [], rows, count: rows.length }, reason, notPorted: false };
  }
  return { data: null, reason, notPorted: /not ported/i.test(reason ?? "") };
}

/** Where the own history stands, for the UI. */
export function ownHistoryStatus(f: OwnHistoryFetch | null | undefined, isLoading = false): OwnHistoryStatus {
  if (!f) return isLoading ? "loading" : "offline";
  if (f.notPorted) return "not-ported";
  if (!f.data) return "offline";
  if (f.data.rows.length === 0) return "empty";
  return ownDays(f.data.rows) >= OWN_HISTORY_MIN_DAYS ? "ready" : "collecting";
}

/** IV30 points for IV rank and percentile (rows without IV30 are left out, not filled). */
export function ownIvPoints(rows: OwnIvRow[] | null | undefined): IvPoint[] {
  return (rows ?? []).filter((r) => num(r.iv30) !== null && (r.iv30 as number) > 0).map((r) => ({ date: r.date, iv: r.iv30 as number, source: "own" as const }));
}

/** Days that count towards the rank threshold: rows with an IV30. */
export function ownDays(rows: OwnIvRow[] | null | undefined): number {
  return ownIvPoints(rows).length;
}

export const ownHistoryLabel = (n: number) => `Own history · ${n} day${n === 1 ? "" : "s"}`;
export const collectingLabel = (n: number) => `Collecting history · ${Math.min(Math.max(0, n), OWN_HISTORY_MIN_DAYS)} of ${OWN_HISTORY_MIN_DAYS} days`;

/**
 * IV rank prefers the own history once it holds at least 60 days, unless the person explicitly
 * picked India VIX as the basis.
 */
export function preferOwnHistory({ ownDays: n, basis, explicitBasis }: { ownDays: number; basis: "vix" | "iv30"; explicitBasis: boolean }): boolean {
  if (n < OWN_HISTORY_MIN_DAYS) return false;
  return !(explicitBasis && basis === "vix");
}

// ── Percentiles ──

/** The p-th percentile (0–100) with linear interpolation between ranks; NaN when empty. */
export function percentile(values: number[], p: number): number {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return NaN;
  const idx = (Math.min(100, Math.max(0, p)) / 100) * (v.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return v[lo] + (v[hi] - v[lo]) * (idx - lo);
}

/** Share (0–100) of values strictly below `x`. */
export function percentileOf(x: number, values: number[]): number {
  const v = values.filter((y) => Number.isFinite(y));
  if (!Number.isFinite(x) || v.length === 0) return NaN;
  return (v.filter((y) => y < x).length / v.length) * 100;
}

/** 10th–90th percentile band of a series; null below 20 values (too few to call a range). */
export function percentileBand(values: Array<number | null>, lo = 10, hi = 90): { lo: number; hi: number; median: number; n: number } | null {
  const v = values.filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  if (v.length < 20) return null;
  return { lo: percentile(v, lo), hi: percentile(v, hi), median: percentile(v, 50), n: v.length };
}

// ── Chart series (gaps stay gaps: a missing day is not a row) ──

export interface SkewPoint {
  date: string;
  rr25: number | null;
  bf25: number | null;
  skewExpiry: string | null;
}

export function skewSeries(rows: OwnIvRow[]): SkewPoint[] {
  return rows.filter((r) => r.rr25 !== null || r.bf25 !== null).map((r) => ({ date: r.date, rr25: r.rr25, bf25: r.bf25, skewExpiry: r.skewExpiry }));
}

export interface TermPoint {
  date: string;
  near: number | null;
  next: number | null;
  monthly: number | null;
}

export function termSeries(rows: OwnIvRow[]): TermPoint[] {
  return rows.filter((r) => r.atm.near !== null || r.atm.next !== null || r.atm.monthly !== null).map((r) => ({ date: r.date, near: r.atm.near, next: r.atm.next, monthly: r.atm.monthly }));
}

/** Latest value and its percentile within the series, for chart headers and screen readers. */
export function latestWithPercentile(values: Array<number | null>): { value: number; pct: number } | null {
  const v = values.filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  if (!v.length) return null;
  const value = v[v.length - 1];
  return { value, pct: v.length >= 20 ? percentileOf(value, v) : NaN };
}
