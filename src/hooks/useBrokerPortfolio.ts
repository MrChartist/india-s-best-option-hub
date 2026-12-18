/**
 * Read-only Dhan portfolio (positions, funds, today's trades) for any page: src/lib/brokerPortfolio.ts
 * does the reads and the mapping; this hook decides when to read.
 *
 * - Every 15 s while the market is in session (pre-open, open, closing); once outside it.
 * - Paused while the tab is hidden (React Query does not poll in the background).
 * - A 401 (no Dhan credentials) stops polling and reports "no-credentials"; nothing is estimated.
 * - Each reading carries `asOf`; show it with brokerAsOfLabel() ("Broker · as of hh:mm:ss").
 *
 * Never places, modifies or cancels anything.
 */
import { useMemo } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { SAMPLE_DATA_MODE } from "@/lib/api/proxyClient";
import { DhanProxyError } from "@/lib/dhanProxyClient";
import {
  fetchBrokerFunds,
  fetchBrokerPositions,
  fetchBrokerTrades,
  toTrackerPositions,
  type BrokerFunds,
  type BrokerPosition,
  type BrokerReading,
  type BrokerTrade,
  type TrackerMapping,
} from "@/lib/brokerPortfolio";
import { getMarketSession, type MarketSession } from "@/lib/options/time";
import { useDocumentHidden } from "./useOrdersPollInterval";

export const BROKER_POLL_MS = 15_000;
const IN_SESSION: ReadonlySet<MarketSession> = new Set<MarketSession>(["pre-open", "open", "closing"]);

/** The poll interval: 15 s in session with the tab visible, else none. */
export function brokerPollInterval(o: { session: MarketSession; hidden: boolean; noCredentials: boolean }): number | false {
  if (o.hidden || o.noCredentials) return false;
  return IN_SESSION.has(o.session) ? BROKER_POLL_MS : false;
}

export type BrokerPortfolioStatus = "loading" | "ok" | "no-credentials" | "reads-off" | "unavailable" | "error";

export interface BrokerPortfolio {
  status: BrokerPortfolioStatus;
  positions: BrokerReading<BrokerPosition[]> | null;
  funds: BrokerReading<BrokerFunds> | null;
  trades: BrokerReading<BrokerTrade[]> | null;
  /** Open option positions as read-only Position Tracker rows (see toTrackerPositions). */
  tracker: TrackerMapping;
  error: string | null;
  refresh: () => void;
}

const is401 = (e: unknown): boolean => e instanceof DhanProxyError && e.status === 401;
/** The proxy answered that account reads are switched off (the native build ships with them off). */
export const isReadsOff = (e: unknown): boolean => e instanceof DhanProxyError && e.status === 503;
const stopAsking = (e: unknown): boolean => is401(e) || isReadsOff(e);

export interface UseBrokerPortfolioOptions {
  enabled?: boolean;
  /** Also read the trade book (the Journal import needs it; the tracker does not). Default true. */
  trades?: boolean;
  /** Clock for the session check (tests). */
  now?: () => Date;
}

export function useBrokerPortfolio(opts: UseBrokerPortfolioOptions = {}): BrokerPortfolio {
  const enabled = (opts.enabled ?? true) && !SAMPLE_DATA_MODE;
  const hidden = useDocumentHidden();
  const session = getMarketSession(opts.now ? opts.now() : new Date());
  const common = {
    enabled,
    retry: (count: number, e: Error) => !stopAsking(e) && count < 1,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    staleTime: 5_000,
  } as const;
  const interval = (q: { state: { error: unknown } }) => brokerPollInterval({ session, hidden, noCredentials: stopAsking(q.state.error) });

  const positions: UseQueryResult<BrokerReading<BrokerPosition[]>, Error> = useQuery({ ...common, queryKey: ["broker", "dhan", "positions"], queryFn: fetchBrokerPositions, refetchInterval: interval });
  const funds: UseQueryResult<BrokerReading<BrokerFunds>, Error> = useQuery({ ...common, queryKey: ["broker", "dhan", "funds"], queryFn: fetchBrokerFunds, refetchInterval: interval });
  const trades: UseQueryResult<BrokerReading<BrokerTrade[]>, Error> = useQuery({
    ...common,
    enabled: enabled && (opts.trades ?? true),
    queryKey: ["broker", "dhan", "trades"],
    queryFn: fetchBrokerTrades,
    refetchInterval: interval,
  });

  const errors = [positions.error, funds.error, trades.error].filter(Boolean);
  const status: BrokerPortfolioStatus = !enabled
    ? "unavailable"
    : errors.some(is401)
      ? "no-credentials"
      : errors.some(isReadsOff) && !(positions.data || funds.data)
        ? "reads-off"
      : positions.data || funds.data
        ? "ok"
        : errors.length
          ? "error"
          : "loading";
  const p = positions.data ?? null;
  const tracker = useMemo(() => (p ? toTrackerPositions(p.data, p.asOf) : { rows: [], skipped: [] }), [p]);

  return {
    status,
    positions: p,
    funds: funds.data ?? null,
    trades: trades.data ?? null,
    tracker,
    error: status === "error" && errors[0] instanceof Error ? (errors[0] as Error).message : null,
    refresh: () => {
      void positions.refetch();
      void funds.refetch();
      if (opts.trades ?? true) void trades.refetch();
    },
  };
}
