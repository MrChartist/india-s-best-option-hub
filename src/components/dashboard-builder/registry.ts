/**
 * Widget components and icons. Every widget is its own lazy chunk (React.lazy through
 * lazyWithRetry), so a board downloads only the widgets it shows. Metadata (titles, sizes,
 * settings) lives in src/lib/dashboards/catalog.ts.
 */
import type { ComponentType, LazyExoticComponent } from "react";
import { Activity, BarChart3, CalendarClock, Crosshair, Gauge, Layers, Newspaper, Target, TrendingUp, Zap } from "lucide-react";
import {
  ArrowIcon,
  BellIcon,
  EventsIcon,
  FuturesIcon,
  GammaIcon,
  IvIcon,
  JournalIcon,
  MaxPainIcon,
  OiIcon,
  OptionChainIcon,
  PayoffIcon,
  SpotIcon,
  StraddleIcon,
  WatchlistIcon,
} from "@/components/icons";
import { lazyWithRetry } from "@/lib/lazyWithRetry";
import type { Tone } from "@/components/ui/icon-tile";
import type { WidgetType } from "@/lib/dashboards";
import type { WidgetProps } from "./types";

type IconType = ComponentType<{ className?: string }>;
type LazyWidget = LazyExoticComponent<ComponentType<WidgetProps>>;

export interface WidgetEntry {
  Component: LazyWidget;
  Icon: IconType;
  /** "section": renders its own cards (the dashboard sections). "card": the frame draws the card. */
  chrome: "section" | "card";
}

/** Lazy component from a named export; section components take no props. */
function named<M>(load: () => Promise<M>, pick: (m: M) => ComponentType<never>): LazyWidget {
  return lazyWithRetry(() => load().then((m) => ({ default: pick(m) as unknown as ComponentType<WidgetProps> })));
}

const card = (load: () => Promise<{ default: ComponentType<WidgetProps> }>, Icon: IconType): WidgetEntry => ({ Component: lazyWithRetry(load), Icon, chrome: "card" });
const section = (Component: LazyWidget, Icon: IconType): WidgetEntry => ({ Component, Icon, chrome: "section" });

export const WIDGETS: Record<WidgetType, WidgetEntry> = {
  // Dashboard sections (same icons as before boards).
  indices: section(named(() => import("@/components/dashboard/IndexCards"), (m) => m.IndexCards), TrendingUp),
  brief: section(named(() => import("@/components/dashboard/DailyBrief"), (m) => m.DailyBrief), Newspaper),
  metrics: section(named(() => import("@/components/dashboard/KeyMetrics"), (m) => m.KeyMetrics), BarChart3),
  positioning: section(named(() => import("@/components/dashboard/FeatureCards"), (m) => m.FeatureCards), Crosshair),
  volatility: section(lazyWithRetry(() => import("./widgets/ExpectedMoves")), Target),
  expiry: section(named(() => import("@/components/dashboard/GiftNiftyExpiry"), (m) => m.GiftNiftyExpiry), CalendarClock),
  movers: section(named(() => import("@/components/dashboard/TopMovers"), (m) => m.TopMovers), Activity),
  futures: section(named(() => import("@/components/dashboard/FuturesVIX"), (m) => m.FuturesVIX), Gauge),
  ivScanner: section(named(() => import("@/components/IVRankWidget"), (m) => m.IVRankDashboard), Zap),
  sectors: section(named(() => import("@/components/dashboard/SectorHeatmap"), (m) => m.SectorHeatmap), Layers),
  active: section(named(() => import("@/components/dashboard/MostActiveFnO"), (m) => m.MostActiveFnO), Zap),
  breadth: section(named(() => import("@/components/dashboard/MarketBreadth"), (m) => m.MarketBreadth), BarChart3),
  // Compact widgets.
  indexCard: card(() => import("./widgets/IndexCardWidget"), SpotIcon),
  miniChain: card(() => import("./widgets/MiniChainWidget"), OptionChainIcon),
  pcrMaxPain: card(() => import("./widgets/PcrMaxPainWidget"), MaxPainIcon),
  ivRank: card(() => import("./widgets/IvRankWidget"), IvIcon),
  gexWalls: card(() => import("./widgets/GexWallsWidget"), GammaIcon),
  straddle: card(() => import("./widgets/StraddleWidget"), StraddleIcon),
  buildup: card(() => import("./widgets/BuildupWidget"), FuturesIcon),
  oiMovers: card(() => import("./widgets/OiMoversWidget"), OiIcon),
  watchlist: card(() => import("./widgets/WatchlistWidget"), WatchlistIcon),
  paperPnl: card(() => import("./widgets/PaperPnlWidget"), PayoffIcon),
  alerts: card(() => import("./widgets/AlertsWidget"), BellIcon),
  events: card(() => import("./widgets/EventsWidget"), EventsIcon),
  note: card(() => import("./widgets/NoteWidget"), JournalIcon),
  quickLinks: card(() => import("./widgets/QuickLinksWidget"), ArrowIcon),
};

/** Index status chip shown in the Indices section header (lazy, like the section). */
export const IndexCardsStatus = lazyWithRetry(() => import("@/components/dashboard/IndexCards").then((m) => ({ default: m.IndexCardsStatus })));

/** Subject colour of each widget's heading icon; matches the menu group of the page it leads to. */
export const WIDGET_TONE: Record<WidgetType, Tone> = {
  indices: "blue", brief: "orange", metrics: "indigo", positioning: "teal", volatility: "purple", expiry: "orange",
  movers: "blue", futures: "teal", ivScanner: "purple", sectors: "pink", active: "orange", breadth: "blue",
  indexCard: "blue", miniChain: "indigo", pcrMaxPain: "indigo", ivRank: "purple", gexWalls: "teal", straddle: "purple",
  buildup: "teal", oiMovers: "indigo", watchlist: "blue", paperPnl: "pink", alerts: "pink", events: "orange", note: "slate",
  quickLinks: "slate",
};
