/**
 * Move Positions → Tracked rows into the paper account.
 *
 * Old 1Cliq paper fills were written to positionStore without a tag, so they cannot be told apart from
 * manual rows and stay under Tracked. This lets the user move any tracked row into the paper ledger
 * by hand: each row is booked at its entry price, with charges, as an imported order tagged
 * "manual-import" (order id derived from the row id, so a retry never books twice).
 *
 * Order of writes: paper account first; the rows leave positionStore only after that save succeeded.
 * Undo reverses both: the booked orders come out of the ledger, then the rows go back.
 */
import { toISTDate } from "@/lib/options";
import {
  createPaperState,
  externalFillProblem,
  funds,
  importExternalFills,
  importedOrderId,
  loadPaper,
  revertImportedFills,
  savePaper,
  type ExternalPaperFill,
  type Funds,
  type PaperState,
} from "@/lib/paperTrading";
import { getPositions, positionExpiryIso, savePositions, type TrackedPosition } from "@/lib/positionStore";

export function trackedToFill(p: TrackedPosition): ExternalPaperFill {
  const opened = p.entryDateIso ? toISTDate(p.entryDateIso, "09:15").getTime() : NaN;
  return {
    sourceId: p.id,
    symbol: p.symbol,
    expiry: positionExpiryIso(p),
    strike: p.strike,
    type: p.type,
    side: p.action,
    lots: p.lots,
    lotSize: p.lotSize,
    price: p.entryPrice,
    openedAt: Number.isFinite(opened) ? opened : undefined,
    origin: "ticket",
    importedFrom: "manual-import",
  };
}

export interface MovePlanRow {
  position: TrackedPosition;
  /** Estimated charges on the booking order (the same calculation the ledger will use). */
  charges: number;
  /** True when this row is already in the ledger (an earlier move that did not finish): it is only removed here. */
  alreadyBooked: boolean;
}

export interface MovePlan {
  bookable: MovePlanRow[];
  blocked: { position: TrackedPosition; reason: string }[];
  totalCharges: number;
  /** Paper funds now and after the move. */
  before: Funds;
  after: Funds;
  /** True when there is no paper account yet and one is created with the default capital. */
  newAccount: boolean;
}

function readPaper(): { state: PaperState; isNew: boolean } {
  const s = loadPaper();
  return s ? { state: s, isNew: false } : { state: createPaperState(), isNew: true };
}

/** Dry run of a move against the current paper account: what gets booked, what it costs, what stays. */
export function planMoveToPaper(rows: TrackedPosition[], o: { now?: Date; spots?: Record<string, number> } = {}): MovePlan {
  const now = o.now ?? new Date();
  const { state, isNew } = readPaper();
  const fills = rows.map(trackedToFill);
  const res = importExternalFills(state, fills, now);
  const byId = new Map(rows.map((p) => [p.id, p]));
  const orderCharges = (sid: string) => res.state.orders.find((x) => x.id === importedOrderId(sid))?.charges ?? 0;
  const bookable: MovePlanRow[] = [
    ...res.moved.map((f) => ({ position: byId.get(f.sourceId) as TrackedPosition, charges: orderCharges(f.sourceId), alreadyBooked: false })),
    ...res.already.map((f) => ({ position: byId.get(f.sourceId) as TrackedPosition, charges: 0, alreadyBooked: true })),
  ];
  const blocked = res.skipped.map((f) => ({ position: byId.get(f.sourceId) as TrackedPosition, reason: externalFillProblem(f) ?? "Cannot be booked" }));
  return {
    bookable,
    blocked,
    totalCharges: bookable.reduce((a, r) => a + r.charges, 0),
    before: funds(state, o.spots, now),
    after: funds(res.state, o.spots, now),
    newAccount: isNew,
  };
}

export interface MoveUndo {
  /** Rows taken out of positionStore, to put back. */
  rows: TrackedPosition[];
  /** Source ids whose imported orders to take back out of the ledger. */
  sourceIds: string[];
}

export type MoveResult =
  | { ok: true; moved: TrackedPosition[]; blocked: { position: TrackedPosition; reason: string }[]; undo: MoveUndo }
  | { ok: false; reason: string; blocked: { position: TrackedPosition; reason: string }[] };

/**
 * Book the rows into the paper account and, once that save succeeded, remove them from positionStore.
 * Rows that cannot be booked stay put and come back in `blocked`.
 */
export function moveToPaper(rows: TrackedPosition[], now: Date = new Date()): MoveResult {
  const { state } = readPaper();
  const res = importExternalFills(state, rows.map(trackedToFill), now);
  const byId = new Map(rows.map((p) => [p.id, p]));
  const blocked = res.skipped.map((f) => ({ position: byId.get(f.sourceId) as TrackedPosition, reason: externalFillProblem(f) ?? "Cannot be booked" }));
  const gone = [...res.moved, ...res.already].map((f) => f.sourceId);
  if (gone.length === 0) return { ok: false, reason: "None of the selected positions can be booked into the paper account.", blocked };
  if (res.moved.length > 0 && !savePaper(res.state)) {
    return { ok: false, reason: "Could not save the paper account (browser storage is full or blocked). Your positions were not moved.", blocked };
  }
  const goneSet = new Set(gone);
  const current = getPositions();
  const taken = current.filter((p) => goneSet.has(p.id));
  // Rows the caller held but the store no longer has (another tab removed them) still count as moved.
  const moved = gone.map((id) => taken.find((p) => p.id === id) ?? (byId.get(id) as TrackedPosition));
  if (taken.length > 0 && !savePositions(current.filter((p) => !goneSet.has(p.id)))) {
    return {
      ok: false,
      reason: "Booked in the paper account, but these rows could not be removed from Tracked (browser storage is full or blocked). Moving them again removes them without booking twice.",
      blocked,
    };
  }
  return { ok: true, moved, blocked, undo: { rows: moved, sourceIds: gone } };
}

/**
 * Undo a move: put the rows back in Tracked and take the booked orders back out of the paper ledger.
 * The rows are saved first, so a failure never leaves a position in neither place; if the paper save
 * then fails, the rows are taken out again and the move stands.
 */
export function undoMoveToPaper(undo: MoveUndo): { ok: true; restored: number } | { ok: false; reason: string } {
  const paper = loadPaper();
  const rev = paper ? revertImportedFills(paper, undo.sourceIds) : ({ ok: true, state: null, reverted: [] } as const);
  if (!rev.ok) return rev;
  const current = getPositions();
  const have = new Set(current.map((p) => p.id));
  const back = undo.rows.filter((p) => !have.has(p.id));
  if (back.length > 0 && !savePositions([...current, ...back])) return { ok: false, reason: "Could not save Tracked positions (browser storage is full or blocked). The positions stay in the paper account." };
  if (rev.state && rev.reverted.length > 0 && !savePaper(rev.state)) {
    if (back.length > 0) savePositions(current);
    return { ok: false, reason: "Could not save the paper account (browser storage is full or blocked). The positions stay in the paper account." };
  }
  return { ok: true, restored: back.length };
}
