/**
 * Board templates. "Market overview" is exactly the dashboard from before boards (every section, in
 * the default order, full width, comfortable density). Scalper, Writer, Swing and Expiry port the
 * workspace presets; BANKNIFTY desk shows the compact widgets; Blank starts empty.
 */
import { DEFAULT_LAYOUT, type SectionId } from "@/components/dashboard/dashboardModel";
import { PRESETS, type PresetId } from "@/components/dashboard/workspaces";
import { createWidget } from "./layout";
import type { Board, BoardWidget, Density, SizePreset, WidgetSettings, WidgetType } from "./types";

export type TemplateId = "market-overview" | PresetId | "banknifty-desk" | "blank";

export interface BoardTemplate {
  id: TemplateId;
  name: string;
  description: string;
  density: Density;
  widgets: ReadonlyArray<{ type: WidgetType; size?: SizePreset; settings?: WidgetSettings }>;
}

const sections = (ids: readonly SectionId[]) => ids.map((type) => ({ type, size: "Full" as const }));
const visibleOf = (id: PresetId): SectionId[] => {
  const p = PRESETS.find((x) => x.id === id);
  return p ? p.layout.order.filter((s) => !p.layout.hidden.includes(s)) : [];
};
const presetDesc = (id: PresetId) => PRESETS.find((p) => p.id === id)?.description ?? "";
const presetDensity = (id: PresetId): Density => PRESETS.find((p) => p.id === id)?.layout.density ?? "comfortable";

export const TEMPLATES: readonly BoardTemplate[] = [
  {
    id: "market-overview",
    name: "Market overview",
    description: "Today's default dashboard: every section in the usual order.",
    density: DEFAULT_LAYOUT.density,
    widgets: sections(DEFAULT_LAYOUT.order),
  },
  { id: "scalper", name: "Scalper", description: presetDesc("scalper"), density: presetDensity("scalper"), widgets: sections(visibleOf("scalper")) },
  { id: "writer", name: "Writer", description: presetDesc("writer"), density: presetDensity("writer"), widgets: sections(visibleOf("writer")) },
  { id: "swing", name: "Swing", description: presetDesc("swing"), density: presetDensity("swing"), widgets: sections(visibleOf("swing")) },
  {
    id: "expiry",
    name: "Expiry",
    description: `${presetDesc("expiry")} Adds the ATM straddle, PCR and GEX walls at the top.`,
    density: presetDensity("expiry"),
    widgets: [
      { type: "straddle", size: "S", settings: { symbol: "NIFTY" } },
      { type: "pcrMaxPain", size: "S", settings: { symbol: "NIFTY" } },
      { type: "gexWalls", size: "L", settings: { symbol: "NIFTY" } },
      ...sections(visibleOf("expiry")),
    ],
  },
  {
    id: "banknifty-desk",
    name: "BANKNIFTY desk",
    description: "One index up close: chain around ATM, straddle, PCR, IV rank and gamma walls.",
    density: "comfortable",
    widgets: [
      { type: "indexCard", size: "S", settings: { symbol: "BANKNIFTY" } },
      { type: "straddle", size: "S", settings: { symbol: "BANKNIFTY" } },
      { type: "pcrMaxPain", size: "S", settings: { symbol: "BANKNIFTY" } },
      { type: "ivRank", size: "S", settings: { symbol: "BANKNIFTY" } },
      { type: "miniChain", size: "Wide", settings: { symbol: "BANKNIFTY" } },
      { type: "gexWalls", size: "M", settings: { symbol: "BANKNIFTY" } },
      { type: "events", size: "L" },
      { type: "note", size: "L" },
    ],
  },
  { id: "blank", name: "Blank", description: "Start empty and add the widgets you want.", density: "comfortable", widgets: [] },
];

export function templateById(id: string): BoardTemplate | undefined {
  return TEMPLATES.find((t) => t.id === id);
}

/** Widgets for a template. Ids are `${boardId}-${index}-${type}`, so a board built twice is identical. */
export function templateWidgets(t: BoardTemplate, boardId: string): BoardWidget[] {
  return t.widgets.map((w, i) => createWidget(w.type, { id: `${boardId}-${i}-${w.type}`, size: w.size, settings: w.settings }));
}

export function boardFromTemplate(t: BoardTemplate, id: string, name = t.name): Board {
  return { id, name, density: t.density, widgets: templateWidgets(t, id) };
}
