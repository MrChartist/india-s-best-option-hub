/**
 * WebSocket client: singleton for the proxy's live-feed relay.
 *
 *   Dhan feed (binary) → proxy-server.mjs (parses, JSON) → this client → React hooks
 *
 * Ticks are keyed by "segment:securityId" (for example "IDX_I:13"), because security ids are only
 * unique within an exchange segment. Two statuses are tracked separately: whether the browser can
 * reach the proxy, and whether the proxy has a live Dhan feed.
 *
 * Importing this module opens nothing. DashboardLayout calls startMarketWS() once the proxy
 * reachability gate (src/lib/api/proxyClient.ts) reports the proxy online. Reconnects back off
 * (1 s growing to 30 s), pause while the tab is hidden or the device is offline, and stop after
 * MAX_RECONNECT_FAILURES consecutive failures until the gate sees the proxy come back.
 */
import { getDhanCredentials, getBridgeCredentials, getZerodhaFeedCredentials, onBrokerCredentialsChange } from "./brokerConfig";
import { markProxyOnline, proxyWsUrl, subscribeProxyStatus, type ProxyGateSnapshot } from "./api/proxyClient";
import { SECURITY_ID_TO_SYMBOL, SYMBOL_TO_SECURITY_ID, tickKey, toWireInstrument, type InstrumentRef } from "./instrumentKeys";

/** Consecutive failed connects before the client gives up until the proxy gate flips back online. */
export const MAX_RECONNECT_FAILURES = 5;

/** Why the client is not currently trying to reconnect (null while connected or retrying). */
export type ReconnectHold = "hidden" | "offline" | "gave-up" | null;

/** Pure reconnect decision: hold reasons win over retrying; returns the hold or null to retry. */
export function reconnectHold(state: { failures: number; hidden: boolean; online: boolean }): ReconnectHold {
  if (state.failures >= MAX_RECONNECT_FAILURES) return "gave-up";
  if (!state.online) return "offline";
  if (state.hidden) return "hidden";
  return null;
}

/** Reconnect delay after `failures` consecutive failures: 1.5 s, 2.25 s … capped at 30 s. */
export function reconnectDelayMs(failures: number): number {
  const n = Math.max(1, Math.floor(failures));
  return Math.min(Math.round(1000 * 1.5 ** n), 30_000);
}

// ── Subscribe pacing ──
// The proxy allows each socket 120 subscribe/unsubscribe messages per 10 s and answers one past that
// with { type: "error", code: "RATE_LIMITED", op, retryAfterMs }. Quiet sockets send each diff at
// once; once a socket has sent COALESCE_AFTER control messages in the last 10 s (rapid expiry or
// symbol switching), diffs are coalesced for COALESCE_MS, so a key that leaves and comes back in
// that time sends nothing at all. A RATE_LIMITED answer schedules a full resend after a back-off.

/** Coalescing window for subscribe/unsubscribe diffs while the socket is busy. */
export const SUBSCRIBE_COALESCE_MS = 150;
/** Control messages in the trailing 10 s after which diffs are coalesced instead of sent at once. */
export const SUBSCRIBE_COALESCE_AFTER = 20;
const CONTROL_WINDOW_MS = 10_000;

/** Back-off before resending after the `attempt`-th RATE_LIMITED in a row: 0.5 s doubling, at least the proxy's retryAfterMs, at most 10 s. */
export function rateLimitBackoffMs(attempt: number, retryAfterMs?: number | null): number {
  const n = Math.max(1, Math.floor(attempt));
  const backoff = 500 * 2 ** (n - 1);
  const hint = typeof retryAfterMs === "number" && Number.isFinite(retryAfterMs) && retryAfterMs > 0 ? retryAfterMs : 0;
  return Math.min(CONTROL_WINDOW_MS, Math.max(backoff, hint));
}

/**
 * Fold one diff into the pending subscribe / unsubscribe maps: a key that leaves and comes back (or
 * comes and leaves) before the flush cancels out. Mutates and returns nothing.
 */
