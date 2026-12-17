/**
 * Validate and repair anything read from storage, an import or a share link. Unknown widget types,
 * bad sizes and settings outside their schema are dropped or reset to defaults; counts are capped
 * at MAX_BOARDS boards and MAX_WIDGETS widgets per board. Never throws.
 */
import { defaultSettings, isWidgetType, widgetDef, type SettingField } from "./catalog";
import { clampSize } from "./layout";
import {
  BOARDS_SCHEMA_VERSION,
  HEIGHT_PRESETS,
  MAX_BOARDS,
  MAX_BOARD_NAME,
  MAX_WIDGETS,
  MAX_WIDGET_TITLE,
  SIZE_PRESETS,
  type Board,
  type BoardWidget,
  type BoardsState,
  type Density,
  type HeightPreset,
  type SizePreset,
  type WidgetSettings,
  type WidgetType,
} from "./types";

const ID_SHAPE = /^[\w-]{1,64}$/;
const SYMBOL_SHAPE = /^[A-Z0-9][A-Z0-9&\-_]{0,19}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const PATH_SHAPE = /^\/(?!\/)[a-z0-9\-/]{0,60}$/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export function cleanText(v: unknown, max: number): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

export function cleanBoardName(v: unknown, fallback: string): string {
  return cleanText(v, MAX_BOARD_NAME) || fallback;
}

/** "Writer" → "Writer (2)" when the name is taken (case-insensitive). */
export function uniqueBoardName(name: string, taken: readonly string[]): string {
  const lower = new Set(taken.map((t) => t.toLowerCase()));
  if (!lower.has(name.toLowerCase())) return name;
  for (let i = 2; i < 200; i++) {
    const candidate = `${name.slice(0, MAX_BOARD_NAME - 5)} (${i})`;
    if (!lower.has(candidate.toLowerCase())) return candidate;
  }
  return name;
}

let idCounter = 0;
export function newBoardId(): string {
  idCounter += 1;
  return `b-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

function sanitizeField(f: SettingField, v: unknown): string | number | string[] {
  switch (f.kind) {
    case "symbol": {
      const s = typeof v === "string" ? v.trim().toUpperCase() : "";
      return SYMBOL_SHAPE.test(s) ? s : f.default;
    }
    case "expiry":
      return typeof v === "string" && ISO_DATE.test(v) ? v : "";
    case "number": {
      const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
      if (!Number.isFinite(n)) return f.default;
      return Math.min(f.max, Math.max(f.min, Math.round(n)));
    }
    case "select":
      return typeof v === "string" && f.options.some((o) => o.value === v) ? v : f.default;
    case "text":
      // Plain text: keep line breaks, drop control characters other than newline and tab.
      // eslint-disable-next-line no-control-regex
      return typeof v === "string" ? v.replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "").slice(0, f.maxLength) : f.default;
    case "links": {
      if (!Array.isArray(v)) return [...f.default];
      const out: string[] = [];
      for (const p of v) if (typeof p === "string" && PATH_SHAPE.test(p) && !out.includes(p)) out.push(p);
      return out.slice(0, f.max);
    }
  }
}

/** Settings limited to the widget's schema, each value validated. */
export function sanitizeSettings(type: WidgetType, raw: unknown): WidgetSettings {
  const src = isObj(raw) ? raw : {};
  const out: WidgetSettings = {};
  for (const f of widgetDef(type).settings) out[f.key] = f.key in src ? sanitizeField(f, src[f.key]) : defaultSettings(type)[f.key];
  return out;
}

export function sanitizeWidget(raw: unknown, fallbackId: () => string): BoardWidget | null {
  if (!isObj(raw) || !isWidgetType(raw.type)) return null;
  const type = raw.type;
  const size = (SIZE_PRESETS as readonly string[]).includes(raw.size as string) ? (raw.size as SizePreset) : widgetDef(type).defaultSize;
  const height = (HEIGHT_PRESETS as readonly string[]).includes(raw.height as string) ? (raw.height as HeightPreset) : widgetDef(type).defaultHeight;
  const w: BoardWidget = {
    id: typeof raw.id === "string" && ID_SHAPE.test(raw.id) ? raw.id : fallbackId(),
    type,
    size: clampSize(type, size),
    height,
    settings: sanitizeSettings(type, raw.settings),
  };
  const title = cleanText(raw.title, MAX_WIDGET_TITLE);
  if (title) w.title = title;
  if (raw.hidden === true) w.hidden = true;
  return w;
}

/** A valid board, or null when `raw` is not a board at all. Widget ids are made unique. */
export function sanitizeBoard(raw: unknown, fallbackName = "Board"): Board | null {
  if (!isObj(raw) || !Array.isArray(raw.widgets)) return null;
  const id = typeof raw.id === "string" && ID_SHAPE.test(raw.id) ? raw.id : newBoardId();
  const seen = new Set<string>();
  let n = 0;
  const widgets: BoardWidget[] = [];
  for (const item of raw.widgets) {
    if (widgets.length >= MAX_WIDGETS) break;
    const w = sanitizeWidget(item, () => `${id}-w${++n}`);
    if (!w) continue;
    while (seen.has(w.id)) w.id = `${id}-w${++n}`;
    seen.add(w.id);
    widgets.push(w);
  }
  const density: Density = raw.density === "compact" ? "compact" : "comfortable";
  return { id, name: cleanBoardName(raw.name, fallbackName), density, widgets };
}

/** A valid state, or null when nothing usable is in `raw`. */
export function sanitizeBoardsState(raw: unknown): BoardsState | null {
  if (!isObj(raw) || !Array.isArray(raw.boards)) return null;
  const ids = new Set<string>();
  const names: string[] = [];
  const boards: Board[] = [];
  for (const item of raw.boards) {
    if (boards.length >= MAX_BOARDS) break;
    const b = sanitizeBoard(item, `Board ${boards.length + 1}`);
    if (!b) continue;
    if (ids.has(b.id)) b.id = newBoardId();
    ids.add(b.id);
    b.name = uniqueBoardName(b.name, names);
    names.push(b.name);
    boards.push(b);
  }
  if (boards.length === 0) return null;
  const activeId = typeof raw.activeId === "string" && ids.has(raw.activeId) ? raw.activeId : boards[0].id;
  const out: BoardsState = { version: BOARDS_SCHEMA_VERSION, activeId, boards };
  if (raw.migratedFrom === "workspaces") out.migratedFrom = "workspaces";
  return out;
}
