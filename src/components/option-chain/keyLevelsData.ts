/**
 * Inputs for the chain's "Key levels" chart: option-derived levels from the chain model, the ±1σ
 * expected move, and a fallback previous session for the pivots (index quote after the close, or a
 * labelled sample session in sample mode). Nothing is filled in for live data.
 */
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { IndexData } from "@/lib/mockData";
import { getMarketSession, type MarketSession } from "@/lib/options";
import { expectedMoveToExpiry, isValidSession, sampleSession, type SessionHLC } from "@/lib/levels";
import type { KeyLevelsSpec } from "@/components/StockChart";
import type { GammaLevels } from "./gammaLevels";

export interface IndexSessionQuote {
  high: number;
  low: number;
  ltp: number;
  /** Last close, for the day's change (0 when the feed sent none). */
  prevClose: number;
}

/**
 * The underlying's day high / low / last from the app's polled index list (["nse-indices"], kept
 * fresh by the header). Read-only: it reads the cache without registering a query, so it can never
 * replace that query's options. (An earlier useQuery({ enabled: false }) without a queryFn did, and a
 * Refresh then failed with "No queryFn was passed".) Re-renders only when this symbol's numbers
 * change.
 */
export function useIndexSessionQuote(symbol: string): IndexSessionQuote | null {
  const qc = useQueryClient();
  const sym = symbol.toUpperCase();
  const read = useCallback(() => {
    const d = qc.getQueryData<{ data?: IndexData[] }>(["nse-indices"]);
    const q = d?.data?.find((x) => x.symbol?.toUpperCase() === sym);
    return q ? `${q.high}|${q.low}|${q.ltp}|${q.prevClose || (Number.isFinite(q.change) ? q.ltp - q.change : 0)}` : "";
  }, [qc, sym]);
  const subscribe = useCallback((onChange: () => void) => qc.getQueryCache().subscribe(onChange), [qc]);
  const snap = useSyncExternalStore(subscribe, read, read);
  return useMemo(() => {
    if (!snap) return null;
    const [high, low, ltp, prevClose] = snap.split("|").map(Number);
    return { high, low, ltp, prevClose };
  }, [snap]);
}

/**
 * The day's change of the chain's spot, measured from the index quote's previous close. Null when
 * there is no quote, or when it is too far from the spot to describe the same price.
 */
export function dayChange(spot: number, quote: Pick<IndexSessionQuote, "ltp" | "prevClose"> | null): { abs: number; pct: number } | null {
  if (!quote || !(spot > 0) || !(quote.prevClose > 0) || Math.abs(quote.ltp - spot) / spot > 0.01) return null;
  const abs = spot - quote.prevClose;
  return { abs, pct: (abs / quote.prevClose) * 100 };
}

/** Sessions in which the index quote's high / low / last describe a finished day. */
const SESSION_DONE: ReadonlySet<MarketSession> = new Set(["closing", "closed", "holiday", "weekend"]);

export interface ChainKeyLevelsInput {
  hasData: boolean;
  isSample: boolean;
  symbol: string;
  expiry: string;
  spot: number;
  forward: number;
  /** ATM IV in percent (14 = 14%). */
  atmIvPct: number;
  maxPain: number;
  maxOiStrike: { ce: number; pe: number };
  gamma: GammaLevels | null;
  quote: IndexSessionQuote | null;
  now?: Date;
}

export function chainKeyLevels(i: ChainKeyLevelsInput): KeyLevelsSpec | undefined {
  if (!i.hasData) return undefined;
  const now = i.now ?? new Date();
  const iv = i.atmIvPct > 0 ? i.atmIvPct / 100 : NaN;
  const anchor = Number.isFinite(i.forward) && i.forward > 0 ? i.forward : i.spot;
  let fallbackSession: (SessionHLC & { source: string }) | null = null;
  if (i.isSample) {
    const s = sampleSession(i.spot, iv);
    if (s) fallbackSession = { ...s, source: "a sample session around the sample spot (Sample, not market data)" };
  } else if (i.quote && SESSION_DONE.has(getMarketSession(now))) {
    const s = { high: i.quote.high, low: i.quote.low, close: i.quote.ltp };
    if (isValidSession(s)) fallbackSession = { ...s, source: `the last completed ${i.symbol} session (index quote)` };
  }
  return {
    levels: {
      spot: i.spot,
      callWall: i.maxOiStrike.ce,
      putWall: i.maxOiStrike.pe,
      maxPain: i.maxPain,
      gammaFlip: i.gamma?.flip ?? null,
      absGamma: i.gamma?.absGamma ?? null,
      expectedMove: i.expiry ? expectedMoveToExpiry(anchor, iv, i.expiry, now) : null,
    },
    fallbackSession,
    expiry: i.expiry || undefined,
  };
}
