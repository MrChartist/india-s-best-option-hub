/**
 * Ideas page controls (symbol, expiry, risk preference, max margin), persisted per browser and
 * validated on every read so hand-edited or stale storage can never break the page.
 */
import { useSyncExternalStore } from "react";

export const IDEAS_STORAGE_KEY = "mc_ideas_v1";

/** Max-margin presets in rupees (null = no cap). */
export const MARGIN_CHOICES: readonly number[] = [50_000, 1_00_000, 2_00_000, 5_00_000, 10_00_000];
export const MAX_MARGIN_LIMIT = 10_00_00_000;

export interface IdeasSettings {
  /** Null = follow the default symbol from Personalise. */
  symbol: string | null;
  /** Null = the nearest expiry. */
  expiry: string | null;
  definedRiskOnly: boolean;
  /** Rupees of funds required per idea; null = no cap. */
  maxMargin: number | null;
}

export const DEFAULT_IDEAS_SETTINGS: Readonly<IdeasSettings> = Object.freeze({
  symbol: null,
  expiry: null,
  definedRiskOnly: true,
  maxMargin: null,
});

const SYMBOL_RE = /^[A-Z0-9&\-_.]{1,24}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Repair any stored value into valid settings. */
export function sanitizeIdeasSettings(raw: unknown): IdeasSettings {
  const d = DEFAULT_IDEAS_SETTINGS;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...d };
  const o = raw as Record<string, unknown>;
  const sym = typeof o.symbol === "string" ? o.symbol.trim().toUpperCase() : "";
  const exp = typeof o.expiry === "string" ? o.expiry.trim() : "";
  const mm = typeof o.maxMargin === "number" && Number.isFinite(o.maxMargin) && o.maxMargin > 0 && o.maxMargin <= MAX_MARGIN_LIMIT ? Math.round(o.maxMargin) : null;
  return {
    symbol: SYMBOL_RE.test(sym) ? sym : null,
    expiry: ISO_RE.test(exp) && Number.isFinite(Date.parse(exp)) ? exp : null,
    definedRiskOnly: typeof o.definedRiskOnly === "boolean" ? o.definedRiskOnly : d.definedRiskOnly,
    maxMargin: mm,
  };
}

type Listener = () => void;
const listeners = new Set<Listener>();
let cache: IdeasSettings | null = null;

function read(): IdeasSettings {
  try {
    const raw = typeof window === "undefined" ? null : window.localStorage.getItem(IDEAS_STORAGE_KEY);
    return sanitizeIdeasSettings(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULT_IDEAS_SETTINGS };
  }
}

export function getIdeasSettings(): IdeasSettings {
  if (!cache) cache = read();
  return cache;
}

export function setIdeasSettings(next: Partial<IdeasSettings>): IdeasSettings {
  cache = sanitizeIdeasSettings({ ...getIdeasSettings(), ...next });
  try {
    window.localStorage.setItem(IDEAS_STORAGE_KEY, JSON.stringify(cache));
  } catch {
    /* storage blocked: settings last for this visit */
  }
  for (const l of listeners) l();
  return cache;
}

export function subscribeIdeasSettings(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Test helper: forget the in-memory copy. */
export function __resetIdeasSettingsCache(): void {
  cache = null;
}

export function useIdeasSettings(): [IdeasSettings, (patch: Partial<IdeasSettings>) => void] {
  const s = useSyncExternalStore(subscribeIdeasSettings, getIdeasSettings, getIdeasSettings);
  return [s, setIdeasSettings];
}
