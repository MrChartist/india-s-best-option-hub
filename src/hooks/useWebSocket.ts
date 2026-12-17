/**
 * React hooks over the MarketWebSocket singleton (live Dhan feed relayed by the proxy, or Zerodha
 * index ticks when no Dhan keys are saved).
 * Ticks are keyed by "segment:securityId"; index hooks resolve symbols to IDX_I keys.
 */
import { useState, useEffect, useMemo } from "react";
import { marketWS, indexTickKey, type FeedStatus, type TickData } from "@/lib/websocketClient";

/** A tick older than this is not shown as live: polled data takes over. */
export const WS_TICK_MAX_AGE_MS = 30_000;
/** How often the index/VIX hooks re-check tick age while they hold ticks. */
const TICK_AGE_CHECK_MS = 5_000;

/** Where a relayed tick came from: the proxy tags Zerodha index ticks, Dhan ticks carry no tag. */
export type WsTickSource = "dhan" | "zerodha";

export function tickSource(tick: TickData): WsTickSource {
  // `source` is not part of TickData: mergeTick keeps whatever extra fields the proxy relayed.
  return (tick as TickData & { source?: unknown }).source === "zerodha" ? "zerodha" : "dhan";
}

/** True while the proxy socket is open and a broker feed (Dhan, or the Zerodha index relay) is live. */
export function isFeedLive(status: Pick<FeedStatus, "proxyConnected" | "dhanConnected" | "zerodhaConnected">): boolean {
  return !!status.proxyConnected && (!!status.dhanConnected || !!status.zerodhaConnected);
}

/** A tick may be shown as live only while the feed is live and the tick is recent. */
export function isTickFresh(tick: Pick<TickData, "timestamp"> | null | undefined, feedLive: boolean, now: number = Date.now()): boolean {
  if (!feedLive || !tick) return false;
  const ts = tick.timestamp;
  return typeof ts === "number" && Number.isFinite(ts) && now - ts <= WS_TICK_MAX_AGE_MS;
}

/** Wall-clock ms, refreshed every `intervalMs` while `active` (so tick age is re-checked without new ticks). */
function useNow(intervalMs: number, active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs, active]);
  return now;
}

/** True when the Dhan feed is live (ticks flowing through the proxy). */
export function useWebSocketStatus(): boolean {
  const [isConnected, setIsConnected] = useState(() => marketWS.isDhanConnected);
  useEffect(() => marketWS.onStatus(setIsConnected), []);
  return isConnected;
}

/** Proxy and Dhan feed status separately, plus the last Dhan disconnect reason. */
export function useFeedStatus(): FeedStatus {
  const [status, setStatus] = useState<FeedStatus>(() => marketWS.getStatus());
  useEffect(() => marketWS.onFeedStatus(setStatus), []);
  return status;
}

/** Latest tick for a "segment:securityId" key. */
export function useTickByKey(key: string | undefined): TickData | null {
  const [tick, setTick] = useState<TickData | null>(() => (key ? marketWS.getLatest(key) ?? null : null));
  useEffect(() => {
    if (!key) {
      setTick(null);
      return;
    }
    setTick(marketWS.getLatest(key) ?? null);
    return marketWS.subscribe(key, setTick);
  }, [key]);
  return tick;
}

/** Latest tick for an index symbol (NIFTY, BANKNIFTY, SENSEX, INDIAVIX …). */
export function useWebSocketTick(symbol: string): TickData | null {
  return useTickByKey(indexTickKey(symbol));
}

export interface WebSocketIndexData {
  symbol: string;
  name: string;
  ltp: number;
  change: number;
  changePercent: number;
  open: number;
  high: number;
  low: number;
  prevClose: number;
  /** Which broker feed the tick came from. */
  source: WsTickSource;
  /** Epoch ms when the tick was received. */
  timestamp: number;
}

const INDEX_NAMES: Record<string, string> = {
  NIFTY: "NIFTY 50",
  BANKNIFTY: "NIFTY BANK",
  FINNIFTY: "NIFTY FINANCIAL SERVICES",
  MIDCPNIFTY: "NIFTY MIDCAP SELECT",
  SENSEX: "SENSEX",
  BANKEX: "BANKEX",
};

