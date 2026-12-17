/**
 * Exact margin from Dhan for a set of legs (the proxy's read-only margin-calc endpoint).
 *
 * - Waits 1.5 s after the legs last changed before asking, so editing a strike does not fire a
 *   request per keystroke; a newer leg set aborts the older request.
 * - Answers are kept for 30 s per leg set (the proxy caches for 30 s as well).
 * - Without Dhan credentials (401) the hook reports "no-credentials" and stops asking for five
 *   minutes; callers then show only the estimate, labelled "estimate".
 * - Sample-data builds never call the proxy ("unavailable").
 */
import { useEffect, useMemo, useState } from "react";
import { SAMPLE_DATA_MODE } from "@/lib/api/proxyClient";
import { DhanProxyError, fetchDhanMargin } from "@/lib/dhanProxyClient";
import { brokerMarginKey, brokerMarginRequest, type BrokerMarginQuote, type BrokerMarginRequest, type Leg } from "@/lib/options";

export const BROKER_MARGIN_DEBOUNCE_MS = 1_500;
export const BROKER_MARGIN_CLIENT_TTL_MS = 30_000;
export const NO_CREDENTIALS_BACKOFF_MS = 5 * 60_000;

export type BrokerMarginStatus = "idle" | "pending" | "ok" | "no-credentials" | "unavailable" | "error";

export interface BrokerMarginState {
  status: BrokerMarginStatus;
  quote: BrokerMarginQuote | null;
  error: string | null;
}

const cache = new Map<string, { quote: BrokerMarginQuote; at: number }>();
let noCredentialsUntil = 0;

/** Test seam: forget cached answers and the no-credentials back-off. */
export function resetBrokerMarginCache(): void {
  cache.clear();
  noCredentialsUntil = 0;
}

export function cachedBrokerMargin(key: string, now = Date.now()): BrokerMarginQuote | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (now - hit.at > BROKER_MARGIN_CLIENT_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return hit.quote;
}

export function brokerMarginBlocked(now = Date.now()): boolean {
  return SAMPLE_DATA_MODE || now < noCredentialsUntil;
}

/**
 * One request, through the client cache. Throws DhanProxyError; a 401 also starts the
 * no-credentials back-off for every caller (Strategy Builder and Optimizer share it).
 */
export async function requestBrokerMargin(req: BrokerMarginRequest, signal?: AbortSignal): Promise<BrokerMarginQuote> {
  const key = brokerMarginKey(req);
  const hit = cachedBrokerMargin(key);
  if (hit) return hit;
  try {
    const quote = await fetchDhanMargin<BrokerMarginQuote>(req, signal);
    cache.set(key, { quote, at: Date.now() });
    if (cache.size > 200) cache.delete(cache.keys().next().value as string);
    return quote;
  } catch (e) {
    if (e instanceof DhanProxyError && e.status === 401) noCredentialsUntil = Date.now() + NO_CREDENTIALS_BACKOFF_MS;
    throw e;
  }
}

export function isNoCredentials(e: unknown): boolean {
  return e instanceof DhanProxyError && e.status === 401;
}

/** Dhan's exact margin for `legs`, debounced. `enabled: false` keeps it idle. */
export function useBrokerMargin(legs: Leg[], opts: { enabled?: boolean; debounceMs?: number } = {}): BrokerMarginState {
  const enabled = opts.enabled ?? true;
  const debounceMs = opts.debounceMs ?? BROKER_MARGIN_DEBOUNCE_MS;
  const req = useMemo(() => (enabled ? brokerMarginRequest(legs) : null), [legs, enabled]);
  const key = brokerMarginKey(req);
  const [state, setState] = useState<BrokerMarginState & { key: string }>({ status: "idle", quote: null, error: null, key: "" });

  useEffect(() => {
    if (!key || !req) {
      setState({ status: "idle", quote: null, error: null, key });
      return;
    }
    if (brokerMarginBlocked()) {
      setState({ status: SAMPLE_DATA_MODE ? "unavailable" : "no-credentials", quote: null, error: null, key });
      return;
    }
    const hit = cachedBrokerMargin(key);
    if (hit) {
      setState({ status: "ok", quote: hit, error: null, key });
      return;
    }
    // Keep showing the previous figure (marked pending) while the new one is on its way.
    setState((s) => ({ status: "pending", quote: s.quote, error: null, key }));
    const ac = new AbortController();
    const timer = window.setTimeout(() => {
      requestBrokerMargin(req, ac.signal)
        .then((quote) => {
          if (!ac.signal.aborted) setState({ status: "ok", quote, error: null, key });
        })
        .catch((e: unknown) => {
          if (ac.signal.aborted) return;
          if (isNoCredentials(e)) setState({ status: "no-credentials", quote: null, error: null, key });
          else setState({ status: "error", quote: null, error: e instanceof Error ? e.message : "Dhan margin unavailable", key });
        });
    }, debounceMs);
    return () => {
      window.clearTimeout(timer);
      ac.abort();
    };
    // req is derived from key; key is the identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, debounceMs]);

  return { status: state.status, quote: state.quote, error: state.error };
}
