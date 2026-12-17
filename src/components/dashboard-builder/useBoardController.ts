/**
 * All board state for the dashboard page: the boards (persisted, synced across tabs), edit mode,
 * the add-widget sheet, the dialogs, undo for deletes and removals, and share links in the URL
 * hash. Every handler is stable, so memoised widgets do not re-render when another one changes.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  BOARDS_KEY,
  MAX_BOARDS,
  activeBoard,
  addBoard,
  addWidget,
  boardShareUrl,
  createBoard,
  createWidget,
  decodeBoardShare,
  deleteBoard,
  duplicateBoard,
  duplicateWidget,
  exportBoard,
  loadBoards,
  moveBoardBy,
  moveWidget,
  moveWidgetBy,
  newWidgetId,
  parseStoredBoards,
  removeWidget,
  renameBoard,
  renameWidget,
  resizeWidget,
  restoreBoard,
  restoreWidget,
  saveBoards,
  setWidgetHeight,
  setWidgetHidden,
  shareCodeFromHash,
  switchBoard,
  updateActiveBoard,
  updateBoard,
  updateWidgetSettings,
  widgetDef,
  type Board,
  type BoardsState,
  type Density,
  type TemplateId,
  type WidgetType,
} from "@/lib/dashboards";
import { downloadText, istFileStamp } from "@/lib/download";
import type { BoardMenuActions } from "./BoardMenu";
import type { WidgetAction } from "./types";

export interface UndoEntry {
  id: number;
  message: string;
  apply: (s: BoardsState) => BoardsState;
}

const UNDO_MS = 10_000;

/** Boards from storage, saved after every change (not on first load), reloaded when another tab saves. */
function usePersistedBoards() {
  const [state, setState] = useState<BoardsState>(() => loadBoards());
  const [saved, setSaved] = useState(true);
  const dirty = useRef(false);
  useEffect(() => {
    if (dirty.current) setSaved(saveBoards(state));
  }, [state]);
  useEffect(() => {
    const on = (e: StorageEvent) => {
      if (e.key !== BOARDS_KEY) return;
      const next = parseStoredBoards(e.newValue);
      if (!next) return;
      dirty.current = false;
      setState(next);
    };
    window.addEventListener("storage", on);
    return () => window.removeEventListener("storage", on);
  }, []);
  const update = useCallback((fn: (s: BoardsState) => BoardsState) => {
    dirty.current = true;
    setState(fn);
  }, []);
  return { state, update, saved };
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function useBoardController(o: { showContext: boolean; onShowContext: (v: boolean) => void; onRestartTour: () => void }) {
  const { state, update, saved } = usePersistedBoards();
  const board = activeBoard(state);
  const boardRef = useRef(board);
  boardRef.current = board;
  const stateRef = useRef(state);
  stateRef.current = state;

  const [editing, setEditing] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [shared, setShared] = useState<{ board: Board | null; error: string | null } | null>(null);
  const [undo, setUndo] = useState<UndoEntry | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const undoSeq = useRef(0);

  const offerUndo = useCallback((message: string, apply: UndoEntry["apply"]) => {
    undoSeq.current += 1;
    setUndo({ id: undoSeq.current, message, apply });
  }, []);
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo((u) => (u?.id === undo.id ? null : u)), UNDO_MS);
    return () => clearTimeout(t);
  }, [undo]);
  const undoRef = useRef(undo);
  undoRef.current = undo;
  const runUndo = useCallback(() => {
    const u = undoRef.current;
    if (u) update(u.apply);
    setUndo(null);
  }, [update]);

  // ── Widgets ──
  const onAction = useCallback(
    (id: string, a: WidgetAction) => {
      const b = boardRef.current;
      const boardId = b.id;
      const on = (fn: (x: Board) => Board) => update((s) => updateBoard(s, boardId, fn));
      switch (a.kind) {
        case "move":
          return on((x) => moveWidgetBy(x, id, a.delta));
        case "resize":
          return on((x) => resizeWidget(x, id, a.size));
        case "height":
          return on((x) => setWidgetHeight(x, id, a.height));
        case "hidden":
          return on((x) => setWidgetHidden(x, id, a.hidden));
        case "settings":
          return on((x) => updateWidgetSettings(x, id, a.patch));
        case "rename":
          return on((x) => renameWidget(x, id, a.title));
        case "duplicate": {
          const src = b.widgets.find((w) => w.id === id);
          if (!src) return;
          const copyId = newWidgetId(src.type);
          on((x) => duplicateWidget(x, id, copyId));
          setHighlightId(copyId);
          return;
        }
        case "remove": {
          const index = b.widgets.findIndex((w) => w.id === id);
          if (index < 0) return;
          const w = b.widgets[index];
          on((x) => removeWidget(x, id));
          offerUndo(`Removed ${w.title || widgetDef(w.type).title}.`, (s) => updateBoard(s, boardId, (x) => restoreWidget(x, w, index)));
          return;
        }
      }
    },
    [update, offerUndo],
  );

  const onReorder = useCallback((activeId: string, overId: string) => update((s) => updateActiveBoard(s, (b) => moveWidget(b, activeId, overId))), [update]);

  const onAddWidget = useCallback(
    (type: WidgetType) => {
      const w = createWidget(type);
      update((s) => updateActiveBoard(s, (b) => addWidget(b, w)));
      setHighlightId(w.id);
    },
    [update],
  );
  const onShowWidget = useCallback((id: string) => update((s) => updateActiveBoard(s, (b) => setWidgetHidden(b, id, false))), [update]);

  // ── Boards ──
  const onSwitch = useCallback((id: string) => update((s) => switchBoard(s, id)), [update]);
  const onMoveBoard = useCallback((id: string, delta: -1 | 1) => update((s) => moveBoardBy(s, id, delta)), [update]);
  const onCreate = useCallback(
    ({ name, template }: { name: string; template: TemplateId }) => {
      update((s) => createBoard(s, { name, template }));
      if (template === "blank") {
        setEditing(true);
        setAddOpen(true);
      }
    },
    [update],
  );
  const onImport = useCallback((b: Board) => update((s) => addBoard(s, b)), [update]);

  const actions: BoardMenuActions = useMemo(
    () => ({
      rename: () => setRenameOpen(true),
      duplicate: () => update((s) => duplicateBoard(s, s.activeId)),
      move: (delta) => update((s) => moveBoardBy(s, s.activeId, delta)),
      density: (d: Density) => update((s) => updateActiveBoard(s, (b) => (b.density === d ? b : { ...b, density: d }))),
      exportFile: () => {
        const b = boardRef.current;
        const slug = b.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "board";
        return downloadText(`option-hub-board-${slug}-${istFileStamp()}.json`, exportBoard(b), "application/json") ? `Exported “${b.name}” as JSON.` : "Could not start the download in this browser.";
      },
      copyJson: async () => ((await copyText(exportBoard(boardRef.current))) ? `Copied “${boardRef.current.name}” as JSON.` : "Clipboard is blocked in this browser. Use Export instead."),
      copyLink: async () => {
        const r = boardShareUrl(boardRef.current, `${window.location.origin}${import.meta.env.BASE_URL ?? "/"}`);
        if (!r.ok || !r.url) return r.ok ? "Could not make a link." : r.error;
        return (await copyText(r.url)) ? "Share link copied. Whoever opens it sees a preview before adding the board." : "Clipboard is blocked in this browser. Export the board as JSON instead.";
      },
      importBoard: () => {
        setShared(null);
        setImportOpen(true);
      },
      remove: () => {
        const d = deleteBoard(stateRef.current, stateRef.current.activeId).deleted;
        if (!d) return;
        update((s) => deleteBoard(s, d.board.id).state);
        offerUndo(`Deleted “${d.board.name}”.`, (s) => restoreBoard(s, d));
        setEditing(false);
      },
      showContext: o.onShowContext,
      restartTour: o.onRestartTour,
    }),
    [update, offerUndo, o.onShowContext, o.onRestartTour],
  );

  // ── Share links: #board=… opens a preview ──
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    const code = shareCodeFromHash(location.hash);
    if (!code) return;
    const r = decodeBoardShare(code);
    setShared(r.ok ? { board: r.board, error: null } : { board: null, error: r.error });
    setImportOpen(true);
  }, [location.hash]);
  const onImportOpenChange = useCallback(
    (open: boolean) => {
      setImportOpen(open);
      if (open) return;
      setShared(null);
      // Drop the share code from the address so a reload does not ask again.
      if (shareCodeFromHash(location.hash) !== null) navigate({ pathname: location.pathname, search: location.search, hash: "" }, { replace: true });
    },
    [navigate, location.pathname, location.search, location.hash],
  );

  return {
    state,
    board,
    saved,
    editing,
    setEditing,
    addOpen,
    setAddOpen,
    newOpen,
    setNewOpen,
    renameOpen,
    setRenameOpen,
    importOpen,
    onImportOpenChange,
    shared,
    undo,
    runUndo,
    dismissUndo: () => setUndo(null),
    highlightId,
    onAction,
    onReorder,
    onAddWidget,
    onShowWidget,
    onSwitch,
    onMoveBoard,
    onCreate,
    onImport,
    onRename: (name: string) => update((s) => renameBoard(s, s.activeId, name)),
    actions,
    atLimit: state.boards.length >= MAX_BOARDS,
    showContext: o.showContext,
  };
}
