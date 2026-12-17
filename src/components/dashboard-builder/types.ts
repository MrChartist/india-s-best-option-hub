import type { BoardWidget, SizePreset, WidgetSettings } from "@/lib/dashboards";

/** Props every widget component receives. Section widgets ignore them. */
export interface WidgetProps {
  widgetId: string;
  settings: WidgetSettings;
  size: SizePreset;
  /** Save new settings for this widget (the note widget edits in place). */
  onSettingsChange?: (patch: WidgetSettings) => void;
}

export type WidgetAction =
  | { kind: "move"; delta: -1 | 1 }
  | { kind: "resize"; size: BoardWidget["size"] }
  | { kind: "height"; height: BoardWidget["height"] }
  | { kind: "remove" }
  | { kind: "duplicate" }
  | { kind: "hidden"; hidden: boolean }
  | { kind: "settings"; patch: WidgetSettings }
  | { kind: "rename"; title: string };

export type OnWidgetAction = (id: string, action: WidgetAction) => void;