export function coalesceDiff(
  pending: { subscribe: Map<string, InstrumentRef>; unsubscribe: Map<string, InstrumentRef> },
  type: "subscribe" | "unsubscribe",
  refs: readonly InstrumentRef[],
): void {
  const [same, opposite] = type === "subscribe" ? [pending.subscribe, pending.unsubscribe] : [pending.unsubscribe, pending.subscribe];
  for (const ref of refs) {
    const key = tickKey(ref.exchangeSegment, ref.securityId);
    if (opposite.delete(key)) continue;
    same.set(key, ref);
  }
}

interface RateLimitedMessage {
  type: "error";
  code: "RATE_LIMITED";
  op?: "subscribe" | "unsubscribe" | null;
  retryAfterMs?: number;
}

function isRateLimited(m: unknown): m is RateLimitedMessage {
  return !!m && typeof m === "object" && (m as { type?: unknown }).type === "error" && (m as { code?: unknown }).code === "RATE_LIMITED";
}

function docHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

function deviceOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

// ── Types ──

export interface DepthLevel {
  bidQty: number;
  askQty: number;
  bidOrders: number;
  askOrders: number;
  bid: number;
  ask: number;
}

export interface TickData {
  type: "ticker" | "quote" | "prevClose" | "oi" | "full" | "status";
  /** "segment:securityId" */
  key: string;
  securityId: number;
  symbol: string;
  exchangeSegment: string;
  ltp?: number;
  ltq?: number;
  /** Last trade time, epoch seconds as sent by the exchange. */
  ltt?: number;
  avgPrice?: number;
  change?: number;
  changePercent?: number;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
  prevClose?: number;
  prevOI?: number;
  volume?: number;
  oi?: number;
  oiDayHigh?: number;
  oiDayLow?: number;
  totalBuyQty?: number;
  totalSellQty?: number;
  depth?: DepthLevel[];
  timestamp?: number;
  /** Set by the proxy on index ticks that do not come from Dhan: "zerodha" or "bridge". */
  source?: string;
}

export interface FeedStatus {
  /** Browser ↔ proxy socket is open. */
  proxyConnected: boolean;
  /** Proxy ↔ Dhan feed is live. */
  dhanConnected: boolean;
  /** Last Dhan disconnect code (805–810) or null. */
  disconnectCode: number | null;
  message: string | null;
  /** Proxy ↔ Zerodha index feed is live (used only when no Dhan keys are saved). */
  zerodhaConnected: boolean;
  /** Why the Zerodha index feed is not live, or null. */
  zerodhaMessage: string | null;
  /** Proxy ↔ API Bridge index feed is live (used only when no Dhan keys are saved). */
  bridgeConnected: boolean;
  /** Why the API Bridge index feed is not live, or null. */
  bridgeMessage: string | null;
}

export type TickListener = (data: TickData) => void;
export type StatusListener = (dhanConnected: boolean) => void;
export type FeedStatusListener = (status: FeedStatus) => void;

/** A changing set of watched instruments with one listener (see MarketWebSocket.openInstrumentSet). */
export interface InstrumentSet {
  /** Replace the watched set: only the instruments that joined or left are (un)subscribed. */
  update(refs: readonly InstrumentRef[]): void;
  /** Release every instrument. Safe to call twice. */
  close(): void;
  /** Number of instruments held. */
  readonly size: number;
  /** Tick keys held ("segment:securityId"). */
  keys(): string[];
}

// ── Instrument ids (Dhan IDX_I segment) and tick keys live in instrumentKeys.ts ──

export { SYMBOL_TO_SECURITY_ID, SECURITY_ID_TO_SYMBOL, tickKey };

/** Tick key for an index symbol (all indices are in IDX_I), or undefined. */
export function indexTickKey(symbol: string): string | undefined {
  const id = SYMBOL_TO_SECURITY_ID[symbol.toUpperCase()];
  return id ? tickKey("IDX_I", id) : undefined;
}

export const DHAN_DISCONNECT_MESSAGES: Record<number, string> = {
  805: "Too many Dhan feed connections for this account. Close other apps using the same token.",
  806: "Dhan Data APIs are not enabled on this account.",
  807: "Your Dhan access token has expired. Paste a fresh token in Broker settings.",
  808: "Dhan rejected the client ID or access token.",
  809: "Dhan says the access token is invalid.",
  810: "Dhan says the client ID is invalid.",
};

