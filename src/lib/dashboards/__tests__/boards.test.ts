import { describe, expect, it } from "vitest";
import {
  COLUMNS,
  MAX_BOARDS,
  MAX_WIDGETS,
  activeBoard,
  addWidget,
  allowedSizes,
  breakpointFor,
  createBoard,
  createWidget,
  defaultBoardsState,
  deleteBoard,
  duplicateBoard,
  duplicateWidget,
  moveBoard,
  moveBoardBy,
  moveWidget,
  moveWidgetBy,
  removeWidget,
  renameBoard,
  renameWidget,
  resizeWidget,
  restoreBoard,
  restoreWidget,
  setWidgetHeight,
  setWidgetHidden,
  spanFor,
  switchBoard,
  updateWidgetSettings,
  type Board,
} from "@/lib/dashboards";

const board = (): Board => ({
  id: "b",
  name: "Test",
  density: "comfortable",
  widgets: [createWidget("note", { id: "a" }), createWidget("miniChain", { id: "b" }), createWidget("indices", { id: "c" }), createWidget("pcrMaxPain", { id: "d" })],
});
const ids = (b: Board) => b.widgets.map((w) => w.id);

describe("board CRUD", () => {
  it("creates from blank and from a template, switching to the new board", () => {
    let s = defaultBoardsState();
    s = createBoard(s, { name: "Morning scan", template: "blank", id: "m" });
    expect(activeBoard(s)).toMatchObject({ id: "m", name: "Morning scan", widgets: [] });
    s = createBoard(s, { template: "banknifty-desk", id: "bn" });
    expect(activeBoard(s).name).toBe("BANKNIFTY desk");
    expect(activeBoard(s).widgets.length).toBeGreaterThan(4);
    expect(activeBoard(s).widgets.every((w) => w.settings.symbol === undefined || w.settings.symbol === "BANKNIFTY")).toBe(true);
    s = createBoard(s, { name: "morning SCAN", id: "m2" });
    expect(activeBoard(s).name).toBe("morning SCAN (2)");
  });

  it("renames with a unique, trimmed name and ignores blanks", () => {
    let s = createBoard(defaultBoardsState(), { name: "Expiry day", id: "e" });
    s = renameBoard(s, "e", "  BANKNIFTY   desk  ");
    expect(activeBoard(s).name).toBe("BANKNIFTY desk");
    expect(renameBoard(s, "e", "   ")).toBe(s);
    expect(activeBoard(renameBoard(s, "e", "market overview")).name).toBe("market overview (2)");
  });

  it("duplicates with fresh widget ids right after the original", () => {
    const s0 = defaultBoardsState();
    const s = duplicateBoard(s0, "default", "copy");
    expect(s.boards.map((b) => b.id)).toEqual(["default", "copy"]);
    expect(s.activeId).toBe("copy");
    expect(s.boards[1].name).toBe("Market overview copy");
    expect(s.boards[1].widgets.map((w) => w.type)).toEqual(s0.boards[0].widgets.map((w) => w.type));
    expect(s.boards[1].widgets.some((w, i) => w.id === s0.boards[0].widgets[i].id)).toBe(false);
  });

  it("deletes with undo back into the same place, and never deletes the last board", () => {
    let s = defaultBoardsState();
    expect(deleteBoard(s, "default").deleted).toBeNull();
    s = createBoard(s, { name: "One", id: "one" });
    s = createBoard(s, { name: "Two", id: "two" });
    s = switchBoard(s, "one");
    const { state, deleted } = deleteBoard(s, "one");
    expect(state.boards.map((b) => b.id)).toEqual(["default", "two"]);
    expect(state.activeId).toBe("two");
    const back = restoreBoard(state, deleted!);
    expect(back.boards.map((b) => b.id)).toEqual(["default", "one", "two"]);
    expect(back.activeId).toBe("one");
    expect(back.boards[1]).toEqual(s.boards[1]);
    // Restoring twice is a no-op.
    expect(restoreBoard(back, deleted!)).toBe(back);
  });

  it("reorders boards", () => {
    let s = createBoard(defaultBoardsState(), { name: "One", id: "one" });
    s = createBoard(s, { name: "Two", id: "two" });
    expect(moveBoardBy(s, "two", -1).boards.map((b) => b.id)).toEqual(["default", "two", "one"]);
    expect(moveBoardBy(s, "default", -1)).toBe(s);
    expect(moveBoard(s, "two", 0).boards.map((b) => b.id)).toEqual(["two", "default", "one"]);
  });

  it("stops at the board cap", () => {
    let s = defaultBoardsState();
    for (let i = 0; i < MAX_BOARDS + 3; i++) s = createBoard(s, { name: `B${i}` });
    expect(s.boards).toHaveLength(MAX_BOARDS);
    expect(duplicateBoard(s, s.boards[0].id)).toBe(s);
  });
});

