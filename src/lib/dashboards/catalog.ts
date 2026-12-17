/**
 * Widget catalogue: what every widget is called, where it sits in the "Add widget" library, its
 * default / minimum / maximum size and the settings it accepts. Pure data (no React), so storage
 * can validate saved settings against it. Icons and components live in
 * src/components/dashboard-builder/registry.tsx.
 */
import { SECTIONS, type SectionId } from "@/components/dashboard/dashboardModel";
import type { HeightPreset, SizePreset, WidgetType } from "./types";

export type WidgetCategory = "Markets" | "Options" | "Volatility" | "Positioning" | "Futures" | "Portfolio" | "Tools";
export const WIDGET_CATEGORIES: readonly WidgetCategory[] = ["Markets", "Options", "Volatility", "Positioning", "Futures", "Portfolio", "Tools"];

export const INDEX_SYMBOLS = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX", "BANKEX"] as const;

interface FieldBase {
  key: string;
  label: string;
  hint?: string;
}

export type SettingField =
  | (FieldBase & { kind: "symbol"; default: string; indicesOnly?: boolean })
  | (FieldBase & { kind: "expiry"; default: ""; symbolKey: string })
  | (FieldBase & { kind: "number"; default: number; min: number; max: number })
  | (FieldBase & { kind: "select"; default: string; options: ReadonlyArray<{ value: string; label: string }> })
  | (FieldBase & { kind: "text"; default: string; maxLength: number })
  | (FieldBase & { kind: "links"; default: readonly string[]; max: number });

export interface WidgetDef {
  type: WidgetType;
  title: string;
  /** One line for the library and the header subtitle. */
  description: string;
  category: WidgetCategory;
  tooltip?: string;
  defaultSize: SizePreset;
  minSize: SizePreset;
  maxSize: SizePreset;
  defaultHeight: HeightPreset;
  settings: readonly SettingField[];
  /** Set for widgets that were dashboard sections before boards existed. */
  section?: SectionId;
  /** Extra words for the library search. */
  keywords?: readonly string[];
}

const SECTION_CATEGORY: Record<SectionId, WidgetCategory> = {
  indices: "Markets",
  brief: "Markets",
  metrics: "Options",
  positioning: "Positioning",
  volatility: "Volatility",
  expiry: "Options",
  movers: "Markets",
  futures: "Markets",
  ivScanner: "Volatility",
  sectors: "Markets",
  active: "Futures",
  breadth: "Markets",
};

const SECTION_MIN: Partial<Record<SectionId, SizePreset>> = { sectors: "M", brief: "M", breadth: "M" };

const sectionDefs: WidgetDef[] = SECTIONS.map((s) => ({
  type: s.id,
  title: s.title,
  description: s.subtitle,
  tooltip: s.tooltip,
  category: SECTION_CATEGORY[s.id],
  defaultSize: "Full",
  minSize: SECTION_MIN[s.id] ?? "L",
  maxSize: "Full",
  defaultHeight: "auto",
  settings: [],
  section: s.id,
}));

const symbolField = (def = "NIFTY", indicesOnly = false): SettingField => ({ key: "symbol", label: "Symbol", kind: "symbol", default: def, indicesOnly });
const expiryField: SettingField = { key: "expiry", label: "Expiry", kind: "expiry", default: "", symbolKey: "symbol", hint: "Nearest unless you choose one" };

export const QUICK_LINK_DEFAULTS = ["/option-chain", "/oi-analysis", "/strategy-builder", "/gex", "/straddles", "/paper-trading"] as const;

