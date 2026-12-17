import { useSyncExternalStore } from "react";
import { getMarketSession, type MarketSession } from "@/lib/options/time";
import { useNow } from "./useNow";

/**
 * Statuses of an order still resting at (or on its way to) the exchange. PART_TRADED is Dhan's
 * status for a partly filled order whose remainder is still working.
 */
export const WORKING_ORDER_STATUSES: ReadonlySet<string> = new Set(["PENDING", "TRANSIT", "PART_TRADED"]);

export const ORDERS_POLL_FAST_MS = 5_000;
export const ORDERS_POLL_SLOW_MS = 60_000;

/** Sessions in which a resting order can fill or change: pre-open order entry and the normal session. */
const ACTIVE_SESSIONS: ReadonlySet<MarketSession> = new Set<MarketSession>(["pre-open", "open"]);

/**
 * How often the Orders page re-reads the order book.
 * - `false` (no polling) while the tab is hidden.
 * - 5 s while any order is working (PENDING, TRANSIT or PART_TRADED) and the market is in session.
 * - 60 s otherwise.
 */
export function ordersPollInterval(o: { statuses: ReadonlyArray<string | undefined>; session: MarketSession; hidden: boolean }): number | false {
  if (o.hidden) return false;
  const working = o.statuses.some((s) => !!s && WORKING_ORDER_STATUSES.has(s));
  return working && ACTIVE_SESSIONS.has(o.session) ? ORDERS_POLL_FAST_MS : ORDERS_POLL_SLOW_MS;
}

function subscribeVisibility(cb: () => void): () => void {
  if (typeof document === "undefined") return () => undefined;
  document.addEventListener("visibilitychange", cb);
  return () => document.removeEventListener("visibilitychange", cb);
}

const isHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

/** True while the page is in a background tab. */
export function useDocumentHidden(): boolean {
  return useSyncExternalStore(subscribeVisibility, isHidden, () => false);
}

/** The order-book poll interval for the given statuses, re-evaluated each minute and on tab visibility changes. */
export function useOrdersPollInterval(statuses: ReadonlyArray<string | undefined>): number | false {
  const hidden = useDocumentHidden();
  const now = useNow(60_000);
  return ordersPollInterval({ statuses, session: getMarketSession(now), hidden });
}