/** Merge an incoming tick into the previous one and recompute change from prevClose. */
export function mergeTick(prev: TickData | undefined, next: Partial<TickData> & { key: string }): TickData {
  const merged = { ...(prev ?? {}), ...next } as TickData;
  if (merged.prevClose && merged.ltp) {
    merged.change = merged.ltp - merged.prevClose;
    merged.changePercent = (merged.change / merged.prevClose) * 100;
  }
  return merged;
}

interface StatusMessage {
  type: "status";
  connected?: boolean;
  dhanConnected?: boolean;
  disconnectCode?: number | null;
  message?: string | null;
  zerodhaConnected?: boolean;
  zerodhaMessage?: string | null;
  bridgeConnected?: boolean;
  bridgeMessage?: string | null;
}

function isStatus(m: unknown): m is StatusMessage {
  return !!m && typeof m === "object" && (m as { type?: unknown }).type === "status";
}

// ── Client ──

class MarketWebSocket {
  private ws: WebSocket | null = null;
  private readonly url: string;
  private tickListeners = new Map<string, Set<TickListener>>();
  private globalListeners = new Set<TickListener>();
  private statusListeners = new Set<StatusListener>();
  private feedListeners = new Set<FeedStatusListener>();
  private latestData = new Map<string, TickData>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;
  private hold: ReconnectHold = null;
  private intentionalClose = false;
  private lastCredentialFingerprint: string | null = null;
  private status: FeedStatus = { proxyConnected: false, dhanConnected: false, disconnectCode: null, message: null, zerodhaConnected: false, zerodhaMessage: null, bridgeConnected: false, bridgeMessage: null };
  /** Which broker's keys the proxy last received for the feed, so a switch or removal can be undone. */
  private sentBroker: "dhan" | "apibridge" | "zerodha" | null = null;
  /** Instruments wanted through subscribeInstrument(), replayed on every (re)connect. key → ref */
  private desired = new Map<string, InstrumentRef>();
  /** Local refcount per key, so two components can watch the same strike. */
  private refs = new Map<string, number>();
  /** When each recent subscribe/unsubscribe message went out (trailing 10 s). */
  private controlSent: number[] = [];
  /** Diffs waiting for the coalescing flush. */
  private pendingDiff = { subscribe: new Map<string, InstrumentRef>(), unsubscribe: new Map<string, InstrumentRef>() };
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  /** Unsubscribes sent recently (key → ref, time), resent after a RATE_LIMITED in case one was dropped. */
  private recentUnsubs = new Map<string, { ref: InstrumentRef; at: number }>();
  private resyncTimer: ReturnType<typeof setTimeout> | null = null;
  private resyncCredentials = false;
  private rateLimitAttempts = 0;
  private lastRateLimitedAt = 0;

  constructor(url?: string) {
    this.url = url || proxyWsUrl();
  }

  get isConnected(): boolean {
    return this.status.proxyConnected;
  }

  get isDhanConnected(): boolean {
    return this.status.dhanConnected;
  }

  getStatus(): FeedStatus {
    return { ...this.status };
  }

  getLatest(key: string): TickData | undefined {
    return this.latestData.get(key);
  }

  getLatestBySymbol(symbol: string): TickData | undefined {
    const key = indexTickKey(symbol);
    return key ? this.latestData.get(key) : undefined;
  }

  getAllLatest(): Map<string, TickData> {
    return this.latestData;
  }

