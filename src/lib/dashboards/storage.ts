/**
 * Persistence for boards. The boards live under BOARDS_KEY. On first run they are migrated from the
 * workspaces (or the single layout before them); those old keys are only read, never removed, so
 * an older build keeps working and the migration can run again with the same result. Everything
 * read is validated by sanitizeBoardsState. Never throws.
 */
import { DASH_LAYOUT_KEY, WELCOME_DISMISS_KEY } from "@/components/dashboard/dashboardModel";
import { TOUR_KEY } from "@/components/dashboard/onboarding";
import { WORKSPACES_KEY, loadWorkspaces } from "@/components/dashboard/workspaces";
import { migrateWorkspaces } from "./migrate";
import { sanitizeBoardsState } from "./sanitize";
import { boardFromTemplate, templateById } from "./templates";
import { BOARDS_SCHEMA_VERSION, type BoardsState } from "./types";

export const BOARDS_KEY = "mc_dash_boards_v2";

/** Every localStorage key the dashboard reads or writes, for backups. */
export const DASHBOARD_STORAGE_KEYS: readonly string[] = [BOARDS_KEY, WORKSPACES_KEY, DASH_LAYOUT_KEY, WELCOME_DISMISS_KEY, TOUR_KEY];

/** Board id used for a first-time user's board. */
export const DEFAULT_BOARD_ID = "default";

function storageOrNull(s?: Storage | null): Storage | null {
  if (s !== undefined) return s;
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function read(s: Storage | null, key: string): string | null {
  try {
    return s?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/** A first-time user's state: one "Market overview" board, identical to the old default dashboard. */
export function defaultBoardsState(): BoardsState {
  const t = templateById("market-overview")!;
  return { version: BOARDS_SCHEMA_VERSION, activeId: DEFAULT_BOARD_ID, boards: [boardFromTemplate(t, DEFAULT_BOARD_ID)] };
}

/** Parse stored JSON (any version we understand). */
export function parseStoredBoards(raw: string | null): BoardsState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { version?: unknown };
    // Only versions up to ours are understood; a newer build's data is left alone.
    if (typeof parsed?.version === "number" && parsed.version > BOARDS_SCHEMA_VERSION) return null;
    return sanitizeBoardsState(parsed);
  } catch {
    return null;
  }
}

/** Where the loaded state came from. "stored" is the only one that has been written already. */
export type BoardsOrigin = "stored" | "migrated" | "default";

export function loadBoardsWithOrigin(storage?: Storage | null): { state: BoardsState; origin: BoardsOrigin } {
  const s = storageOrNull(storage);
  const stored = parseStoredBoards(read(s, BOARDS_KEY));
  if (stored) return { state: stored, origin: "stored" };
  if (read(s, WORKSPACES_KEY) || read(s, DASH_LAYOUT_KEY)) return { state: migrateWorkspaces(loadWorkspaces(s)), origin: "migrated" };
  return { state: defaultBoardsState(), origin: "default" };
}

export function loadBoards(storage?: Storage | null): BoardsState {
  return loadBoardsWithOrigin(storage).state;
}

/** Persist boards. Returns false when storage is full or blocked. */
export function saveBoards(state: BoardsState, storage?: Storage | null): boolean {
  const s = storageOrNull(storage);
  if (!s) return false;
  try {
    s.setItem(BOARDS_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}
