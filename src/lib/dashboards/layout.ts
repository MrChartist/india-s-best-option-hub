/**
 * Pure layout logic for one board: grid spans per breakpoint, size clamping, and the edit
 * operations (add, move, resize, duplicate, remove, settings). Every function returns a new board
 * or the same object when nothing changes, so React can skip re-rendering untouched widgets.
 */
import { defaultSettings, widgetDef } from "./catalog";
import { MAX_WIDGETS, MAX_WIDGET_TITLE, SIZE_PRESETS, type Board, type BoardWidget, type HeightPreset, type SizePreset, type WidgetSettings, type WidgetType } from "./types";

/** Columns spanned in the 12-column desktop grid. */
export const DESKTOP_SPAN: Record<SizePreset, number> = { S: 3, M: 4, L: 6, Wide: 8, Full: 12 };
/** Columns spanned in the 6-column tablet grid. */
export const TABLET_SPAN: Record<SizePreset, number> = { S: 2, M: 3, L: 3, Wide: 6, Full: 6 };

export type Breakpoint = "phone" | "tablet" | "desktop";
export const COLUMNS: Record<Breakpoint, number> = { phone: 1, tablet: 6, desktop: 12 };

export function breakpointFor(width: number): Breakpoint {
  if (width >= 1280) return "desktop";
  if (width >= 768) return "tablet";
  return "phone";
}

export function spanFor(size: SizePreset, bp: Breakpoint): number {
  if (bp === "phone") return 1;
  return bp === "tablet" ? TABLET_SPAN[size] : DESKTOP_SPAN[size];
}

export const SIZE_LABEL: Record<SizePreset, string> = { S: "Small", M: "Medium", L: "Large", Wide: "Wide", Full: "Full width" };
export const HEIGHT_LABEL: Record<HeightPreset, string> = { auto: "Fit content", short: "Short", medium: "Medium", tall: "Tall" };

const rank = (s: SizePreset) => SIZE_PRESETS.indexOf(s);

/** Sizes a widget type allows, smallest first. */
export function allowedSizes(type: WidgetType): SizePreset[] {
  const d = widgetDef(type);
  return SIZE_PRESETS.filter((s) => rank(s) >= rank(d.minSize) && rank(s) <= rank(d.maxSize));
}

export function clampSize(type: WidgetType, size: SizePreset): SizePreset {
  const d = widgetDef(type);
  if (rank(size) < rank(d.minSize)) return d.minSize;
  if (rank(size) > rank(d.maxSize)) return d.maxSize;
  return size;
}

let counter = 0;
/** Unique widget id. `seed` makes ids deterministic (migration, tests). */
export function newWidgetId(type: string, seed?: string): string {
  if (seed) return seed;
  counter += 1;
  return `w-${type}-${Date.now().toString(36)}${counter.toString(36)}`;
}

export function createWidget(type: WidgetType, o: { id?: string; size?: SizePreset; height?: HeightPreset; settings?: WidgetSettings; title?: string; hidden?: boolean } = {}): BoardWidget {
  const d = widgetDef(type);
  const w: BoardWidget = {
    id: newWidgetId(type, o.id),
    type,
    size: clampSize(type, o.size ?? d.defaultSize),
    height: o.height ?? d.defaultHeight,
    settings: { ...defaultSettings(type), ...(o.settings ?? {}) },
  };
  if (o.title) w.title = o.title;
  if (o.hidden) w.hidden = true;
  return w;
}

const withWidgets = (board: Board, widgets: BoardWidget[]): Board => ({ ...board, widgets });

function patchWidget(board: Board, id: string, fn: (w: BoardWidget) => BoardWidget): Board {
  const i = board.widgets.findIndex((w) => w.id === id);
  if (i < 0) return board;
  const next = fn(board.widgets[i]);
  if (next === board.widgets[i]) return board;
  const widgets = board.widgets.slice();
  widgets[i] = next;
  return withWidgets(board, widgets);
}

