/**
 * Column ids, presets and persisted chain preferences (columns, strike range, delta view).
 * Every storage access is wrapped in try/catch: private windows and blocked storage fall back
 * to the defaults.
 */
import { STRIKE_RANGES, type StrikeRange } from "./chainModel";

/** Ordered from the outer edge of the CALL side inwards to the strike column. PUT side mirrors it. */
export const COLUMN_ORDER = [
  "buildup",
  "premium",
  "liquidity",
  "probTouch",
  "probITM",
  "rho",
  "vega",
  "theta",
  "gamma",
  "delta",
  "spread",
  "bid",
  "ask",
  "volume",
  "oiChg",
  "oi",
  "oiBar",
  "iv",
  "bidAsk",
  "ltp",
] as const;

export type ColumnId = (typeof COLUMN_ORDER)[number];

/** Columns drawn inside the strike cell (the OI bars) rather than as table columns of their own. */
export const STRIKE_INLINE_COLUMNS: ReadonlySet<ColumnId> = new Set<ColumnId>(["oiBar"]);

export type PresetId = "full" | "basic" | "greeks" | "liquidity" | "sensibull" | "compact" | "custom";

export const PRESETS: Record<Exclude<PresetId, "custom">, { label: string; description: string; columns: ColumnId[] }> = {
  full: {
    label: "Full",
    description: "OI change, OI, volume, IV, bid / ask and LTP (with change %)",
    columns: ["oiChg", "oi", "volume", "iv", "bidAsk", "ltp"],
  },
  // The id stays "sensibull" so preferences already stored in localStorage keep resolving;
  // only the visible label is neutral (no third-party brand names in the UI).
  sensibull: {
    label: "Classic",
    description: "Buildup, OI change, OI with bars, IV and LTP (with change %)",
    columns: ["buildup", "oiChg", "oi", "oiBar", "iv", "ltp"],
  },
  compact: {
    label: "Compact",
    description: "LTP and OI only: the phone layout",
    columns: ["oi", "ltp"],
  },
  basic: {
    label: "Basic",
    description: "OI, OI change, volume, IV and LTP",
    columns: ["oiChg", "oi", "oiBar", "volume", "iv", "ltp"],
  },
  greeks: {
    label: "Greeks",
    description: "IV, Δ, Γ, Θ, ν, ρ and LTP",
    columns: ["iv", "delta", "gamma", "theta", "vega", "rho", "ltp"],
  },
  liquidity: {
    label: "Liquidity",
    description: "Bid, ask, spread, volume, score, premium traded, probabilities",
    columns: ["probITM", "probTouch", "premium", "liquidity", "volume", "spread", "bid", "ask", "ltp"],
  },
};

// The full trader's view by default on desktop: positioning (OI change, OI), activity
// (volume), pricing (IV, bid / ask, LTP with change), laid out as calm two-line cells. Phones keep
// their own compact set. A preset the user picked is stored and still wins.
export const DEFAULT_PRESET: Exclude<PresetId, "custom"> = "full";
/** Phones (below 640px) keep their own column set, compact by default (no Buildup, no OI bar). */
export const MOBILE_DEFAULT_PRESET: Exclude<PresetId, "custom"> = "compact";
/** Viewport width below which the phone layout and its column preferences apply. */
export const MOBILE_BREAKPOINT = 640;

export const COLUMNS_KEY = "mc_chain_columns_v1";
export const MOBILE_COLUMNS_KEY = "mc_chain_columns_mobile_v1";
export const RANGE_KEY = "mc_chain_range_v1";
export const DELTA_VIEW_KEY = "mc_chain_delta_view_v1";
export const INSPECTOR_KEY = "mc_chain_inspector_v1";
export const DENSITY_KEY = "mc_chain_density_v1";
export const PHONE_METRIC_KEY = "mc_chain_phone_metric_v1";

/** Row height: "comfortable" (52px two-line rows, the default) or "compact" (32px, power users). */
export type ChainDensity = "comfortable" | "compact";
/** What the phone layout shows per side when it uses the default column set: price or open interest. */
export type PhoneMetric = "ltp" | "oi";

export interface ColumnPrefs {
  preset: PresetId;
  visible: ColumnId[];
}

const isColumnId = (x: unknown): x is ColumnId => typeof x === "string" && (COLUMN_ORDER as readonly string[]).includes(x);

/** Sort ids into canonical order and drop unknown or duplicate ids. */
export function normaliseColumns(ids: readonly unknown[]): ColumnId[] {
  const set = new Set(ids.filter(isColumnId));
  return COLUMN_ORDER.filter((id) => set.has(id));
}

export function presetColumns(preset: Exclude<PresetId, "custom">): ColumnId[] {
  return normaliseColumns(PRESETS[preset].columns);
}

/** Which preset (if any) exactly matches a column set. */
export function matchPreset(visible: readonly ColumnId[]): PresetId {
  const key = normaliseColumns(visible).join(",");
  for (const id of Object.keys(PRESETS) as Array<Exclude<PresetId, "custom">>) {
    if (presetColumns(id).join(",") === key) return id;
  }
  return "custom";
}

export function readColumnPrefs(key: string = COLUMNS_KEY, defaultPreset: Exclude<PresetId, "custom"> = DEFAULT_PRESET): ColumnPrefs {
  const fallback: ColumnPrefs = { preset: defaultPreset, visible: presetColumns(defaultPreset) };
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return fallback;
    const p = parsed as { visible?: unknown };
    const visible = Array.isArray(p.visible) ? normaliseColumns(p.visible) : [];
    if (visible.length === 0) return fallback;
    return { preset: matchPreset(visible), visible };
  } catch {
    return fallback;
  }
}

export function writeColumnPrefs(p: ColumnPrefs, key: string = COLUMNS_KEY): void {
  try {
    localStorage.setItem(key, JSON.stringify({ preset: p.preset, visible: p.visible }));
  } catch {
    /* ignore */
  }
}

export function readRange(): StrikeRange {
  try {
    const raw = localStorage.getItem(RANGE_KEY);
    if (raw === "all") return "all";
    const n = Number(raw);
    return (STRIKE_RANGES as Array<number | string>).includes(n) ? (n as StrikeRange) : 15;
  } catch {
    return 15;
  }
}

export function writeRange(r: StrikeRange): void {
  try {
    localStorage.setItem(RANGE_KEY, String(r));
  } catch {
    /* ignore */
  }
}

export function readBool(key: string, fallback = false): boolean {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : raw === "1";
  } catch {
    return fallback;
  }
}

export function writeBool(key: string, v: boolean): void {
  try {
    localStorage.setItem(key, v ? "1" : "0");
  } catch {
    /* ignore */
  }
}

export function readDensity(): ChainDensity {
  try {
    return localStorage.getItem(DENSITY_KEY) === "compact" ? "compact" : "comfortable";
  } catch {
    return "comfortable";
  }
}

export function writeDensity(d: ChainDensity): void {
  try {
    localStorage.setItem(DENSITY_KEY, d);
  } catch {
    /* ignore */
  }
}

export function readPhoneMetric(): PhoneMetric {
  try {
    return localStorage.getItem(PHONE_METRIC_KEY) === "oi" ? "oi" : "ltp";
  } catch {
    return "ltp";
  }
}

export function writePhoneMetric(m: PhoneMetric): void {
  try {
    localStorage.setItem(PHONE_METRIC_KEY, m);
  } catch {
    /* ignore */
  }
}
