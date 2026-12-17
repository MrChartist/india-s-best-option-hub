/**
 * Column ids, presets and persisted chain preferences (columns and their order, strike range,
 * view mode, delta view, row height).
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

/**
 * Named column sets. "essential", "greeks", "oiFocus" and "full" are offered everywhere; "compact"
 * is the phone default (LTP and OI with a Price | OI switch). Anything else is "custom".
 * Older stored ids ("sensibull", "basic", "liquidity") are not read back: the stored column list
 * is, and `matchPreset` names it (the old Classic set is now OI focus).
 */
export type PresetId = "essential" | "greeks" | "oiFocus" | "full" | "compact" | "custom";
export type NamedPresetId = Exclude<PresetId, "custom">;

export const PRESETS: Record<NamedPresetId, { label: string; description: string; columns: ColumnId[] }> = {
  essential: {
    label: "Essential",
    description: "OI change, OI, IV and LTP (with change %)",
    columns: ["oiChg", "oi", "iv", "ltp"],
  },
  greeks: {
    label: "Greeks",
    description: "IV, Δ, Γ, Θ, ν, ρ and LTP",
    columns: ["iv", "delta", "gamma", "theta", "vega", "rho", "ltp"],
  },
  oiFocus: {
    label: "OI focus",
    description: "Buildup, OI change, OI with bars under the strike, IV and LTP",
    columns: ["buildup", "oiChg", "oi", "oiBar", "iv", "ltp"],
  },
  full: {
    label: "Full",
    description: "OI change, OI, volume, IV, bid / ask and LTP (with change %)",
    columns: ["oiChg", "oi", "volume", "iv", "bidAsk", "ltp"],
  },
  compact: {
    label: "Compact",
    description: "LTP or OI per side with a Price | OI switch: the phone layout",
    columns: ["oi", "ltp"],
  },
};

/** Presets shown in the column picker, in order. Phones also offer their Compact layout first. */
export const PICKER_PRESETS: readonly NamedPresetId[] = ["essential", "greeks", "oiFocus", "full"];
export const PHONE_PICKER_PRESETS: readonly NamedPresetId[] = ["compact", ...PICKER_PRESETS];

// The full trader's view by default on desktop: positioning (OI change, OI), activity
// (volume), pricing (IV, bid / ask, LTP with change), laid out as calm two-line cells. Phones keep
// their own compact set. A preset the user picked is stored and still wins.
export const DEFAULT_PRESET: NamedPresetId = "full";
/** Phones (below 640px) keep their own column set, compact by default (no Buildup, no OI bar). */
export const MOBILE_DEFAULT_PRESET: NamedPresetId = "compact";
/** Viewport width below which the phone layout and its column preferences apply. */
export const MOBILE_BREAKPOINT = 640;

export const COLUMNS_KEY = "mc_chain_columns_v1";
export const MOBILE_COLUMNS_KEY = "mc_chain_columns_mobile_v1";
export const RANGE_KEY = "mc_chain_range_v1";
export const DELTA_VIEW_KEY = "mc_chain_delta_view_v1";
export const INSPECTOR_KEY = "mc_chain_inspector_v1";
export const DENSITY_KEY = "mc_chain_density_v1";
export const PHONE_METRIC_KEY = "mc_chain_phone_metric_v1";
export const VIEW_MODE_KEY = "mc_chain_view_v1";

/** Table by expiry, or one strike across expiries. */
export type ChainViewMode = "expiration" | "strike";

/**
 * Row height. "auto" (the default) follows Personalise › Density; "comfortable" (52px two-line rows)
 * and "compact" (32px, power users) are the chain's own explicit override.
 */
export type ChainDensity = "auto" | "comfortable" | "compact";
/** What the phone layout shows per side when it uses the default column set: price or open interest. */
export type PhoneMetric = "ltp" | "oi";

export interface ColumnPrefs {
  preset: PresetId;
  /** Shown columns, as a set (canonical order). */
  visible: ColumnId[];
  /**
   * The user's column order for the call side, outer edge to strike (the put side mirrors it):
   * every column id once. Absent means the default order.
   */
  order?: ColumnId[];
  /** The last custom set, kept while a named preset is in use so "Custom" can bring it back. */
  custom?: { visible: ColumnId[]; order?: ColumnId[] };
}

const isColumnId = (x: unknown): x is ColumnId => typeof x === "string" && (COLUMN_ORDER as readonly string[]).includes(x);

/** Sort ids into canonical order and drop unknown or duplicate ids. */
export function normaliseColumns(ids: readonly unknown[]): ColumnId[] {
  const set = new Set(ids.filter(isColumnId));
  return COLUMN_ORDER.filter((id) => set.has(id));
}

export function presetColumns(preset: NamedPresetId): ColumnId[] {
  return normaliseColumns(PRESETS[preset].columns);
}

/** A full column order: known ids first (deduplicated), then any missing ids in default order. */
export function normaliseOrder(ids: readonly unknown[] | undefined): ColumnId[] {
  const out: ColumnId[] = [];
  for (const x of ids ?? []) if (isColumnId(x) && !out.includes(x)) out.push(x);
  for (const id of COLUMN_ORDER) if (!out.includes(id)) out.push(id);
  return out;
}

export function isDefaultOrder(order: readonly ColumnId[] | undefined): boolean {
  if (!order) return true;
  return normaliseOrder(order).every((id, i) => id === COLUMN_ORDER[i]);
}

