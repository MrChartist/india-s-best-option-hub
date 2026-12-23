/**
 * Terminal-wide user preferences: one validated, versioned record in localStorage, shared through a
 * tiny external store so every component (shell, pages, charts) stays in sync without a provider.
 *
 * Theme mode and the colour-blind palette keep their own keys in useTheme.ts (older installs
 * already have them); everything else the user can personalise lives here.
 *
 * Rules:
 * - Never trust stored JSON: `sanitizePreferences` repairs or drops every field.
 * - Never throw from a read or write (private mode, full quota): fall back to defaults in memory.
 * - Keep it small and serialisable so it can be exported, imported and synced later.
 */
import { useSyncExternalStore } from "react";

export const PREFS_STORAGE_KEY = "mc_prefs_v1";
/** 2: the default accent moved from orange to system blue. */
export const PREFS_VERSION = 2;

/** Accent choices. Each maps to a hue defined in src/index.css; blue is the default. */
export const ACCENTS = ["blue", "orange", "teal", "violet", "graphite"] as const;
export type AccentId = (typeof ACCENTS)[number];

export type Density = "comfortable" | "compact";
export const TEXT_SCALES = [0.9, 1, 1.1, 1.2] as const;
export type TextScale = (typeof TEXT_SCALES)[number];
export type Corners = "round" | "capsule" | "soft" | "square";
export type MotionPref = "system" | "reduced" | "full";
/** Indian: 1,23,456.78 · International: 123,456.78 · Plain: 123456.78 */
export type NumberGrouping = "indian" | "international" | "plain";
export const REFRESH_CHOICES = [0, 3, 5, 15, 30, 60] as const;
/** Seconds between live refreshes; 0 means "automatic" (the data policy decides). */
export type RefreshSec = (typeof REFRESH_CHOICES)[number];

export interface AppearancePrefs {
  accent: AccentId;
  density: Density;
  textScale: TextScale;
  corners: Corners;
  motion: MotionPref;
  numberGrouping: NumberGrouping;
  /** Show the change in points next to percentages in price lines. */
  showPoints: boolean;
}

export interface DefaultsPrefs {
  /** Route path opened at launch ("/" = dashboard). Must be a known route; validated by the caller. */
  landingPath: string;
  /** Underlying pre-selected on pages that take a symbol. */
  symbol: string;
  refreshSec: RefreshSec;
  /** Ask before leaving a page with unsaved strategy legs or orders. */
  confirmLeave: boolean;
}

export interface NavPrefs {
  /** Route paths pinned to the top of the sidebar, in order. */
  favourites: string[];
  /** Route paths hidden from the sidebar and More sheet (still reachable by URL and ⌘K). */
  hidden: string[];
  /** Route paths shown in the phone tab bar (2 to 4; More is always added). Empty = default. */
  mobileTabs: string[];
}

export interface ToolbarPrefs {
  clock: boolean;
  marketStatus: boolean;
  sourcePill: boolean;
  refresh: boolean;
  alerts: boolean;
}

export interface Preferences {
  version: typeof PREFS_VERSION;
  appearance: AppearancePrefs;
  defaults: DefaultsPrefs;
  nav: NavPrefs;
  toolbar: ToolbarPrefs;
}

export const DEFAULT_PREFERENCES: Preferences = Object.freeze({
  version: PREFS_VERSION,
  appearance: {
    accent: "blue",
    density: "comfortable",
    textScale: 1,
    corners: "round",
    motion: "system",
    numberGrouping: "indian",
    showPoints: true,
  },
  defaults: { landingPath: "/", symbol: "NIFTY", refreshSec: 0, confirmLeave: true },
  nav: { favourites: [], hidden: [], mobileTabs: [] },
  toolbar: { clock: true, marketStatus: true, sourcePill: true, refresh: true, alerts: true },
}) as Preferences;

/* ───────────────────────── validation ───────────────────────── */

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const oneOf = <T,>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === "boolean" ? v : fallback);
const PATH_RE = /^\/[a-z0-9\-/]*$/i;
const SYMBOL_RE = /^[A-Z0-9&\-_.]{1,24}$/;

function pathList(v: unknown, max: number): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const p of v) {
    if (typeof p === "string" && PATH_RE.test(p) && p.length <= 64 && !out.includes(p)) out.push(p);
    if (out.length >= max) break;
  }
  return out;
}

