/**
 * 1Cliq's bridge to the one paper ledger (the Paper Trading account in src/lib/paperTrading.ts).
 *
 * 1Cliq prices its own paper fills (bid/ask + slippage, see fillModel.ts) and books them here with
 * origin "1cliq", so 1Cliq, Paper Trading and Positions → Paper all read the same positions and P&L.
 * This file is the PAPER path only: nothing here can reach a broker.
 *
 * It also holds the one-time move of 1Cliq rows that an older build wrote into positionStore.
 */
import { paperPositionsAsTracked } from "@/components/positions/paperAccount";
import {
  ONE_CLIQ_QUOTE_SOURCE,
  createPaperState,
  fillAtPrice,
  hasManagedExit,
  importExternalFills,
  loadPaper,
  moveStopToCost,
  paperChangeIsMaterial,
  processTick,
  savePaper,
  setPositionExits,
  type ExitPatch,
  type ExitSettings,
  type ExternalPaperFill,
  type PaperPosition,
  type PaperState,
  type PlaceResult,
  type Quote,
  type TickEvent,
} from "@/lib/paperTrading";
import { getPositions, savePositions, type TrackedPosition } from "@/lib/positionStore";
import { toISTDate } from "@/lib/options";
import type { Position } from "@/lib/mockData";
import type { OptionType, Side } from "../types";

/** Set once the 1Cliq rows in positionStore have been moved into the paper ledger. */
export const ONE_CLIQ_MIGRATION_KEY = "mc_1cliq_paper_migrated_v1";

function readPaper(): PaperState {
  return loadPaper() ?? createPaperState();
}

/** Open paper positions in the Position shape the 1Cliq grid renders (id `paper:<contract key>`). */
export function loadOneCliqPaperPositions(): TrackedPosition[] {
  return paperPositionsAsTracked(loadPaper()?.positions);
}

export interface OneCliqFillInput {
  symbol: string;
  expiry: string;
  strike: number;
  optionType: OptionType;
  side: Side;
  lots: number;
  lotSize: number | undefined;
  price: number;
  /** Underlying spot when known, for the short-option margin estimate in the funds check. */
  spot?: number | null;
  /** Paper exits for the new position (stop, target, trailing, move to cost, time), already resolved against the fill price. */
  exits?: ExitSettings;
}

export type OneCliqFillResult = { ok: true; result: PlaceResult } | { ok: false; reason: string };

/**
 * Book a 1Cliq paper fill into the paper account and save it. Rejections (expired contract, kill
 * switch, daily loss cap, insufficient funds, unknown lot size, storage failure) leave the account as it was.
 */
export function recordOneCliqFill(f: OneCliqFillInput, now: Date = new Date()): OneCliqFillResult {
  if (!(f.lotSize && f.lotSize > 0)) return { ok: false, reason: `Lot size unknown for ${f.symbol}; the fill was not booked.` };
  const state = readPaper();
  const res = fillAtPrice(
    state,
    { symbol: f.symbol, expiry: f.expiry, strike: f.strike, type: f.optionType, side: f.side, lots: f.lots, lotSize: f.lotSize, orderType: "MARKET", origin: "1cliq", ...(f.exits ?? {}) },
    f.price,
    { now, spots: f.spot && f.spot > 0 ? { [f.symbol]: f.spot } : {}, quoteSource: ONE_CLIQ_QUOTE_SOURCE },
  );
  if (res.outcome !== "filled") return { ok: false, reason: res.message };
  if (!savePaper(res.state)) return { ok: false, reason: "Could not save the paper account (browser storage is full or blocked)." };
  return { ok: true, result: res };
}

/** Square off one paper position (as shown in the 1Cliq grid) at its current mark: all of it, or `lots`. */
export function closeOneCliqPosition(p: Position, now: Date = new Date(), lots?: number): OneCliqFillResult {
  const n = lots === undefined ? p.lots : Math.min(p.lots, Math.floor(lots));
  if (!(n >= 1)) return { ok: false, reason: "Exit at least one lot." };
  return recordOneCliqFill(
    { symbol: p.symbol, expiry: p.expiry, strike: p.strike, optionType: p.type, side: p.action === "BUY" ? "SELL" : "BUY", lots: n, lotSize: p.lotSize, price: p.currentPrice },
    now,
  );
}

/** Open paper positions in the ledger's own shape, keyed by the 1Cliq grid id (`paper:<contract key>`). */
export function loadOneCliqPaperBook(): Record<string, PaperPosition> {
  const out: Record<string, PaperPosition> = {};
  for (const p of loadPaper()?.positions ?? []) if (p.netLots !== 0) out[`paper:${p.key}`] = p;
  return out;
}

/** Change a paper position's exits from 1Cliq (paper only) and save. */
export function setOneCliqPaperExits(key: string, patch: ExitPatch): { ok: true } | { ok: false; reason: string } {
  const state = loadPaper();
  if (!state?.positions.some((p) => p.key === key)) return { ok: false, reason: "That position is no longer open." };
  return savePaper(setPositionExits(state, key, patch)) ? { ok: true } : { ok: false, reason: "Could not save the paper account (browser storage is full or blocked)." };
}

