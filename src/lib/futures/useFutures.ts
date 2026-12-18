/** React hooks for the Futures page: overview, per-symbol history and an NSE history backfill. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  fetchFuturesDay,
  fetchSymbolSnapshot,
  isBseSymbol,
  isOfflineReason,
  latestBhavDate,
  loadOverview,
  type FuturesMode,
} from "./api";
import { proxyGet, type ProxyMeta } from "@/lib/api/proxyClient";
import { istDateString } from "@/lib/options";
import { isLiveSession } from "@/lib/marketData/policy";
import { parseLiveFutures, withLiveDay, type LiveFuturesRow } from "./live";
import { buildViews, historyDatesFor, type FuturesDay, type FuturesView } from "./model";
import { SAMPLE_SESSIONS, sampleFuturesHistory } from "./sample";
import { loadDays, saveDays, storedDates } from "./store";

/** Overview of index and stock futures (latest EOD file per symbol). */
export function useFuturesOverview(symbols: readonly string[]) {
  const key = symbols.join(",");
  return useQuery({
    queryKey: ["futures", "overview", key],
    queryFn: ({ signal }) => loadOverview(key ? key.split(",") : [], { signal }),
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
    refetchOnWindowFocus: false,
    retry: 0,
  });
}

export interface LiveFutures {
  rows: Map<string, LiveFuturesRow>;
  meta: ProxyMeta | null;
  /** True when fresh Dhan quotes are on screen. */
  active: boolean;
}

/**
 * Live futures quotes (Dhan, through the proxy) for the overview and the selected symbol. Polls
 * every 5 s in the session and every minute otherwise; off in sample mode. Without Dhan keys the
 * route answers 502 and the page stays on the end-of-day files.
 */
export function useLiveFutures(symbols: readonly string[], enabled: boolean) {
  const key = [...new Set(symbols)].slice(0, 30).join(",");
  const q = useQuery({
    queryKey: ["futures", "live", key],
    queryFn: async ({ signal }) => {
      const env = await proxyGet<unknown>("/api/x/futures-live", { symbols: key }, { signal, timeoutMs: 20000 });
      return { rows: parseLiveFutures(env.data), meta: env.meta };
    },
    enabled: enabled && key.length > 0,
    refetchInterval: () => (isLiveSession() ? 5000 : 60000),
    staleTime: 3000,
    retry: 0,
  });
  return useMemo((): LiveFutures => {
    const rows = new Map((q.data?.rows ?? []).map((r) => [r.symbol, r]));
    const meta = q.data?.meta ?? null;
    return { rows, meta, active: rows.size > 0 && !!meta && !meta.stale };
  }, [q.data]);
}

export interface BackfillState {
  running: boolean;
  done: number;
  total: number;
  failed: number;
  /** Set when the run stopped because the proxy went offline. */
  stoppedReason: string | null;
}

export interface SymbolFutures {
  days: FuturesDay[];
  views: FuturesView[];
  latest: FuturesView | null;
  mode: FuturesMode;
  isLoading: boolean;
  /** BSE contracts are not in the NSE bhavcopy. */
  unsupported: boolean;
  /** Dates that would fill the history (not yet saved). Empty in sample mode. */
  missingDates: string[];
  backfill: BackfillState;
  runBackfill: () => void;
  cancelBackfill: () => void;
}

const IDLE: BackfillState = { running: false, done: 0, total: 0, failed: 0, stoppedReason: null };

/**
 * One symbol's futures history. `pageMode` comes from the overview: in sample mode the history is
 * generated (and labelled); otherwise it is the days saved in this browser, refreshed with the
 * latest file and extendable with an explicit backfill from the NSE archive.
 */