/** Repair anything (old versions, hand-edited JSON, imports) into a valid Preferences record. */
export function sanitizePreferences(raw: unknown): Preferences {
  const d = DEFAULT_PREFERENCES;
  const r = isObj(raw) ? raw : {};
  const a = isObj(r.appearance) ? r.appearance : {};
  const df = isObj(r.defaults) ? r.defaults : {};
  const n = isObj(r.nav) ? r.nav : {};
  const t = isObj(r.toolbar) ? r.toolbar : {};
  const symbol = typeof df.symbol === "string" ? df.symbol.trim().toUpperCase() : "";
  const landing = typeof df.landingPath === "string" && PATH_RE.test(df.landingPath) ? df.landingPath : d.defaults.landingPath;
  const mobileTabs = pathList(n.mobileTabs, 4);
  // Version 1 stored its default accent (orange) with every other change, so there it does not mean
  // "chosen": those records take the new default. Orange picked from version 2 on is kept.
  const accent = r.version === 1 && a.accent === "orange" ? d.appearance.accent : oneOf(a.accent, ACCENTS, d.appearance.accent);
  return {
    version: PREFS_VERSION,
    appearance: {
      accent,
      density: oneOf<Density>(a.density, ["comfortable", "compact"], d.appearance.density),
      textScale: oneOf(a.textScale, TEXT_SCALES, d.appearance.textScale),
      corners: oneOf<Corners>(a.corners, ["round", "capsule", "soft", "square"], d.appearance.corners),
      motion: oneOf<MotionPref>(a.motion, ["system", "reduced", "full"], d.appearance.motion),
      numberGrouping: oneOf<NumberGrouping>(a.numberGrouping, ["indian", "international", "plain"], d.appearance.numberGrouping),
      showPoints: bool(a.showPoints, d.appearance.showPoints),
    },
    defaults: {
      landingPath: landing,
      symbol: SYMBOL_RE.test(symbol) ? symbol : d.defaults.symbol,
      refreshSec: oneOf(df.refreshSec, REFRESH_CHOICES, d.defaults.refreshSec),
      confirmLeave: bool(df.confirmLeave, d.defaults.confirmLeave),
    },
    nav: {
      favourites: pathList(n.favourites, 12),
      hidden: pathList(n.hidden, 64),
      mobileTabs: mobileTabs.length >= 2 ? mobileTabs : [],
    },
    toolbar: {
      clock: bool(t.clock, d.toolbar.clock),
      marketStatus: bool(t.marketStatus, d.toolbar.marketStatus),
      sourcePill: bool(t.sourcePill, d.toolbar.sourcePill),
      refresh: bool(t.refresh, d.toolbar.refresh),
      alerts: bool(t.alerts, d.toolbar.alerts),
    },
  };
}

/* ───────────────────────── store ───────────────────────── */

type Listener = () => void;
const listeners = new Set<Listener>();
let current: Preferences | null = null;

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function read(): Preferences {
  try {
    const raw = storage()?.getItem(PREFS_STORAGE_KEY);
    return sanitizePreferences(raw ? JSON.parse(raw) : null);
  } catch {
    return sanitizePreferences(null);
  }
}

export function getPreferences(): Preferences {
  if (!current) current = read();
  return current;
}

function emit(): void {
  for (const l of listeners) l();
}

/** Replace the whole record (validated) and persist it. */
export function setPreferences(next: Preferences): Preferences {
  current = sanitizePreferences(next);
  try {
    storage()?.setItem(PREFS_STORAGE_KEY, JSON.stringify(current));
  } catch {
    /* quota or private mode: keep the in-memory copy */
  }
  emit();
  return current;
}

/** Functional update: `updatePreferences(p => ({ ...p, appearance: { ...p.appearance, density: "compact" } }))`. */
export function updatePreferences(fn: (p: Preferences) => Preferences): Preferences {
  return setPreferences(fn(getPreferences()));
}

export function resetPreferences(): Preferences {
  return setPreferences(DEFAULT_PREFERENCES);
}

export function subscribePreferences(listener: Listener): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key !== PREFS_STORAGE_KEY) return;
    current = read();
    listener();
  };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

/** React hook: the live preferences record. Re-renders only when it changes. */
export function usePreferences(): Preferences {
  return useSyncExternalStore(subscribePreferences, getPreferences, () => DEFAULT_PREFERENCES);
}

/** For tests: forget the cached record so the next read comes from storage. */
export function __resetPreferencesCache(): void {
  current = null;
}
