/** Types for the proxy's paper engine, for the browser/proxy parity tests. */
import type { CoreQuote, ExitKind, Ratchet, TrailSpec } from "./shared/paperCore.mjs";

export interface PaperBookPosition extends Ratchet {
  key: string;
  symbol: string;
  expiry: string;
  strike: number;
  type: "CE" | "PE";
  lotSize: number;
  netLots: number;
  avgPrice: number;
  sl?: number;
  target?: number;
  trail?: TrailSpec;
  beAfter?: number;
  timeExit?: number;
}
export interface PaperBookOrder {
  id: string;
  symbol: string;
  expiry: string;
  strike: number;
  type: "CE" | "PE";
  lotSize: number;
  side: "BUY" | "SELL";
  lots: number;
  limitPrice?: number;
  orderType?: "LIMIT" | "SL" | "SL-M";
  triggerPrice?: number;
  triggered?: boolean;
  validUntil?: number;
}
export interface PaperEngineFill {
  id: string;
  kind: ExitKind | "limit";
  orderType?: "SL" | "SL-M";
  origin: "server";
  orderId?: string;
  key: string;
  symbol: string;
  expiry: string;
  strike: number;
  type: "CE" | "PE";
  side: "BUY" | "SELL";
  lots: number;
  lotSize: number;
  price: number;
  mark: number;
  quoteSource: string;
  ts: number;
  trigger: number;
}
export interface PaperSync {
  active: boolean;
  positions: PaperBookPosition[];
  orders: PaperBookOrder[];
  ackFillIds: string[];
  slippagePct: number;
}
export interface PaperBook {
  positions: PaperBookPosition[];
  orders: PaperBookOrder[];
  slippagePct: number;
  pending: PaperEngineFill[];
  syncedAt: number | null;
}
export declare function validatePaperSync(body: unknown): PaperSync;
export declare function mergePaperSync(book: Partial<PaperBook>, sync: PaperSync, now: number): PaperBook;
export declare function evaluatePaper(
  book: PaperBook,
  quoteFor: (c: PaperBookPosition | PaperBookOrder) => CoreQuote | null,
  now: number,
): { fills: PaperEngineFill[]; changed: boolean; book: PaperBook };
export declare function paperRatchets(book: PaperBook): Array<Ratchet & { key: string; netLots: number; avgPrice: number }>;
export declare function exitFillId(p: PaperBookPosition, kind: string): string;
export declare function exitSignature(p: PaperBookPosition): string;
export declare function limitFillId(orderId: string): string;
export declare function contractExpired(expiry: string, now: number): boolean;
export declare function describeFill(f: PaperEngineFill): { title: string; message: string; tone: string };
export declare const MAX_PAPER_POSITIONS: number;
export declare const MAX_PAPER_ORDERS: number;
