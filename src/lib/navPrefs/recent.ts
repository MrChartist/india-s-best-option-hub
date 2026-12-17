/**
 * Recently opened pages and symbols, for the command palette's "Recent" group.
 *
 * One small validated list in localStorage (newest first, at most five), shared through a tiny
 * external store like src/lib/preferences.ts. Stored JSON is never trusted: unknown pages, bad
 * symbols and duplicates are dropped on read. Reads and writes never throw.
 */
import { useSyncExternalStore } from "react";
import { ROUTES, normalizePathname, type RouteDef } from "@/lib/routes";
import { navRoute } from "./navModel";

export const RECENT_KEY = "mc_nav_recent_v1";
export const MAX_RECENT = 5;

export type RecentItem = { kind: "page"; path: string } | { kind: "symbol"; symbol: string };

const SYMBOL_RE = /^[A-Z0-9&\-_.]{1,24}$/;
const EMPTY: readonly RecentItem[] = Object.freeze([]);

export const recentKey = (item: RecentItem): string => (item.kind === "page" ? `page:${item.path}` : `symbol:${item.symbol}`);

function cleanItem(raw: unknown, routes: readonly RouteDef[]): RecentItem | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.kind === "page" && typeof r.path === "string") {
    const path = normalizePathname(r.path);
    return navRoute(path, routes) ? { kind: "page", path } : null;
  }
  if (r.kind === "symbol" && typeof r.symbol === "string") {
    const symbol = r.symbol.trim().toUpperCase();
    return SYMBOL_RE.test(symbol) ? { kind: "symbol", symbol } : null;
  }
  return null;
}

/** Repair anything into a valid recent list: known pages and valid symbols, no repeats, at most five. */
export function sanitizeRecent(raw: unknown, routes: readonly RouteDef[] = ROUTES): RecentItem[] {
  if (!Array.isArray(raw)) return [];
  const out: RecentItem[] = [];
  const seen = new Set<string>();
  for (const x of raw) {
    const item = cleanItem(x, routes);
    if (!item || seen.has(recentKey(item))) continue;
    seen.add(recentKey(item));
    out.push(item);
    if (out.length >= MAX_RECENT) break;
  }
  return out;
}

/** Put an item first, removing an older copy of it, and keep the newest five. */
export function pushRecent(list: readonly RecentItem[], item: RecentItem, routes: readonly RouteDef[] = ROUTES): RecentItem[] {
  return sanitizeRecent([item, ...list.filter((x) => recentKey(x) !== recentKey(item))], routes);
}

/* ───────────────────────── store ───────────────────────── */

const listeners = new Set<() => void>();
let current: readonly RecentItem[] | null = null;

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function read(): RecentItem[] {
  try {
    const raw = storage()?.getItem(RECENT_KEY);
    return sanitizeRecent(raw ? JSON.parse(raw) : null);
  } catch {
    return [];
  }
}

export function getRecent(): readonly RecentItem[] {
  if (!current) current = read();
  return current;
}

function write(next: RecentItem[]): void {
  current = next;
  try {
    storage()?.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* quota or private mode: keep the in-memory copy */
  }
  for (const l of listeners) l();
}

function record(item: RecentItem): void {
  const list = getRecent();
  // Already the newest: nothing to do (avoids a write on every re-render or reload of a page).
  if (list[0] && recentKey(list[0]) === recentKey(item)) return;
  const next = pushRecent(list, item);
  if (next.length === list.length && next.every((x, i) => recentKey(x) === recentKey(list[i]))) return;
  write(next);
}

/** Remember a page visit. Unknown paths and detail routes are ignored. */
export function recordPage(pathname: string): void {
  const path = normalizePathname(pathname);
  if (navRoute(path)) record({ kind: "page", path });
}

/** Remember a symbol the user opened (option chain, palette). Invalid symbols are ignored. */
export function recordSymbol(symbol: string): void {
  const s = symbol.trim().toUpperCase();
  if (SYMBOL_RE.test(s)) record({ kind: "symbol", symbol: s });
}

export function clearRecent(): void {
  write([]);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key !== RECENT_KEY && e.key !== null) return;
    current = read();
    listener();
  };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

/** React hook: the recent list, newest first. */
export function useRecent(): readonly RecentItem[] {
  return useSyncExternalStore(subscribe, getRecent, () => EMPTY);
}

/** For tests: forget the cached list so the next read comes from storage. */
export function __resetRecentCache(): void {
  current = null;
}