describe("layout operations", () => {
  it("reorders by drag target and by one step", () => {
    expect(ids(moveWidget(board(), "a", "c"))).toEqual(["b", "c", "a", "d"]);
    expect(ids(moveWidget(board(), "d", "a"))).toEqual(["d", "a", "b", "c"]);
    expect(ids(moveWidgetBy(board(), "b", -1))).toEqual(["b", "a", "c", "d"]);
    const b = board();
    expect(moveWidgetBy(b, "a", -1)).toBe(b);
    expect(moveWidgetBy(b, "d", 1)).toBe(b);
    expect(moveWidget(b, "a", "missing")).toBe(b);
  });

  it("resizes within each widget's min and max", () => {
    const b = board();
    expect(resizeWidget(b, "a", "Full").widgets[0].size).toBe("Full");
    expect(resizeWidget(b, "b", "S").widgets[1].size).toBe("M");
    expect(resizeWidget(b, "d", "Full").widgets[3].size).toBe("L");
    expect(resizeWidget(b, "c", "Full")).toBe(b);
    expect(allowedSizes("miniChain")).toEqual(["M", "L", "Wide", "Full"]);
    expect(setWidgetHeight(b, "a", "tall").widgets[0].height).toBe("tall");
  });

  it("maps sizes to 12, 6 and 1 columns", () => {
    expect(breakpointFor(375)).toBe("phone");
    expect(breakpointFor(900)).toBe("tablet");
    expect(breakpointFor(1440)).toBe("desktop");
    expect(COLUMNS).toEqual({ phone: 1, tablet: 6, desktop: 12 });
    expect(spanFor("S", "desktop")).toBe(3);
    expect(spanFor("L", "desktop")).toBe(6);
    expect(spanFor("Full", "tablet")).toBe(6);
    expect(spanFor("Wide", "phone")).toBe(1);
  });

  it("duplicates, removes, hides, renames and updates settings", () => {
    const dup = duplicateWidget(board(), "b", "b2");
    expect(ids(dup)).toEqual(["a", "b", "b2", "c", "d"]);
    expect(dup.widgets[2].settings).toEqual(dup.widgets[1].settings);
    expect(dup.widgets[2].settings).not.toBe(dup.widgets[1].settings);
    const removed = removeWidget(board(), "c");
    expect(ids(removed)).toEqual(["a", "b", "d"]);
    const undone = restoreWidget(removed, board().widgets[2], 2);
    expect(undone).toEqual(board());
    expect(restoreWidget(undone, board().widgets[2], 2)).toBe(undone);
    expect(setWidgetHidden(board(), "c", true).widgets[2].hidden).toBe(true);
    expect(setWidgetHidden(setWidgetHidden(board(), "c", true), "c", false).widgets[2]).not.toHaveProperty("hidden");
    expect(renameWidget(board(), "a", "  Plan  ").widgets[0].title).toBe("Plan");
    expect(renameWidget(board(), "a", " ").widgets[0]).not.toHaveProperty("title");
    expect(updateWidgetSettings(board(), "b", { symbol: "SENSEX" }).widgets[1].settings).toMatchObject({ symbol: "SENSEX", strikes: 5 });
  });

  it("stops adding at the widget cap", () => {
    let b: Board = { id: "x", name: "x", density: "comfortable", widgets: [] };
    for (let i = 0; i < MAX_WIDGETS + 5; i++) b = addWidget(b, createWidget("note"));
    expect(b.widgets).toHaveLength(MAX_WIDGETS);
  });
});