/** Append a widget (or insert after `afterId`). Unchanged at the widget cap. */
export function addWidget(board: Board, widget: BoardWidget, afterId?: string): Board {
  if (board.widgets.length >= MAX_WIDGETS) return board;
  const widgets = board.widgets.slice();
  const at = afterId ? widgets.findIndex((w) => w.id === afterId) : -1;
  widgets.splice(at >= 0 ? at + 1 : widgets.length, 0, widget);
  return withWidgets(board, widgets);
}

export function removeWidget(board: Board, id: string): Board {
  if (!board.widgets.some((w) => w.id === id)) return board;
  return withWidgets(
    board,
    board.widgets.filter((w) => w.id !== id),
  );
}

/** Copy a widget (settings included) and place the copy right after it. */
export function duplicateWidget(board: Board, id: string, newId?: string): Board {
  const src = board.widgets.find((w) => w.id === id);
  if (!src) return board;
  const copy: BoardWidget = { ...src, id: newWidgetId(src.type, newId), settings: cloneSettings(src.settings) };
  delete copy.hidden;
  return addWidget(board, copy, id);
}

/** Move the widget `activeId` to where `overId` is (drag and drop). */
export function moveWidget(board: Board, activeId: string, overId: string): Board {
  const from = board.widgets.findIndex((w) => w.id === activeId);
  const to = board.widgets.findIndex((w) => w.id === overId);
  if (from < 0 || to < 0 || from === to) return board;
  return withWidgets(board, arrayMove(board.widgets, from, to));
}

/** Move a widget one step earlier (-1) or later (+1); phones and keyboard buttons. */
export function moveWidgetBy(board: Board, id: string, delta: -1 | 1): Board {
  const from = board.widgets.findIndex((w) => w.id === id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= board.widgets.length) return board;
  return withWidgets(board, arrayMove(board.widgets, from, to));
}

export function resizeWidget(board: Board, id: string, size: SizePreset): Board {
  return patchWidget(board, id, (w) => {
    const s = clampSize(w.type, size);
    return s === w.size ? w : { ...w, size: s };
  });
}

export function setWidgetHeight(board: Board, id: string, height: HeightPreset): Board {
  return patchWidget(board, id, (w) => (w.height === height ? w : { ...w, height }));
}

export function setWidgetHidden(board: Board, id: string, hidden: boolean): Board {
  return patchWidget(board, id, (w) => {
    if (!!w.hidden === hidden) return w;
    const next = { ...w };
    if (hidden) next.hidden = true;
    else delete next.hidden;
    return next;
  });
}

export function updateWidgetSettings(board: Board, id: string, patch: WidgetSettings): Board {
  return patchWidget(board, id, (w) => ({ ...w, settings: { ...w.settings, ...patch } }));
}

export function renameWidget(board: Board, id: string, title: string): Board {
  return patchWidget(board, id, (w) => {
    const t = title.replace(/\s+/g, " ").trim().slice(0, MAX_WIDGET_TITLE);
    const next = { ...w };
    if (t) next.title = t;
    else delete next.title;
    return next;
  });
}

export function arrayMove<T>(list: readonly T[], from: number, to: number): T[] {
  const out = list.slice();
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item);
  return out;
}

export function cloneSettings(s: WidgetSettings): WidgetSettings {
  const out: WidgetSettings = {};
  for (const [k, v] of Object.entries(s)) out[k] = Array.isArray(v) ? [...v] : v;
  return out;
}

export function cloneWidget(w: BoardWidget): BoardWidget {
  return { ...w, settings: cloneSettings(w.settings) };
}

/** Widgets that render outside edit mode. */
export function shownWidgets(board: Board): BoardWidget[] {
  return board.widgets.filter((w) => !w.hidden);
}

/** Undo a removal: put the widget back at its old index (no-op if it is already there). */
export function restoreWidget(board: Board, widget: BoardWidget, index: number): Board {
  if (board.widgets.some((w) => w.id === widget.id) || board.widgets.length >= MAX_WIDGETS) return board;
  const widgets = board.widgets.slice();
  widgets.splice(Math.max(0, Math.min(index, widgets.length)), 0, widget);
  return withWidgets(board, widgets);
}