  connect(): void {
    if (typeof WebSocket === "undefined") return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    this.intentionalClose = false;
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    // Every handler ignores events from a socket that has since been replaced (disconnect() then
    // connect()), so a late close from the old socket cannot mark the new one as down.
    const current = () => this.ws === ws;

    ws.onopen = () => {
      if (!current()) return;
      this.failures = 0;
      this.hold = null;
      markProxyOnline();
      this.lastCredentialFingerprint = null;
      this.sentBroker = null; // the proxy forgets a closed socket's keys
      this.resetPacing(); // a fresh socket: fresh budgets, and the replay covers every pending diff
      this.setStatus({ proxyConnected: true });
      this.sendCredentials();
      this.replaySubscriptions();
    };

    ws.onmessage = (event: MessageEvent) => {
      if (!current()) return;
      let msg: unknown;
      try {
        msg = JSON.parse(typeof event.data === "string" ? event.data : "");
      } catch {
        return;
      }
      if (isRateLimited(msg)) {
        this.onRateLimited(msg);
        return;
      }
      if (isStatus(msg)) {
        const dhan = msg.dhanConnected ?? msg.connected ?? false;
        this.setStatus({
          dhanConnected: !!dhan,
          disconnectCode: msg.disconnectCode ?? (dhan ? null : this.status.disconnectCode),
          message: msg.message ?? (msg.disconnectCode ? DHAN_DISCONNECT_MESSAGES[msg.disconnectCode] ?? null : dhan ? null : this.status.message),
          zerodhaConnected: !!msg.zerodhaConnected,
          zerodhaMessage: msg.zerodhaMessage ?? null,
          bridgeConnected: !!msg.bridgeConnected,
          bridgeMessage: msg.bridgeMessage ?? null,
        });
        return;
      }
      const t = msg as Partial<TickData>;
      if (!t || typeof t !== "object" || t.securityId === undefined || !t.exchangeSegment) return;
      const key = t.key || tickKey(t.exchangeSegment, t.securityId);
      const merged = mergeTick(this.latestData.get(key), { ...t, source: t.source, key, timestamp: Date.now() });
      const indexSymbol = merged.exchangeSegment === "IDX_I" ? SECURITY_ID_TO_SYMBOL[merged.securityId] : undefined;
      if (indexSymbol) merged.symbol = indexSymbol;
      this.latestData.set(key, merged);
      this.tickListeners.get(key)?.forEach((cb) => cb(merged));
      this.globalListeners.forEach((cb) => cb(merged));
    };

    ws.onclose = () => {
      if (!current()) return;
      this.ws = null;
      this.setStatus({ proxyConnected: false, dhanConnected: false, zerodhaConnected: false, bridgeConnected: false });
      if (!this.intentionalClose) this.scheduleReconnect();
    };

    ws.onerror = () => {
      /* close fires next */
    };
  }

  /**
   * Send feed credentials to the proxy when they exist and differ from what was last sent: Dhan keys
   * when saved (every instrument), otherwise the API Bridge or Zerodha keys (index spots only). Keys that
   * were removed or replaced by another source's are withdrawn with "unconfigure".
   */
  sendCredentials(force = false): void {
    const dhan = getDhanCredentials();
    const bridge = dhan ? null : getBridgeCredentials();
    const kite = dhan || bridge ? null : getZerodhaFeedCredentials();
    const broker = dhan ? "dhan" : bridge ? "apibridge" : kite ? "zerodha" : null;
    if (this.sentBroker && this.sentBroker !== broker) {
      if (this.send(this.sentBroker === "dhan" ? { type: "unconfigure" } : { type: "unconfigure", broker: this.sentBroker })) this.sentBroker = null;
      this.lastCredentialFingerprint = null;
    }
    if (!broker) {
      this.lastCredentialFingerprint = null;
      return;
    }
    const [id, token, msg] = dhan
      ? [dhan.clientId, dhan.accessToken, { type: "configure", clientId: dhan.clientId, accessToken: dhan.accessToken }]
      : bridge
        ? [bridge.baseUrl, bridge.apiKey, { type: "configure", broker: "apibridge", ...bridge }]
      : kite
        ? [kite.apiKey, kite.accessToken, { type: "configure", broker: "zerodha", apiKey: kite.apiKey, accessToken: kite.accessToken }]
        : ["", "", null];
    if (!msg) return;
    const fp = `${broker}:${id}:${token.length}:${token.slice(-8)}`;
    if (!force && fp === this.lastCredentialFingerprint) return;
    if (this.send(msg)) {
      this.lastCredentialFingerprint = fp;
      this.sentBroker = broker;
    }
  }

  /** Ask the proxy to subscribe extra instruments (max 100 per call). */
  subscribeInstruments(instruments: Array<{ exchangeSegment: string; securityId: number | string }>): boolean {
    const list = instruments.slice(0, 100).map((i) => ({ ExchangeSegment: i.exchangeSegment, SecurityId: String(i.securityId) }));
    if (list.length === 0 || !this.send({ type: "subscribe", instruments: list })) return false;
    this.controlSent.push(Date.now());
    return true;
  }

