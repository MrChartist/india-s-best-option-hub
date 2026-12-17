/**
 * Board builder data model: several named boards, each an ordered list of widgets with a size,
 * a height and its own settings. Pure types and limits, shared by storage, migration, layout and
 * the React builder in src/components/dashboard-builder.
 */
import type { Density, SectionId } from "@/components/dashboard/dashboardModel";

export type { Density, SectionId };

/** Schema version written to storage. Bump it with a migration in storage.ts. */
export const BOARDS_SCHEMA_VERSION = 2;
export const MAX_BOARDS = 20;
export const MAX_WIDGETS = 40;
export const MAX_BOARD_NAME = 32;
export const MAX_WIDGET_TITLE = 40;

/** Width presets. Desktop is a 12-column grid, tablets 6 columns, phones one column. */
export type SizePreset = "S" | "M" | "L" | "Wide" | "Full";
export const SIZE_PRESETS: readonly SizePreset[] = ["S", "M", "L", "Wide", "Full"];

/** Height presets. "auto" grows with the content; the others fix the height and scroll inside. */
export type HeightPreset = "auto" | "short" | "medium" | "tall";
export const HEIGHT_PRESETS: readonly HeightPreset[] = ["auto", "short", "medium", "tall"];

/** Every dashboard section from before the builder is a widget with the same id. */
export type NewWidgetType =
  | "indexCard"
  | "miniChain"
  | "pcrMaxPain"
  | "ivRank"
  | "gexWalls"
  | "straddle"
  | "buildup"
  | "oiMovers"
  | "watchlist"
  | "paperPnl"
  | "alerts"
  | "events"
  | "note"
  | "quickLinks";

export type WidgetType = SectionId | NewWidgetType;

export type SettingValue = string | number | boolean | string[];
export type WidgetSettings = Record<string, SettingValue>;

export interface BoardWidget {
  id: string;
  type: WidgetType;
  size: SizePreset;
  height: HeightPreset;
  /** Kept on the board but not shown (from a workspace's hidden sections). */
  hidden?: boolean;
  /** Optional custom title. */
  title?: string;
  settings: WidgetSettings;
}

export interface Board {
  id: string;
  name: string;
  density: Density;
  widgets: BoardWidget[];
}

export interface BoardsState {
  version: typeof BOARDS_SCHEMA_VERSION;
  activeId: string;
  boards: Board[];
  /** Where the first state came from, for support and idempotent migration checks. */
  migratedFrom?: "workspaces";
}