/** Which preset (if any) exactly matches a column set. A custom order always makes it "custom". */
export function matchPreset(visible: readonly ColumnId[], order?: readonly ColumnId[]): PresetId {
  if (!isDefaultOrder(order)) return "custom";
  const key = normaliseColumns(visible).join(",");
  for (const id of Object.keys(PRESETS) as NamedPresetId[]) {
    if (presetColumns(id).join(",") === key) return id;
  }
  return "custom";
}

/** The shown columns in the user's order (call side, outer edge to strike). */
export function orderedColumns(p: Pick<ColumnPrefs, "visible" | "order">): ColumnId[] {
  const set = new Set(p.visible);
  return normaliseOrder(p.order).filter((id) => set.has(id));
}

/** Build prefs from a column set and order, remembering the set when it is custom. */
function withOrder(visible: ColumnId[], order: readonly ColumnId[] | undefined, prev?: ColumnPrefs["custom"]): ColumnPrefs {
  const keep = order && !isDefaultOrder(order) ? normaliseOrder(order) : undefined;
  const preset = matchPreset(visible, keep);
  const base: ColumnPrefs = keep ? { preset, visible, order: keep } : { preset, visible };
  if (preset === "custom") return { ...base, custom: keep ? { visible, order: keep } : { visible } };
  return prev ? { ...base, custom: prev } : base;
}

/** Choose a named preset: its columns, in the default order. A custom set is remembered. */
export function applyPreset(preset: NamedPresetId, prev?: ColumnPrefs): ColumnPrefs {
  const base: ColumnPrefs = { preset, visible: presetColumns(preset) };
  return prev?.custom ? { ...base, custom: prev.custom } : base;
}

/** Bring back the remembered custom set (no-op when there is none). */
export function applyCustom(p: ColumnPrefs): ColumnPrefs {
  if (!p.custom) return p;
  return withOrder(normaliseColumns(p.custom.visible), p.custom.order, p.custom);
}

/** Show or hide one column. At least one column always stays. The order is kept. */
export function toggleColumn(p: ColumnPrefs, id: ColumnId, on: boolean): ColumnPrefs {
  const visible = normaliseColumns(on ? [...p.visible, id] : p.visible.filter((x) => x !== id));
  if (visible.length === 0) return p;
  return withOrder(visible, p.order, p.custom);
}

/** Move a shown column one place towards the outer edge (-1) or the strike (+1), past hidden ones. */
export function moveColumn(p: ColumnPrefs, id: ColumnId, dir: -1 | 1): ColumnPrefs {
  const shown = orderedColumns(p);
  const i = shown.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= shown.length) return p;
  const full = normaliseOrder(p.order);
  const a = full.indexOf(shown[i]);
  const b = full.indexOf(shown[j]);
  [full[a], full[b]] = [full[b], full[a]];
  return withOrder(p.visible, full, p.custom);
}

/** Back to the default order, keeping the shown columns. */
export function resetOrder(p: ColumnPrefs): ColumnPrefs {
  return withOrder(p.visible, undefined, p.custom);
}

export function readColumnPrefs(key: string = COLUMNS_KEY, defaultPreset: NamedPresetId = DEFAULT_PRESET): ColumnPrefs {
  const fallback: ColumnPrefs = { preset: defaultPreset, visible: presetColumns(defaultPreset) };
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return fallback;
    const p = parsed as { visible?: unknown; order?: unknown; custom?: { visible?: unknown; order?: unknown } };
    const visible = Array.isArray(p.visible) ? normaliseColumns(p.visible) : [];
    if (visible.length === 0) return fallback;
    const cv = p.custom && Array.isArray(p.custom.visible) ? normaliseColumns(p.custom.visible) : [];
    const custom = cv.length > 0 ? withOrder(cv, Array.isArray(p.custom?.order) ? p.custom.order.filter(isColumnId) : undefined).custom : undefined;
    return withOrder(visible, Array.isArray(p.order) ? p.order.filter(isColumnId) : undefined, custom);
  } catch {
    return fallback;
  }
}

export function writeColumnPrefs(p: ColumnPrefs, key: string = COLUMNS_KEY): void {
  try {
    const order = p.order && !isDefaultOrder(p.order) ? normaliseOrder(p.order) : undefined;
    localStorage.setItem(key, JSON.stringify({ preset: p.preset, visible: p.visible, ...(order ? { order } : {}), ...(p.custom ? { custom: p.custom } : {}) }));
  } catch {
    /* ignore */
  }
}

export function readViewMode(): ChainViewMode {
  try {
    return localStorage.getItem(VIEW_MODE_KEY) === "strike" ? "strike" : "expiration";
  } catch {
    return "expiration";
  }
}

export function writeViewMode(v: ChainViewMode): void {
  try {
    localStorage.setItem(VIEW_MODE_KEY, v);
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
    const v = localStorage.getItem(DENSITY_KEY);
    return v === "compact" || v === "comfortable" ? v : "auto";
  } catch {
    return "auto";
  }
}

export function writeDensity(d: ChainDensity): void {
  try {
    // "Follow app setting" is the absence of an override.
    if (d === "auto") localStorage.removeItem(DENSITY_KEY);
    else localStorage.setItem(DENSITY_KEY, d);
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