/** Minimum interval between index tick commits to React state. */
const INDEX_TICK_FLUSH_MS = 250;

/**
 * Latest index ticks from the live feed. Only ticks received while the feed is live and within
 * WS_TICK_MAX_AGE_MS are returned; the tick map is cleared when the feed goes down, so callers fall
 * back to polled prices instead of showing a frozen value as live. `isConnected` is true while a
 * broker feed (Dhan or the Zerodha index relay) is live.
 */
export function useWebSocketIndices(): { indices: WebSocketIndexData[]; isConnected: boolean } {
  const feedLive = isFeedLive(useFeedStatus());
  const [tickMap, setTickMap] = useState<Map<string, TickData>>(() => new Map());
  const now = useNow(TICK_AGE_CHECK_MS, feedLive && tickMap.size > 0);

  // Feed down: forget every tick, so a later reconnect starts from fresh ticks only.
  useEffect(() => {
    if (!feedLive) setTickMap((prev) => (prev.size === 0 ? prev : new Map()));
  }, [feedLive]);

  useEffect(() => {
    // Ticks for six indices can arrive many times a second. Buffer them and commit at most once per
    // INDEX_TICK_FLUSH_MS so the header and merged index list re-render a few times a second, not per tick.
    const pending = new Map<string, TickData>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      if (pending.size === 0) return;
      const batch = new Map(pending);
      pending.clear();
      setTickMap((prev) => {
        const next = new Map(prev);
        for (const [k, v] of batch) next.set(k, v);
        return next;
      });
    };
    const unsubs: Array<() => void> = [];
    for (const symbol of Object.keys(INDEX_NAMES)) {
      const key = indexTickKey(symbol);
      if (!key) continue;
      unsubs.push(
        marketWS.subscribe(key, (data) => {
          pending.set(key, data);
          if (timer === null) timer = setTimeout(flush, INDEX_TICK_FLUSH_MS);
        }),
      );
    }
    return () => {
      unsubs.forEach((u) => u());
      if (timer !== null) clearTimeout(timer);
      pending.clear();
    };
  }, []);

  const indices = useMemo(() => {
    const result: WebSocketIndexData[] = [];
    if (!feedLive) return result;
    for (const [symbol, name] of Object.entries(INDEX_NAMES)) {
      const key = indexTickKey(symbol);
      const tick = key ? tickMap.get(key) : undefined;
      if (!tick?.ltp || !isTickFresh(tick, feedLive, now)) continue;
      result.push({
        symbol,
        name,
        ltp: tick.ltp,
        change: tick.change || 0,
        changePercent: tick.changePercent || 0,
        open: tick.open || tick.ltp,
        high: tick.high || tick.ltp,
        low: tick.low || tick.ltp,
        prevClose: tick.prevClose || tick.close || tick.ltp,
        source: tickSource(tick),
        timestamp: tick.timestamp as number,
      });
    }
    return result;
  }, [tickMap, feedLive, now]);

  return { indices, isConnected: feedLive };
}

export interface WebSocketVixData {
  value: number;
  change: number;
  changePercent: number;
  high: number;
  low: number;
  /** Which broker feed the tick came from. */
  source: WsTickSource;
  /** Epoch ms when the tick was received. */
  timestamp: number;
}

/** Live India VIX tick, or null when the feed is down or the last tick is older than WS_TICK_MAX_AGE_MS. */
export function useWebSocketVix(): { vix: WebSocketVixData | null; isConnected: boolean } {
  const feedLive = isFeedLive(useFeedStatus());
  const tick = useWebSocketTick("INDIAVIX");
  const now = useNow(TICK_AGE_CHECK_MS, feedLive && !!tick);
  const vix = useMemo(() => {
    if (!tick?.ltp || !isTickFresh(tick, feedLive, now)) return null;
    return {
      value: tick.ltp,
      change: tick.change || 0,
      changePercent: tick.changePercent || 0,
      high: tick.high || tick.ltp,
      low: tick.low || tick.ltp,
      source: tickSource(tick),
      timestamp: tick.timestamp as number,
    };
  }, [tick, feedLive, now]);
  return { vix, isConnected: feedLive };
}