  /** Re-request every instrument held through subscribeInstrument(). Called on each (re)connect. */
  private replaySubscriptions(): void {
    this.sendControl("subscribe", [...this.desired.values()]);
  }

  /**
   * Take one reference on each ref (deduplicated by key) and tell the proxy about the ones that
   * nobody held before, in messages of at most 100 (the proxy's limit). Returns the keys taken.
   */
  private acquire(refs: readonly InstrumentRef[]): string[] {
    const taken: string[] = [];
    const fresh: InstrumentRef[] = [];
    for (const ref of refs) {
      const key = tickKey(ref.exchangeSegment, ref.securityId);
      if (taken.includes(key)) continue;
      taken.push(key);
      const count = (this.refs.get(key) ?? 0) + 1;
      this.refs.set(key, count);
      if (count === 1) {
        this.desired.set(key, ref);
        fresh.push(ref);
      }
    }
    this.sendChunked("subscribe", fresh);
    return taken;
  }

  /** Drop one reference per key; unsubscribe, in chunks, the keys nobody holds any more. */
  private release(keys: readonly string[]): void {
    const gone: InstrumentRef[] = [];
    for (const key of keys) {
      const remaining = (this.refs.get(key) ?? 1) - 1;
      if (remaining > 0) {
        this.refs.set(key, remaining);
        continue;
      }
      this.refs.delete(key);
      const ref = this.desired.get(key);
      this.desired.delete(key);
      if (ref) gone.push(ref);
    }
    this.sendChunked("unsubscribe", gone);
  }

