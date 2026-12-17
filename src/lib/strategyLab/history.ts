/**
 * Undo/redo for the Strategy builder: a pure, immutable history stack. The page pushes the state it
 * is about to replace before each user edit; undo and redo swap the present with the nearest past or
 * future entry. No React here, so it is unit-tested.
 */

export interface History<T> {
  /** Older states, oldest first. */
  past: T[];
  /** States undone, nearest first. */
  future: T[];
  /** Key and time of the last push, so a burst of edits to one field becomes one undo step. */
  lastKey: string | null;
  lastAt: number;
}

export const HISTORY_LIMIT = 100;
/** Pushes with the same key closer together than this are merged into one undo step. */
export const COALESCE_MS = 800;

export function createHistory<T>(): History<T> {
  return { past: [], future: [], lastKey: null, lastAt: 0 };
}

export interface PushOptions<T> {
  /** Merge with the previous push when it had the same key and was less than COALESCE_MS ago. */
  key?: string;
  /** Epoch ms of the push (defaults to Date.now()). */
  at?: number;
  /** Equality used to skip no-op pushes (defaults to JSON equality). */
  equals?: (a: T, b: T) => boolean;
  limit?: number;
}

const jsonEquals = <T,>(a: T, b: T) => {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
};

/**
 * Record `present` (the state about to be replaced) as an undo step. Clears the redo list. A push
 * equal to the newest past entry, or a push merged with the previous one, leaves `past` as it is.
 */
export function pushHistory<T>(h: History<T>, present: T, o: PushOptions<T> = {}): History<T> {
  const at = o.at ?? Date.now();
  const key = o.key ?? null;
  const eq = o.equals ?? jsonEquals;
  const limit = Math.max(1, o.limit ?? HISTORY_LIMIT);
  const merge = key !== null && key === h.lastKey && at - h.lastAt < COALESCE_MS && h.past.length > 0;
  const last = h.past[h.past.length - 1];
  if (merge || (last !== undefined && eq(last, present))) return { past: h.past, future: [], lastKey: key, lastAt: at };
  const past = [...h.past, present];
  return { past: past.length > limit ? past.slice(past.length - limit) : past, future: [], lastKey: key, lastAt: at };
}

export function canUndo<T>(h: History<T>): boolean {
  return h.past.length > 0;
}

export function canRedo<T>(h: History<T>): boolean {
  return h.future.length > 0;
}

/** Step back: returns the state to show and the new history, or null when there is nothing to undo. */
export function undoHistory<T>(h: History<T>, present: T): { history: History<T>; state: T } | null {
  if (h.past.length === 0) return null;
  const state = h.past[h.past.length - 1];
  return { state, history: { past: h.past.slice(0, -1), future: [present, ...h.future], lastKey: null, lastAt: 0 } };
}

/** Step forward again after an undo. */
export function redoHistory<T>(h: History<T>, present: T): { history: History<T>; state: T } | null {
  if (h.future.length === 0) return null;
  const [state, ...rest] = h.future;
  return { state, history: { past: [...h.past, present], future: rest, lastKey: null, lastAt: 0 } };
}

/** Which history action a key event asks for: ⌘/Ctrl+Z undo, ⌘/Ctrl+Shift+Z or Ctrl+Y redo. */
export function historyKey(e: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }): "undo" | "redo" | null {
  if (e.altKey || !(e.ctrlKey || e.metaKey)) return null;
  const k = e.key.toLowerCase();
  if (k === "z") return e.shiftKey ? "redo" : "undo";
  if (k === "y" && e.ctrlKey && !e.metaKey) return "redo";
  return null;
}