const newDefs: WidgetDef[] = [
  {
    type: "indexCard",
    title: "Index card",
    description: "One index with its change and day range",
    category: "Markets",
    defaultSize: "S",
    minSize: "S",
    maxSize: "L",
    defaultHeight: "auto",
    settings: [symbolField("NIFTY", true)],
    keywords: ["spot", "quote", "price"],
  },
  {
    type: "miniChain",
    title: "Mini option chain",
    description: "Strikes around ATM with LTP, OI and OI change",
    category: "Options",
    defaultSize: "L",
    minSize: "M",
    maxSize: "Full",
    defaultHeight: "auto",
    settings: [symbolField(), expiryField, { key: "strikes", label: "Strikes each side of ATM", kind: "number", default: 5, min: 2, max: 10 }],
    keywords: ["chain", "ltp", "oi", "atm", "strikes"],
  },
  {
    type: "pcrMaxPain",
    title: "PCR and max pain",
    description: "Put-call ratio and max pain for the nearest expiry",
    category: "Options",
    defaultSize: "S",
    minSize: "S",
    maxSize: "L",
    defaultHeight: "auto",
    settings: [symbolField()],
    keywords: ["pcr", "max pain", "put call"],
  },
  {
    type: "ivRank",
    title: "IV rank",
    description: "IV rank and IV percentile over one year",
    category: "Volatility",
    defaultSize: "S",
    minSize: "S",
    maxSize: "L",
    defaultHeight: "auto",
    settings: [symbolField()],
    keywords: ["ivr", "ivp", "implied volatility", "percentile"],
  },
  {
    type: "gexWalls",
    title: "GEX walls",
    description: "Call wall, put wall and the gamma flip",
    category: "Positioning",
    defaultSize: "M",
    minSize: "S",
    maxSize: "L",
    defaultHeight: "auto",
    settings: [symbolField()],
    keywords: ["gamma", "gex", "wall", "flip", "dealer"],
  },
  {
    type: "straddle",
    title: "ATM straddle",
    description: "Today's at-the-money straddle premium and range",
    category: "Options",
    defaultSize: "S",
    minSize: "S",
    maxSize: "L",
    defaultHeight: "auto",
    settings: [symbolField(), expiryField],
    keywords: ["straddle", "premium", "expected move", "atm"],
  },
  {
    type: "buildup",
    title: "Futures build-up",
    description: "How many F&O stocks show each build-up today",
    category: "Futures",
    defaultSize: "M",
    minSize: "S",
    maxSize: "L",
    defaultHeight: "auto",
    settings: [],
    keywords: ["long build-up", "short covering", "unwinding", "oi"],
  },
  {
    type: "oiMovers",
    title: "OI movers",
    description: "F&O stocks with the largest OI change",
    category: "Futures",
    defaultSize: "M",
    minSize: "S",
    maxSize: "Wide",
    defaultHeight: "auto",
    settings: [
      { key: "side", label: "Show", kind: "select", default: "added", options: [{ value: "added", label: "OI added" }, { value: "shed", label: "OI shed" }] },
      { key: "rows", label: "Rows", kind: "number", default: 5, min: 3, max: 15 },
    ],
    keywords: ["open interest", "change", "movers"],
  },
  {
    type: "watchlist",
    title: "Watchlist",
    description: "Your saved symbols with price and change",
    category: "Portfolio",
    defaultSize: "M",
    minSize: "S",
    maxSize: "Wide",
    defaultHeight: "auto",
    settings: [{ key: "rows", label: "Rows", kind: "number", default: 8, min: 3, max: 20 }],
    keywords: ["favourites", "symbols"],
  },
  {
    type: "paperPnl",
    title: "Paper P&L",
    description: "Open paper positions and their unrealised P&L",
    category: "Portfolio",
    defaultSize: "M",
    minSize: "S",
    maxSize: "Wide",
    defaultHeight: "auto",
    settings: [{ key: "rows", label: "Rows", kind: "number", default: 5, min: 3, max: 15 }],
    keywords: ["paper trading", "positions", "pnl", "mtm"],
  },
  {
    type: "alerts",
    title: "Alerts",
    description: "Your alert rules and when they last fired",
    category: "Tools",
    defaultSize: "M",
    minSize: "S",
    maxSize: "Wide",
    defaultHeight: "auto",
    settings: [{ key: "rows", label: "Rows", kind: "number", default: 5, min: 3, max: 15 }],
    keywords: ["notifications", "rules", "triggers"],
  },
  {
    type: "events",
    title: "Upcoming events",
    description: "Results, macro data, holidays and expiries ahead",
    category: "Markets",
    defaultSize: "M",
    minSize: "S",
    maxSize: "Wide",
    defaultHeight: "auto",
    settings: [
      { key: "days", label: "Look ahead", kind: "select", default: "14", options: [{ value: "7", label: "7 days" }, { value: "14", label: "14 days" }, { value: "30", label: "30 days" }] },
      { key: "rows", label: "Rows", kind: "number", default: 6, min: 3, max: 15 },
    ],
    keywords: ["calendar", "results", "rbi", "holiday", "expiry"],
  },
  {
    type: "note",
    title: "Note",
    description: "A plain-text note for your plan or levels",
    category: "Tools",
    defaultSize: "S",
    minSize: "S",
    maxSize: "Full",
    defaultHeight: "auto",
    settings: [{ key: "text", label: "Note", kind: "text", default: "", maxLength: 2000 }],
    keywords: ["text", "plan", "memo", "levels"],
  },
  {
    type: "quickLinks",
    title: "Quick links",
    description: "Shortcuts to the pages you use most",
    category: "Tools",
    defaultSize: "S",
    minSize: "S",
    maxSize: "Wide",
    defaultHeight: "auto",
    settings: [{ key: "links", label: "Pages", kind: "links", default: QUICK_LINK_DEFAULTS, max: 12 }],
    keywords: ["shortcuts", "pages", "navigation"],
  },
];

export const WIDGET_DEFS: readonly WidgetDef[] = [...sectionDefs, ...newDefs];
const BY_TYPE = new Map<string, WidgetDef>(WIDGET_DEFS.map((d) => [d.type, d]));

export function isWidgetType(v: unknown): v is WidgetType {
  return typeof v === "string" && BY_TYPE.has(v);
}

export function widgetDef(type: WidgetType): WidgetDef {
  return BY_TYPE.get(type) as WidgetDef;
}

/** Default settings for a widget type. */
export function defaultSettings(type: WidgetType): Record<string, string | number | string[]> {
  const out: Record<string, string | number | string[]> = {};
  for (const f of widgetDef(type).settings) out[f.key] = Array.isArray(f.default) ? [...f.default] : (f.default as string | number);
  return out;
}

/** Case-insensitive search over title, description, category and keywords. */
export function searchWidgets(query: string, category: WidgetCategory | "All" = "All"): WidgetDef[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return WIDGET_DEFS.filter((d) => {
    if (category !== "All" && d.category !== category) return false;
    if (words.length === 0) return true;
    const hay = [d.title, d.description, d.category, ...(d.keywords ?? [])].join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
