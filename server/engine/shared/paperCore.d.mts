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
