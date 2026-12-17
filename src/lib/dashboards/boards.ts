/**
 * Board CRUD on the whole state: create (blank or from a template), rename, duplicate, delete with
 * undo, reorder and switch. Pure functions; unchanged inputs come back as the same object.
 */
import { arrayMove, cloneWidget, newWidgetId } from "./layout";
import { cleanBoardName, newBoardId, uniqueBoardName } from "./sanitize";
import { boardFromTemplate, templateById, type TemplateId } from "./templates";
import { MAX_BOARDS, type Board, type BoardsState } from "./types";

export function activeBoard(state: BoardsState): Board {
  return state.boards.find((b) => b.id === state.activeId) ?? state.boards[0];
}

export function switchBoard(state: BoardsState, id: string): BoardsState {
  return id !== state.activeId && state.boards.some((b) => b.id === id) ? { ...state, activeId: id } : state;
}

export function updateBoard(state: BoardsState, id: string, fn: (b: Board) => Board): BoardsState {
  const i = state.boards.findIndex((b) => b.id === id);
  if (i < 0) return state;
  const next = fn(state.boards[i]);
  if (next === state.boards[i]) return state;
  const boards = state.boards.slice();
  boards[i] = next;
  return { ...state, boards };
}

export function updateActiveBoard(state: BoardsState, fn: (b: Board) => Board): BoardsState {
  return updateBoard(state, activeBoard(state).id, fn);
}

const names = (state: BoardsState, except?: string) => state.boards.filter((b) => b.id !== except).map((b) => b.name);

/** Add a board and make it active. Unchanged at the board cap. */
export function addBoard(state: BoardsState, board: Board): BoardsState {
  if (state.boards.length >= MAX_BOARDS) return state;
  const id = state.boards.some((b) => b.id === board.id) ? newBoardId() : board.id;
  const name = uniqueBoardName(cleanBoardName(board.name, `Board ${state.boards.length + 1}`), names(state));
  return { ...state, activeId: id, boards: [...state.boards, { ...board, id, name }] };
}

export function createBoard(state: BoardsState, o: { name?: string; template?: TemplateId; id?: string } = {}): BoardsState {
  const t = templateById(o.template ?? "blank") ?? templateById("blank")!;
  const id = o.id ?? newBoardId();
  return addBoard(state, boardFromTemplate(t, id, cleanBoardName(o.name, t.id === "blank" ? `Board ${state.boards.length + 1}` : t.name)));
}

export function renameBoard(state: BoardsState, id: string, name: string): BoardsState {
  return updateBoard(state, id, (b) => {
    const n = uniqueBoardName(cleanBoardName(name, b.name), names(state, id));
    return n === b.name ? b : { ...b, name: n };
  });
}

/** Copy a board with fresh widget ids, place it after the original and switch to it. */
export function duplicateBoard(state: BoardsState, id: string, newId: string = newBoardId()): BoardsState {
  const i = state.boards.findIndex((b) => b.id === id);
  if (i < 0 || state.boards.length >= MAX_BOARDS) return state;
  const src = state.boards[i];
  const copy: Board = {
    ...src,
    id: newId,
    name: uniqueBoardName(`${src.name.slice(0, 26)} copy`, names(state)),
    widgets: src.widgets.map((w, k) => ({ ...cloneWidget(w), id: newWidgetId(w.type, `${newId}-${k}-${w.type}`) })),
  };
  const boards = state.boards.slice();
  boards.splice(i + 1, 0, copy);
  return { ...state, boards, activeId: newId };
}

export interface DeletedBoard {
  board: Board;
  index: number;
  wasActive: boolean;
}

/** Delete a board. The last board cannot be deleted. Returns what undo needs. */
export function deleteBoard(state: BoardsState, id: string): { state: BoardsState; deleted: DeletedBoard | null } {
  const index = state.boards.findIndex((b) => b.id === id);
  if (index < 0 || state.boards.length <= 1) return { state, deleted: null };
  const boards = state.boards.filter((b) => b.id !== id);
  const wasActive = state.activeId === id;
  const activeId = wasActive ? boards[Math.min(index, boards.length - 1)].id : state.activeId;
  return { state: { ...state, boards, activeId }, deleted: { board: state.boards[index], index, wasActive } };
}

/** Undo a delete: the board goes back where it was (and becomes active again if it was). */
export function restoreBoard(state: BoardsState, d: DeletedBoard): BoardsState {
  if (state.boards.some((b) => b.id === d.board.id) || state.boards.length >= MAX_BOARDS) return state;
  const boards = state.boards.slice();
  boards.splice(Math.min(d.index, boards.length), 0, { ...d.board, name: uniqueBoardName(d.board.name, names(state)) });
  return { ...state, boards, activeId: d.wasActive ? d.board.id : state.activeId };
}

/** Move a board one place left (-1) or right (+1) in the tab row. */
export function moveBoardBy(state: BoardsState, id: string, delta: -1 | 1): BoardsState {
  const from = state.boards.findIndex((b) => b.id === id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= state.boards.length) return state;
  return { ...state, boards: arrayMove(state.boards, from, to) };
}

/** Move a board to a new index (drag in the phone sheet, tests). */
export function moveBoard(state: BoardsState, id: string, to: number): BoardsState {
  const from = state.boards.findIndex((b) => b.id === id);
  const dest = Math.max(0, Math.min(state.boards.length - 1, to));
  if (from < 0 || from === dest) return state;
  return { ...state, boards: arrayMove(state.boards, from, dest) };
}
