/**
 * One board as JSON (export / import) and as a share link: the same JSON, base64url-encoded in the
 * URL hash (`#board=…`), which the dashboard imports after showing a preview. Import also accepts
 * a workspace export from the previous release. Every path goes through sanitizeBoard.
 */
import { workspaceToBoard } from "./migrate";
import { newBoardId, sanitizeBoard } from "./sanitize";
import { sanitizeWorkspaceState } from "@/components/dashboard/workspaces";
import { BOARDS_SCHEMA_VERSION, type Board } from "./types";

export const BOARD_EXPORT_KIND = "option-hub/board";
const LEGACY_EXPORT_KIND = "mr-chartist/dashboard-workspaces";
/** Longest JSON accepted from a paste, file or link. */
export const MAX_IMPORT_CHARS = 200_000;
/** Longest share-link payload; bigger boards are exported as a file instead. */
export const MAX_SHARE_CHARS = 60_000;
export const SHARE_HASH_KEY = "board";

export interface BoardExport {
  kind: typeof BOARD_EXPORT_KIND;
  version: typeof BOARDS_SCHEMA_VERSION;
  exportedAt?: string;
  board: Omit<Board, "id">;
}

function payload(board: Board, exportedAt?: string): BoardExport {
  const { id: _id, ...rest } = board;
  const out: BoardExport = { kind: BOARD_EXPORT_KIND, version: BOARDS_SCHEMA_VERSION, board: rest };
  if (exportedAt) out.exportedAt = exportedAt;
  return out;
}

/** Pretty JSON for a download or the clipboard. */
export function exportBoard(board: Board, now: Date = new Date()): string {
  return JSON.stringify(payload(board, now.toISOString()), null, 2);
}

export type BoardImportResult = { ok: true; board: Board } | { ok: false; error: string };

/** Give an imported board a fresh id and widget ids, so it never collides with an existing one. */
function rekey(board: Board, id: string): Board {
  return { ...board, id, widgets: board.widgets.map((w, i) => ({ ...w, id: `${id}-${i}-${w.type}` })) };
}

function fromBoardLike(raw: unknown, id: string): BoardImportResult {
  const b = sanitizeBoard(raw, "Imported board");
  if (!b) return { ok: false, error: "The board in this JSON is not readable." };
  const had = (raw as { widgets: unknown[] }).widgets.length;
  if (had > 0 && b.widgets.length === 0) return { ok: false, error: "No widgets in this board could be read." };
  return { ok: true, board: rekey(b, id) };
}

/** Parse a board from parsed JSON. Accepts a board export, a bare board, or a workspace export. */
export function boardFromJson(raw: unknown, id: string = newBoardId()): BoardImportResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "The JSON does not contain a dashboard board." };
  const r = raw as Record<string, unknown>;
  if (r.kind === BOARD_EXPORT_KIND || (r.board && typeof r.board === "object")) return fromBoardLike(r.board, id);
  if (Array.isArray(r.widgets)) return fromBoardLike(r, id);
  if (r.kind === LEGACY_EXPORT_KIND || Array.isArray(r.workspaces)) {
    const ws = sanitizeWorkspaceState({ activeId: "", workspaces: r.workspaces });
    if (!ws) return { ok: false, error: "No usable workspace was found in the JSON." };
    return { ok: true, board: rekey(workspaceToBoard(ws.workspaces[0]), id) };
  }
  return { ok: false, error: "The JSON does not contain a dashboard board." };
}

export function importBoard(text: string, id?: string): BoardImportResult {
  if (text.length > MAX_IMPORT_CHARS) return { ok: false, error: "That is too large to be a board export." };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: "That is not valid JSON. Paste the text exported from this dashboard." };
  }
  return boardFromJson(raw, id);
}

// ───────────────────────── base64url ─────────────────────────

export function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(code: string): string | null {
  if (!/^[A-Za-z0-9_-]*$/.test(code)) return null;
  try {
    const b64 = code.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((code.length + 3) % 4);
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

// ───────────────────────── Share links ─────────────────────────

export type ShareCodeResult = { ok: true; code: string } | { ok: false; error: string };

export function encodeBoardShare(board: Board): ShareCodeResult {
  const code = toBase64Url(JSON.stringify(payload(board)));
  if (code.length > MAX_SHARE_CHARS) return { ok: false, error: "This board is too large for a link. Export it as JSON instead." };
  return { ok: true, code };
}

/** Full link that opens the dashboard with the board preview. `base` is the app's root URL. */
export function boardShareUrl(board: Board, base: string): ShareCodeResult & { url?: string } {
  const r = encodeBoardShare(board);
  if (!r.ok) return r;
  const root = base.split("#")[0];
  return { ...r, url: `${root}#${SHARE_HASH_KEY}=${r.code}` };
}

export function decodeBoardShare(code: string, id?: string): BoardImportResult {
  if (!code || code.length > MAX_SHARE_CHARS) return { ok: false, error: "This share link is too long or empty." };
  const text = fromBase64Url(code);
  if (text === null) return { ok: false, error: "This share link is damaged. Ask for a new one." };
  const r = importBoard(text, id);
  return r.ok ? r : { ok: false, error: "This share link does not contain a readable board." };
}

/** The share code in a location hash such as `#board=abc`, or null. */
export function shareCodeFromHash(hash: string): string | null {
  const h = hash.startsWith("#") ? hash.slice(1) : hash;
  for (const part of h.split("&")) {
    const [k, v] = part.split("=");
    if (k === SHARE_HASH_KEY && v) return v;
  }
  return null;
}