export function useSymbolFutures(symbol: string, pageMode: FuturesMode | null, liveRow?: LiveFuturesRow): SymbolFutures {
  const sample = pageMode === "sample";
  const unsupported = isBseSymbol(symbol);
  const [version, setVersion] = useState(0);
  const [backfill, setBackfill] = useState<BackfillState>(IDLE);
  const ctrlRef = useRef<AbortController | null>(null);
  const failedRef = useRef<Set<string>>(new Set());

  const latestQ = useQuery({
    queryKey: ["futures", "latest", symbol],
    queryFn: ({ signal }) => fetchSymbolSnapshot(symbol, signal),
    enabled: pageMode !== null && !sample && !unsupported,
    staleTime: 30 * 60_000,
    refetchOnWindowFocus: false,
    retry: 0,
  });

  // Reset per-symbol state when the symbol changes.
  useEffect(() => {
    ctrlRef.current?.abort();
    failedRef.current = new Set();
    setBackfill(IDLE);
  }, [symbol]);
  useEffect(() => () => ctrlRef.current?.abort(), []);

  const days = useMemo(() => {
    if (pageMode === null || unsupported) return [];
    if (sample) return sampleFuturesHistory(symbol, latestBhavDate(), SAMPLE_SESSIONS);
    return loadDays(symbol);
    // latestQ.dataUpdatedAt and version re-read the store after a fetch or a backfill step.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, pageMode, sample, unsupported, version, latestQ.dataUpdatedAt]);

  // Today's live quotes ride on top of the saved end-of-day days (never written to the store).
  const daysWithLive = useMemo(() => (sample ? days : withLiveDay(days, liveRow, istDateString())), [days, liveRow, sample]);
  const views = useMemo(() => buildViews(daysWithLive), [daysWithLive]);
  const latest = views.length ? views[views.length - 1] : null;

  const missingDates = useMemo(() => {
    if (sample || !latest?.series[0]) return [];
    const have = storedDates(symbol);
    return historyDatesFor(symbol, latest.date, latest.series[0].expiry).filter(
      // Today's live day is not a file yet: only dates whose bhavcopy should exist.
      (d) => d <= latestBhavDate() && !have.has(d) && !failedRef.current.has(d),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, sample, latest?.date, latest?.series[0]?.expiry, version]);

  const runBackfill = useCallback(() => {
    if (sample || missingDates.length === 0) return;
    ctrlRef.current?.abort();
    const ctrl = new AbortController();
    ctrlRef.current = ctrl;
    const queue = [...missingDates];
    setBackfill({ running: true, done: 0, total: queue.length, failed: 0, stoppedReason: null });
    void (async () => {
      let done = 0;
      let failed = 0;
      for (const date of queue) {
        if (ctrl.signal.aborted) return;
        const res = await fetchFuturesDay(symbol, date, ctrl.signal);
        if (ctrl.signal.aborted) return;
        if (res.day) saveDays([res.day]);
        else if (isOfflineReason(res.meta.reason)) {
          setBackfill({
            running: false,
            done,
            total: queue.length,
            failed,
            stoppedReason: res.meta.reason ?? "offline",
          });
          setVersion((v) => v + 1);
          return;
        } else {
          failed += 1;
          failedRef.current.add(date);
        }
        done += 1;
        setBackfill({ running: true, done, total: queue.length, failed, stoppedReason: null });
        if (done % 3 === 0) setVersion((v) => v + 1);
      }
      setBackfill({ running: false, done, total: queue.length, failed, stoppedReason: null });
      setVersion((v) => v + 1);
    })();
  }, [sample, missingDates, symbol]);

  const cancelBackfill = useCallback(() => {
    ctrlRef.current?.abort();
    setBackfill((b) => ({ ...b, running: false }));
    setVersion((v) => v + 1);
  }, []);

  const mode: FuturesMode = sample
    ? "sample"
    : latestQ.data?.source === "live"
      ? "live"
      : pageMode === "live" && latestQ.isLoading
        ? "live"
        : "cache";

  return {
    days: daysWithLive,
    views,
    latest,
    mode,
    isLoading: pageMode === null || (!sample && !unsupported && latestQ.isLoading && days.length === 0),
    unsupported,
    missingDates,
    backfill,
    runBackfill,
    cancelBackfill,
  };
}
