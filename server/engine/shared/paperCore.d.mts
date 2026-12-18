export interface CoreQuote {
  bid: number;
  ask: number;
  ltp: number;
  /** Where the quote came from (kept by callers, ignored here). */
  source?: string;
}
export declare const TICK: number;
export declare function quoteMid(q: CoreQuote | null | undefined): number;
export declare function quoteMark(q: CoreQuote | null | undefined): number;
export declare function marketFillPrice(q: CoreQuote | null | undefined, side: "BUY" | "SELL", slippagePct: number): number;
export declare function limitFillPrice(
  q: CoreQuote | null | undefined,
  side: "BUY" | "SELL",
  limit: number,
  slippagePct: number,
): number;
export declare function stopTargetHit(
  netLots: number,
  mark: number,
  sl: number | undefined,
  target: number | undefined,
): "sl" | "target" | null;

/** A trailing stop: follows the best favourable mark by `amount` points or percent. */
export interface TrailSpec {
  unit: "pts" | "pct";
  amount: number;
  /** Start trailing only once the position is this many points in profit. */
  activateAfter?: number;
}
export type RatchetKind = "trail" | "breakeven";
export type ExitKind = "sl" | "trail" | "breakeven" | "target" | "time";
export interface ManagedExits {
  netLots: number;
  avgPrice: number;
  sl?: number;
  target?: number;
  trail?: TrailSpec;
  beAfter?: number;
  /** Epoch ms of the time exit. */
  timeExit?: number;
  peak?: number;
  trailStop?: number;
  trailKind?: RatchetKind;
}
export interface Ratchet {
  peak?: number;
  trailStop?: number;
  trailKind?: RatchetKind;
}
export declare const EXIT_KINDS: readonly ExitKind[];
export declare function normaliseTrail(t: unknown): TrailSpec | undefined;
export declare function hasManagedExit(p: Partial<ManagedExits> | null | undefined): boolean;
export declare function tighterStop(long: boolean, a: number | undefined, b: number | undefined): number | undefined;
export declare function trailStopFor(long: boolean, peak: number, trail: TrailSpec | undefined): number;
export declare function advanceExits(p: ManagedExits, mark: number): Ratchet & { changed: boolean };
export declare function effectiveStop(p: ManagedExits): { stop: number | undefined; kind: "sl" | RatchetKind | null };
export declare function evaluateExits(p: ManagedExits, mark: number, now: number): { ratchet: Ratchet & { changed: boolean }; hit: ExitKind | null; trigger: number };
export declare function mergeRatchet(netLots: number, a: Ratchet | null | undefined, b: Ratchet | null | undefined): Ratchet;
export declare function stopTriggered(side: "BUY" | "SELL", mark: number, trigger: number | undefined): boolean;
export declare function entryFill(
  o: { orderType?: "LIMIT" | "SL" | "SL-M"; side: "BUY" | "SELL"; limitPrice?: number; triggerPrice?: number; triggered?: boolean },
  q: CoreQuote | null | undefined,
  slippagePct: number,
): { price: number; triggered: boolean };
