/**
 * Build-up scanner and top movers across F&O stocks, pure and unit tested.
 *
 * Each row is one stock's near-month future on a trade date, priced against the previous session:
 *   price ↑ OI ↑ long build-up · price ↓ OI ↑ short build-up
 *   price ↑ OI ↓ short covering · price ↓ OI ↓ long unwinding
 * (the app-wide classifyBuildup with the screener's dead band, through buildFuturesView).
 */
import { getLotSize, isIndexSymbol, type Buildup } from "@/lib/options";
import type { BhavRow } from "@/lib/screener/metrics";
import { buildFuturesView, futuresDayFromBhav, type FuturesView } from "./model";

const fin = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

export interface ScanRow {
  symbol: string;
  expiry: string;
  price: number | null;
  priceChgPct: number | null;
  /** Open interest in contracts; null when the lot size is unknown. */
  oi: number | null;
  /** OI change in contracts; null when the lot size is unknown. */
  chgOi: number | null;
  oiChgPct: number | null;
  /** Null when price change is unknown; NEUTRAL inside the dead band. */
  buildup: Buildup | null;
}

/** Near series of a view as a scan row. OI is already in contracts. */
export function scanRowFromView(v: FuturesView): ScanRow | null {
  const s = v.series[0];
  if (!s) return null;
  return {
    symbol: v.symbol,
    expiry: s.expiry,
    price: s.price,
    priceChgPct: s.priceChgPct,
    oi: s.oi,
    chgOi: s.chgOi,
    oiChgPct: s.oiChgPct,
    buildup: s.buildup,
  };
}

/**
 * Scan rows from a whole-market bhavcopy (latest day) and the previous day's file (for price
 * change). Only stock futures are kept; options and index futures are ignored. OI in the UDiFF
 * file is in quantity: it is divided by `lotOf(symbol, expiry)` when that is known.
 */
export function scanFromBhav(
  latest: readonly BhavRow[],
  prev: readonly BhavRow[] | null,
  date: string,
  prevDate: string | null,
  lotOf: (symbol: string, expiry: string) => number | undefined = getLotSize,
): ScanRow[] {
  const group = (rows: readonly BhavRow[]) => {
    const m = new Map<string, BhavRow[]>();
    for (const r of rows) {
      if (!r || r.type !== "FUT" || !r.symbol || isIndexSymbol(r.symbol)) continue;
      const list = m.get(r.symbol);
      if (list) list.push(r);
      else m.set(r.symbol, [r]);
    }
    return m;
  };
  const now = group(latest);
  const before = prev ? group(prev) : new Map<string, BhavRow[]>();
  const out: ScanRow[] = [];
  for (const [symbol, rows] of now) {
    const day = futuresDayFromBhav(symbol, date, rows, { unit: "contracts" });
    const p = before.get(symbol);
    const prevDay = p && prevDate ? futuresDayFromBhav(symbol, prevDate, p, { unit: "contracts" }) : null;
    const row = scanRowFromView(buildFuturesView(day, prevDay));
    if (!row) continue;
    const lot = lotOf(symbol, row.expiry);
    const ok = fin(lot) && lot > 0;
    out.push({
      ...row,
      oi: ok && fin(row.oi) ? Math.round(row.oi / lot) : null,
      chgOi: ok && fin(row.chgOi) ? Math.round(row.chgOi / lot) : null,
    });
  }
  return out.sort((a, b) => a.symbol.localeCompare(b.symbol));
}

export type BuildupFilter = "ALL" | Exclude<Buildup, "NEUTRAL">;

export function filterByBuildup(rows: readonly ScanRow[], f: BuildupFilter): ScanRow[] {
  return f === "ALL" ? [...rows] : rows.filter((r) => r.buildup === f);
}

/** Count of rows per build-up (neutral and unknown not counted). */
export function buildupCounts(rows: readonly ScanRow[]): Record<Exclude<Buildup, "NEUTRAL">, number> {
  const c = { LONG_BUILDUP: 0, SHORT_BUILDUP: 0, SHORT_COVERING: 0, LONG_UNWINDING: 0 };
  for (const r of rows) if (r.buildup && r.buildup !== "NEUTRAL") c[r.buildup] += 1;
  return c;
}

export type ScanSortKey = "symbol" | "price" | "priceChgPct" | "oi" | "oiChgPct";
export type SortDir = "asc" | "desc";

/** Sorted copy; missing values always last whatever the direction. */
export function sortScan(rows: readonly ScanRow[], key: ScanSortKey, dir: SortDir): ScanRow[] {
  const sign = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (key === "symbol") return sign * a.symbol.localeCompare(b.symbol);
    const x = a[key];
    const y = b[key];
    if (!fin(x) && !fin(y)) return a.symbol.localeCompare(b.symbol);
    if (!fin(x)) return 1;
    if (!fin(y)) return -1;
    return x === y ? a.symbol.localeCompare(b.symbol) : sign * (x - y);
  });
}

/** Top `n` rows by a metric: "up" = largest first, "down" = most negative first. Missing values dropped. */
export function topMovers(
  rows: readonly ScanRow[],
  key: "priceChgPct" | "oiChgPct",
  side: "up" | "down",
  n = 5,
): ScanRow[] {
  return rows
    .filter((r) => fin(r[key]) && (side === "up" ? (r[key] as number) > 0 : (r[key] as number) < 0))
    .sort((a, b) => (side === "up" ? (b[key] as number) - (a[key] as number) : (a[key] as number) - (b[key] as number)))
    .slice(0, n);
}
