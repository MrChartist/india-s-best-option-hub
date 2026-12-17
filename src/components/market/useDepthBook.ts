/**
 * Market depth for one option: a live five-level book from the Dhan full packet when the feed is
 * live and has a fresh tick for the contract, otherwise the chain's top of book, otherwise nothing.
 */
import { useEffect, useMemo, useState } from "react";
import { isFeedLive, isTickFresh, useFeedStatus } from "@/hooks/useWebSocket";
import { marketWS, type TickData } from "@/lib/websocketClient";
import { feedSecurityId, optionSegment, resolveBook, type DepthBook, type TopOfBookQuote } from "./depthModel";

/** How often a held tick's age is re-checked, so a stalled feed drops back to the chain quote. */
const AGE_CHECK_MS = 5_000;
/** Minimum gap between depth commits to React state (the feed can tick many times a second). */
const FLUSH_MS = 250;

/**
 * Latest full-packet tick for an option contract while the feed is live. Subscribes through the
 * refcounted marketWS.subscribeInstrument (full packets carry depth) and releases on unmount.
 */
export function useLiveOptionTick(symbol: string, securityId: string | number | undefined | null, enabled = true): TickData | null {
  const status = useFeedStatus();
  const feedLive = isFeedLive(status) && status.dhanConnected;
  const id = enabled ? feedSecurityId(securityId) : null;
  const segment = optionSegment(symbol);
  const [tick, setTick] = useState<TickData | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setTick(null);
    if (!id || !feedLive) return;
    let pending: TickData | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsub = marketWS.subscribeInstrument({ exchangeSegment: segment, securityId: id }, (t) => {
      pending = t;
      if (timer === null)
        timer = setTimeout(() => {
          timer = null;
          if (pending) setTick(pending);
        }, FLUSH_MS);
    });
    return () => {
      unsub();
      if (timer !== null) clearTimeout(timer);
    };
  }, [id, segment, feedLive]);

  useEffect(() => {
    if (!tick) return;
    const t = setInterval(() => setNow(Date.now()), AGE_CHECK_MS);
    return () => clearInterval(t);
  }, [tick]);

  return tick && isTickFresh(tick, feedLive, Math.max(now, tick.timestamp ?? 0)) ? tick : null;
}

/** The book to draw for one option leg. `sample` keeps sample chains from ever reading as live. */
export function useDepthBook(symbol: string, quote: (TopOfBookQuote & { securityId?: string }) | null | undefined, sample: boolean): DepthBook {
  const tick = useLiveOptionTick(symbol, quote?.securityId, !sample);
  const bid = quote?.bidPrice;
  const ask = quote?.askPrice;
  const bq = quote?.bidQty;
  const aq = quote?.askQty;
  return useMemo(() => resolveBook(tick, { bidPrice: bid, askPrice: ask, bidQty: bq, askQty: aq }, sample), [tick, bid, ask, bq, aq, sample]);
}