/** Move a paper position's stop to its entry price (paper only). */
export function moveOneCliqStopToCost(key: string): { ok: true; stop: number } | { ok: false; reason: string } {
  const state = loadPaper();
  if (!state) return { ok: false, reason: "No paper account yet." };
  const res = moveStopToCost(state, key);
  if (!res.ok) return res;
  return savePaper(res.state) ? { ok: true, stop: res.stop } : { ok: false, reason: "Could not save the paper account (browser storage is full or blocked)." };
}

/**
 * Run the paper engine's exits on the quotes 1Cliq can see (the terminal's chain and leg ticks), so a
 * trailing stop keeps working while only 1Cliq is open. The same processTick as Paper Trading; the
 * account is saved only when something material changed (an exit, a moved stop), never for marks alone.
 */
export function runOneCliqPaperExits(quotes: Record<string, Quote>, now: Date = new Date(), spots: Record<string, number> = {}): { changed: boolean; events: TickEvent[] } {
  const state = loadPaper();
  if (!state || !state.positions.some((p) => hasManagedExit(p) && quotes[p.key])) return { changed: false, events: [] };
  const res = processTick(state, quotes, now, spots);
  if (!paperChangeIsMaterial(state, res.state)) return { changed: false, events: [] };
  if (!savePaper(res.state)) return { changed: false, events: [] };
  return { changed: true, events: res.events };
}

// ── One-time migration of 1Cliq rows out of positionStore ──

function migrationDone(): boolean {
  try {
    return localStorage.getItem(ONE_CLIQ_MIGRATION_KEY) !== null;
  } catch {
    return true; // no storage: nothing to migrate
  }
}

function markMigrationDone(count: number): void {
  try {
    localStorage.setItem(ONE_CLIQ_MIGRATION_KEY, JSON.stringify({ at: new Date().toISOString(), moved: count }));
  } catch {
    /* storage unavailable: the per-row order id keeps a re-run from booking twice */
  }
}

function rowToFill(p: TrackedPosition): ExternalPaperFill {
  const opened = p.entryDateIso ? toISTDate(p.entryDateIso, "09:15").getTime() : NaN;
  return {
    sourceId: p.id,
    symbol: p.symbol,
    expiry: p.expiry,
    strike: p.strike,
    type: p.type,
    side: p.action,
    lots: p.lots,
    lotSize: p.lotSize,
    price: p.entryPrice,
    openedAt: Number.isFinite(opened) ? opened : undefined,
    origin: "1cliq",
  };
}

export interface OneCliqMigrationResult {
  /** Rows booked into the paper ledger by this run. */
  moved: number;
  /** Rows tagged 1Cliq that the ledger cannot hold (left in Positions). */
  skipped: number;
}

/**
 * Move positionStore rows created by 1Cliq (origin "1cliq") into the paper ledger at their entry price,
 * once. Order of writes: paper account first, then the rows are removed from positionStore, then the
 * done flag. A crash in between is safe: the ledger order id is derived from the row id, so a re-run
 * only removes the rows it already booked. Manual, imported and Strategy Builder rows are never touched.
 */
export function migrateOneCliqPositions(now: Date = new Date()): OneCliqMigrationResult {
  if (migrationDone()) return { moved: 0, skipped: 0 };
  const all = getPositions();
  const tagged = all.filter((p) => p.origin === "1cliq");
  if (tagged.length === 0) {
    markMigrationDone(0);
    return { moved: 0, skipped: 0 };
  }
  const res = importExternalFills(readPaper(), tagged.map(rowToFill), now);
  if (res.moved.length > 0 && !savePaper(res.state)) return { moved: 0, skipped: 0 }; // try again next load
  const gone = new Set([...res.moved, ...res.already].map((r) => r.sourceId));
  if (gone.size > 0 && !savePositions(all.filter((p) => !gone.has(p.id)))) return { moved: res.moved.length, skipped: res.skipped.length };
  markMigrationDone(res.moved.length);
  return { moved: res.moved.length, skipped: res.skipped.length };
}

/** Toast text for a migration that moved something, or null. */
export function migrationMessage(r: OneCliqMigrationResult): { title: string; description: string } | null {
  if (r.moved === 0 && r.skipped === 0) return null;
  const title = r.moved > 0 ? `Moved ${r.moved} 1Cliq paper position${r.moved === 1 ? "" : "s"} to your paper account` : "1Cliq paper positions could not be moved";
  const parts = ["1Cliq paper trades now live in Paper Trading, so there is one paper P&L. They were booked at their entry price, with charges."];
  if (r.skipped > 0) parts.push(`${r.skipped} row${r.skipped === 1 ? " has" : "s have"} no valid expiry or lot size and stayed in Positions → Tracked.`);
  return { title, description: parts.join(" ") };
}
