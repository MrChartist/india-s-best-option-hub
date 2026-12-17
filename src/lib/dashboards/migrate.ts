/**
 * Workspaces (named section layouts) → boards. Nothing is lost: each workspace becomes a board with
 * the same id, name and density; every section becomes a full-width widget in the same order, and
 * hidden sections stay on the board as hidden widgets. Ids are derived from the workspace and
 * section ids, so migrating the same workspaces twice gives an identical result.
 */
import type { WorkspaceState } from "@/components/dashboard/workspaces";
import { createWidget } from "./layout";
import { sanitizeBoardsState } from "./sanitize";
import { BOARDS_SCHEMA_VERSION, type Board, type BoardsState } from "./types";

export function workspaceToBoard(ws: WorkspaceState["workspaces"][number]): Board {
  return {
    id: ws.id,
    name: ws.name,
    density: ws.layout.density,
    widgets: ws.layout.order.map((section) => createWidget(section, { id: `${ws.id}-${section}`, size: "Full", hidden: ws.layout.hidden.includes(section) })),
  };
}

export function migrateWorkspaces(state: WorkspaceState): BoardsState {
  const raw: BoardsState = {
    version: BOARDS_SCHEMA_VERSION,
    activeId: state.activeId,
    boards: state.workspaces.map(workspaceToBoard),
    migratedFrom: "workspaces",
  };
  // Runs the same validation as a stored state (caps, unique names), so the result is stable.
  return sanitizeBoardsState(raw) ?? raw;
}
