/**
 * Dhan's exact margin for the Optimizer's top results (see src/lib/optimizer/brokerMargin.ts).
 * Asks once per set of top results, 1.5 s after it settles; the proxy paces the calls through its
 * margin queue and caches each leg set for 30 s. Without Dhan credentials nothing is fetched and
 * the results keep their estimate.
 */
import { useEffect, useMemo, useState } from "react";
import { SAMPLE_DATA_MODE } from "@/lib/api/proxyClient";
import { BROKER_MARGIN_DEBOUNCE_MS, brokerMarginBlocked, isNoCredentials, requestBrokerMargin } from "@/hooks/useBrokerMargin";
import { BROKER_MARGIN_TOP_N, candidateMarginRequest, type RankedCandidate } from "@/lib/optimizer";
import type { BrokerMarginQuote } from "@/lib/options";

export type OptimizerMarginStatus = "idle" | "pending" | "done" | "no-credentials" | "unavailable";

export interface OptimizerMarginState {
  status: OptimizerMarginStatus;
  quotes: Record<string, BrokerMarginQuote>;
  /** Results Dhan priced. */
  priced: number;
  /** Results asked for. */
  asked: number;
}

const IDLE: OptimizerMarginState = { status: "idle", quotes: {}, priced: 0, asked: 0 };

export function useOptimizerBrokerMargin(top: RankedCandidate[] | null | undefined, symbol: string, enabled = true, debounceMs = BROKER_MARGIN_DEBOUNCE_MS): OptimizerMarginState {
  const jobs = useMemo(() => {
    if (!enabled || !top) return [];
    return top
      .slice(0, BROKER_MARGIN_TOP_N)
      .map((c) => ({ id: c.id, req: candidateMarginRequest(c, symbol) }))
      .filter((j): j is { id: string; req: NonNullable<typeof j.req> } => j.req !== null);
  }, [top, symbol, enabled]);
  const key = jobs.map((j) => `${j.id}#${JSON.stringify(j.req)}`).join("|");
  const [state, setState] = useState<OptimizerMarginState & { key: string }>({ ...IDLE, key: "" });

  useEffect(() => {
    if (!key) {
      setState({ ...IDLE, key });
      return;
    }
    if (brokerMarginBlocked()) {
      setState({ ...IDLE, status: SAMPLE_DATA_MODE ? "unavailable" : "no-credentials", key });
      return;
    }
    setState({ status: "pending", quotes: {}, priced: 0, asked: jobs.length, key });
    const ac = new AbortController();
    const timer = window.setTimeout(async () => {
      const quotes: Record<string, BrokerMarginQuote> = {};
      let noCreds = false;
      await Promise.all(
        jobs.map(async (j) => {
          if (noCreds) return;
          try {
            quotes[j.id] = await requestBrokerMargin(j.req, ac.signal);
          } catch (e) {
            if (isNoCredentials(e)) noCreds = true;
          }
        }),
      );
      if (ac.signal.aborted) return;
      if (noCreds) setState({ ...IDLE, status: "no-credentials", key });
      else setState({ status: "done", quotes, priced: Object.keys(quotes).length, asked: jobs.length, key });
    }, debounceMs);
    return () => {
      window.clearTimeout(timer);
      ac.abort();
    };
    // jobs is derived from key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, debounceMs]);

  return { status: state.status, quotes: state.quotes, priced: state.priced, asked: state.asked };
}