  /**
   * A subscribe/unsubscribe diff: sent at once while the socket is quiet, otherwise coalesced for
   * SUBSCRIBE_COALESCE_MS (and held entirely while a RATE_LIMITED back-off runs).
   */
  private sendChunked(type: "subscribe" | "unsubscribe", refs: readonly InstrumentRef[]): void {
    if (refs.length === 0) return;
    const chunks = Math.ceil(refs.length / 100);
    const busy = this.flushTimer !== null || this.resyncTimer !== null || this.recentControlCount() + chunks > SUBSCRIBE_COALESCE_AFTER;
    if (!busy) {
      this.sendControl(type, refs);
      return;
    }
    coalesceDiff(this.pendingDiff, type, refs);
    if (this.flushTimer === null && this.resyncTimer === null) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        this.flushDiff();
      }, SUBSCRIBE_COALESCE_MS);
    }
  }

  /** One message per 100 instruments (the proxy's per-message limit). */
  private sendControl(type: "subscribe" | "unsubscribe", refs: readonly InstrumentRef[]): void {
    const now = Date.now();
    for (let i = 0; i < refs.length; i += 100) {
      const chunk = refs.slice(i, i + 100);
      if (!this.send({ type, instruments: chunk.map(toWireInstrument) })) return;
      this.controlSent.push(now);
      if (type === "unsubscribe") {
        for (const ref of chunk) this.recentUnsubs.set(tickKey(ref.exchangeSegment, ref.securityId), { ref, at: now });
      }
    }
  }

  private recentControlCount(): number {
    const since = Date.now() - CONTROL_WINDOW_MS;
    while (this.controlSent.length && this.controlSent[0] <= since) this.controlSent.shift();
    for (const [key, u] of this.recentUnsubs) if (u.at <= since - CONTROL_WINDOW_MS) this.recentUnsubs.delete(key);
    return this.controlSent.length;
  }

  /** Send the coalesced diff: unsubscribes first, so the proxy's per-socket instrument cap has room. */
  private flushDiff(): void {
    const { subscribe, unsubscribe } = this.pendingDiff;
    this.pendingDiff = { subscribe: new Map(), unsubscribe: new Map() };
    this.sendControl("unsubscribe", [...unsubscribe.values()]);
    this.sendControl("subscribe", [...subscribe.values()]);
  }

  /** The proxy refused a message past this socket's budget: resend everything after a back-off. */
  private onRateLimited(msg: RateLimitedMessage): void {
    if (msg.op !== "subscribe" && msg.op !== "unsubscribe") this.resyncCredentials = true;
    if (this.resyncTimer !== null) return;
    const now = Date.now();
    if (now - this.lastRateLimitedAt > CONTROL_WINDOW_MS) this.rateLimitAttempts = 0;
    this.rateLimitAttempts += 1;
    this.lastRateLimitedAt = now;
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.resyncTimer = setTimeout(() => {
      this.resyncTimer = null;
      this.resync();
    }, rateLimitBackoffMs(this.rateLimitAttempts, msg.retryAfterMs));
  }

  /**
   * After a RATE_LIMITED: any of the recent messages may have been dropped, so withdraw every recent
   * unsubscribe that is still unwanted and resubscribe the whole wanted set (both idempotent on the proxy).
   */
  private resync(): void {
    const unwanted = new Map<string, InstrumentRef>();
    for (const [key, u] of this.recentUnsubs) if (!this.desired.has(key)) unwanted.set(key, u.ref);
    for (const [key, ref] of this.pendingDiff.unsubscribe) if (!this.desired.has(key)) unwanted.set(key, ref);
    this.pendingDiff = { subscribe: new Map(), unsubscribe: new Map() };
    this.recentUnsubs.clear();
    if (this.resyncCredentials) {
      this.resyncCredentials = false;
      this.sendCredentials(true);
    }
    this.sendControl("unsubscribe", [...unwanted.values()]);
    this.sendControl("subscribe", [...this.desired.values()]);
  }

  /** Forget pacing state (a new socket, or a disconnect). */
  private resetPacing(): void {
    if (this.flushTimer !== null) clearTimeout(this.flushTimer);
    if (this.resyncTimer !== null) clearTimeout(this.resyncTimer);
    this.flushTimer = null;
    this.resyncTimer = null;
    this.pendingDiff = { subscribe: new Map(), unsubscribe: new Map() };
    this.recentUnsubs.clear();
    this.controlSent = [];
    this.resyncCredentials = false;
  }

  /**
   * Watch any instrument (an option strike, a future, an index) and stream its ticks. Refcounted:
   * the proxy is told to unsubscribe only when the last local listener goes away, and the set is
   * replayed after a reconnect (the proxy forgets a closed socket's subscriptions).
   */
  subscribeInstrument(ref: InstrumentRef, callback: TickListener): () => void {
    const set = this.openInstrumentSet(callback);
    set.update([ref]);
    return () => set.close();
  }

  /**
   * A changing set of instruments that share one listener (an option chain's visible strikes).
   * `update(refs)` subscribes only the instruments that joined and unsubscribes only those that
   * left, batched 100 per message; `close()` releases them all. Like subscribeInstrument it is
   * refcounted against other watchers and replayed on every reconnect. Opening a set connects
   * nothing: with no socket the wanted instruments are simply sent when one opens.
   */
  openInstrumentSet(callback: TickListener): InstrumentSet {
    const held = new Map<string, () => void>(); // key → listener removal
    let closed = false;
    const update = (refs: readonly InstrumentRef[]) => {
      if (closed) return;
      const want = new Map<string, InstrumentRef>();
      for (const ref of refs) want.set(tickKey(ref.exchangeSegment, ref.securityId), ref);
      const leaving = [...held.keys()].filter((k) => !want.has(k));
      for (const k of leaving) {
        held.get(k)?.();
        held.delete(k);
      }
      this.release(leaving);
      const joining = [...want.entries()].filter(([k]) => !held.has(k));
      const taken = this.acquire(joining.map(([, ref]) => ref));
      for (const k of taken) held.set(k, this.subscribe(k, callback));
    };
    return {
      update,
      close: () => {
        if (closed) return; // a double close must not corrupt the refcount
        update([]);
        closed = true;
      },
      get size() {
        return held.size;
      },
      keys: () => [...held.keys()],
    };
  }

  /** Instruments currently wanted from the proxy (all watchers), for diagnostics and tests. */
  get wantedCount(): number {
    return this.desired.size;
  }

  subscribe(key: string, callback: TickListener): () => void {
    let set = this.tickListeners.get(key);
    if (!set) {
      set = new Set();
      this.tickListeners.set(key, set);
    }
    set.add(callback);
    // Replay the cached tick asynchronously, but only while this listener is still registered:
    // a component that switched keys must not receive the previous key's tick.
    const timer = this.latestData.has(key)
      ? setTimeout(() => {
          const cached = this.latestData.get(key);
          if (cached && this.tickListeners.get(key)?.has(callback)) callback(cached);
        }, 0)
      : null;
    return () => {
      if (timer !== null) clearTimeout(timer);
      const listeners = this.tickListeners.get(key);
      if (!listeners) return;
      listeners.delete(callback);
      if (listeners.size === 0) this.tickListeners.delete(key);
    };
  }

  subscribeAll(callback: TickListener): () => void {
    this.globalListeners.add(callback);
    return () => {
      this.globalListeners.delete(callback);
    };
  }

  /** Dhan feed status (true = live ticks flowing). */
  onStatus(callback: StatusListener): () => void {
    this.statusListeners.add(callback);
    const timer = setTimeout(() => {
      if (this.statusListeners.has(callback)) callback(this.status.dhanConnected);
    }, 0);
    return () => {
      clearTimeout(timer);
      this.statusListeners.delete(callback);
    };
  }

  /** Full feed status (proxy and Dhan separately). */
  onFeedStatus(callback: FeedStatusListener): () => void {
    this.feedListeners.add(callback);
    const timer = setTimeout(() => {
      if (this.feedListeners.has(callback)) callback(this.getStatus());
    }, 0);
    return () => {
      clearTimeout(timer);
      this.feedListeners.delete(callback);
    };
  }

  private send(data: unknown): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(data));
      return true;
    }
    return false;
  }

  disconnect(): void {
    this.intentionalClose = true;
    this.resetPacing();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      const old = this.ws;
      // Detach first: the old socket's close event can arrive after a reconnect has opened a new one.
      old.onopen = null;
      old.onmessage = null;
      old.onclose = null;
      old.onerror = null;
      this.ws = null;
      old.close();
    }
    this.setStatus({ proxyConnected: false, dhanConnected: false, zerodhaConnected: false, bridgeConnected: false });
  }

  /** Why reconnects are paused right now (null while connected or retrying). */
  get reconnectHold(): ReconnectHold {
    return this.hold;
  }

  /** Consecutive failed connects since the last successful open. */
  get failureCount(): number {
    return this.failures;
  }

  /**
   * Try again now if a reconnect is held or the client gave up (tab visible again, device back
   * online, proxy gate back online). `resetFailures` clears the give-up counter.
   */
  resume(resetFailures = false): void {
    if (this.intentionalClose) return;
    if (resetFailures) this.failures = 0;
    if (this.ws) return;
    if (reconnectHold({ failures: this.failures, hidden: docHidden(), online: deviceOnline() }) !== null) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.hold = null;
    this.connect();
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.failures += 1;
    this.hold = reconnectHold({ failures: this.failures, hidden: docHidden(), online: deviceOnline() });
    if (this.hold !== null) return; // resume() picks it up later
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, reconnectDelayMs(this.failures));
  }

  private setStatus(patch: Partial<FeedStatus>): void {
    const prev = this.status;
    this.status = { ...prev, ...patch };
    if (prev.dhanConnected !== this.status.dhanConnected) this.statusListeners.forEach((cb) => cb(this.status.dhanConnected));
    this.feedListeners.forEach((cb) => cb(this.getStatus()));
  }
}

export const marketWS = new MarketWebSocket();

let started = false;

/**
 * Open the live feed. Idempotent: the first call wires the visibility, network, proxy-gate and
 * credential listeners and connects; later calls just nudge a held reconnect. Call it only once
 * the proxy gate reports online (DashboardLayout does).
 */
export function startMarketWS(): void {
  if (typeof window === "undefined") return;
  if (started) {
    marketWS.resume(true);
    return;
  }
  started = true;
  // Resend credentials whenever they change (save, unlock, remove).
  onBrokerCredentialsChange(() => marketWS.sendCredentials());
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (!docHidden()) marketWS.resume();
    });
  }
  window.addEventListener("online", () => marketWS.resume());
  // The gate flipping back to online (a good /health or any proxied response) lifts a give-up.
  let lastGate: ProxyGateSnapshot["status"] | null = null;
  subscribeProxyStatus((s) => {
    if (s.status === "online" && lastGate !== "online") marketWS.resume(true);
    lastGate = s.status;
  });
  marketWS.connect();
}
