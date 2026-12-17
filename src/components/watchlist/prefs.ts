/**
 * Watchlist view choices kept on this device: which optional columns the table shows, the sort and
 * the row height. One validated record in localStorage; a bad or old value falls back per field.
 */
import type { SortDir, SortKey } from "@/components/dashboard/watchlistModel";
import type { SortState } from "./model";

export const WATCHLIST_VIEW_KEY = "mc_watchlist_view_v1";

/** Optional table columns. Symbol, LTP / change and the row actions are always shown. */
export const WATCH_COLUMNS = ["trend", "range", "volume", "oi"] as const;
export type WatchColumn = (typeof WATCH_COLUMNS)[number];
export const WATCH_COLUMN_LABELS: Record<WatchColumn, string> = { trend: "Trend", range: "Day range", volume: "Volume", oi: "Open interest" };

export type WatchDensity = "comfortable" | "compact";

export interface WatchView {
  columns: WatchColumn[];
  sort: SortState;
  density: WatchDensity;
}

const SORT_KEYS: readonly SortKey[] = ["symbol", "ltp", "change", "changePercent", "volume", "oi", "oiChange"];

export const DEFAULT_WATCH_VIEW: WatchView = { columns: [...WATCH_COLUMNS], sort: { key: null, dir: "desc" }, density: "comfortable" };

export function sanitizeWatchView(raw: unknown): WatchView {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const columns = Array.isArray(r.columns) ? WATCH_COLUMNS.filter((c) => (r.columns as unknown[]).includes(c)) : [...DEFAULT_WATCH_VIEW.columns];
  const s = r.sort && typeof r.sort === "object" ? (r.sort as Record<string, unknown>) : {};
  const key = SORT_KEYS.includes(s.key as SortKey) ? (s.key as SortKey) : null;
  const dir: SortDir = s.dir === "asc" ? "asc" : "desc";
  const density: WatchDensity = r.density === "compact" ? "compact" : "comfortable";
  return { columns, sort: { key, dir }, density };
}

export function readWatchView(): WatchView {
  try {
    const raw = localStorage.getItem(WATCHLIST_VIEW_KEY);
    return sanitizeWatchView(raw ? JSON.parse(raw) : null);
  } catch {
    return sanitizeWatchView(null);
  }
}

export function writeWatchView(v: WatchView): void {
  try {
    localStorage.setItem(WATCHLIST_VIEW_KEY, JSON.stringify(v));
  } catch {
    /* private mode or full: the choice lasts for this visit */
  }
}

export function toggleWatchColumn(v: WatchView, c: WatchColumn, on: boolean): WatchView {
  const set = new Set(v.columns);
  if (on) set.add(c);
  else set.delete(c);
  return { ...v, columns: WATCH_COLUMNS.filter((x) => set.has(x)) };
}
