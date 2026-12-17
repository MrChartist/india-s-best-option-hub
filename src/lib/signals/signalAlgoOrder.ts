/**
 * Algo Order API dispatcher for the NIFTY Signal Module.
 *
 * Supports five execution channels behind an explicit Enable / Disable gate (OFF by default):
 *  - "paper":        Dry-run / Paper Order API simulation (no network call, logs payload & synthetic ID)
 *  - "dhan-live":    Dhan Connection via sanctioned `placeOrder()` (`/api/dhan-proxy`) + `armLive(false)` + `orderGuard`
 *  - "upstox-live":  Upstox Connection via sanctioned `/api/broker-proxy?broker=upstox&endpoint=place-order` + `armLive(false)`
 *  - "zerodha-live": Zerodha Trade API via sanctioned `/api/broker-proxy?broker=zerodha&endpoint=place-order` + `armLive(false)`
 *  - "webhook":      Custom HTTPS / localhost Algo Order Webhook POST (e.g. Python/FastAPI/OpenAlgo bridge)
 *
 * Safety rules:
 *  - Always starts DISABLED (`enabled: false`) on page load so a tab left open cannot wake up hot.
 *  - Never auto-dispatches during Replay scenarios, historical dates, or time-slider scrubbing.
 *  - Never bypasses `isLiveTradingEnabled()`, `armLive()`, `/api/broker-proxy` order gating (`ORDER_PATH_BLOCKED`), or `server/lib/orderGuard.mjs`.
 */
import { alertStore, sendTelegramAlert, validateTelegramConfig, validateWebhookUrl } from "@/lib/alerts";
import { encodeCredsHeader, PROXY_BASE, SAMPLE_DATA_MODE, shouldTryProxy } from "@/lib/api/proxyClient";
import {
  getActiveBroker,
  getSavedBrokers,
  getServerCredsStatus,
  hasConfiguredCredentials,
  type BrokerCredentials,
} from "@/lib/brokerConfig";
import { cancelOrder as cancelDhanBrokerOrder, fetchOrders as fetchDhanBrokerOrders, placeOrder, type DhanOrderResult } from "@/lib/dhanOrderApi";
import { armLive, tokenSessionId } from "@/lib/liveArm";
import { nowIST } from "@/lib/options";
import type {
  ActiveTradeState,
  IntradayTradeEvent,
  SignalConfig,
  SignalTradeMode,
  TradeExitType,
} from "./niftySignalEngine";

export type LiveBrokerChannel = "dhan-live" | "upstox-live" | "zerodha-live";
export type LiveBrokerId = "dhan" | "upstox" | "zerodha";
export type AlgoOrderChannel = "paper" | LiveBrokerChannel | "webhook";
export type AlgoOrderTrigger = "fill" | "signal";
export type AlgoOrderType = "MARKET" | "LIMIT" | "SL";
export type AlgoProductType = "INTRADAY" | "MARGIN";
export type AlgoExitOrderMode = "target-and-sl" | "sl-only" | "target-only" | "on-signal";

export const LIVE_BROKER_CHANNEL_META: Record<
  LiveBrokerChannel,
  { brokerId: LiveBrokerId; label: string; shortLabel: string; routeNote: string }
> = {
  "dhan-live": {
    brokerId: "dhan",
    label: "Dhan Connection",
    shortLabel: "Dhan",
    routeNote: "/api/dhan-proxy?endpoint=place-order",
  },
  "upstox-live": {
    brokerId: "upstox",
    label: "Upstox Connection",
    shortLabel: "Upstox",
    routeNote: "/api/upstox-proxy?endpoint=place-order",
  },
  "zerodha-live": {
    brokerId: "zerodha",
    label: "Zerodha Trade API",
    shortLabel: "Zerodha",
    routeNote: "/api/broker-proxy?broker=zerodha&endpoint=place-order",
  },
};

export function isLiveBrokerChannel(channel: AlgoOrderChannel): channel is LiveBrokerChannel {
  return channel === "dhan-live" || channel === "upstox-live" || channel === "zerodha-live";
}

export interface BrokerConnectionStatus {
  brokerId: LiveBrokerId;
  saved: BrokerCredentials | undefined;
  configured: boolean;
  isActive: boolean;
}

/**
 * Inspect saved Broker Settings for a specific broker connection (`dhan`, `upstox`, or `zerodha`),
 * even when another broker is currently active for market data.
 */
export function getBrokerConnectionStatus(brokerId: LiveBrokerId): BrokerConnectionStatus {
  const savedList = typeof getSavedBrokers === "function" ? getSavedBrokers() : [];
  const active = getActiveBroker();
  const saved = savedList.find((b) => b.brokerId === brokerId) ?? (active?.brokerId === brokerId ? active : undefined);
  const srv = typeof getServerCredsStatus === "function" ? getServerCredsStatus() : null;
  const serverConfigured =
    brokerId === "upstox"
      ? Boolean(srv?.upstox?.configured)
      : brokerId === "dhan"
        ? Boolean(srv?.dhan?.configured)
        : false;
  const localConfigured =
    Boolean(hasConfiguredCredentials(saved)) &&
    (brokerId !== "zerodha" || Boolean(saved?.values.apiKey?.trim() && saved?.values.accessToken?.trim()));
  const configured = localConfigured || serverConfigured;
  return {
    brokerId,
    saved,
    configured,
    isActive: active?.brokerId === brokerId,
  };
}

export interface AlgoOrderConfig {
  /** Master Enable / Disable switch for Signal Module order API calls (always starts false on reload). */
  enabled: boolean;
  channel: AlgoOrderChannel;
  lots: number;
  orderType: AlgoOrderType;
  productType: AlgoProductType;
  executeOn: AlgoOrderTrigger;
  exitOnClose: boolean;
  exitOrderMode?: AlgoExitOrderMode;
  telegramNotify?: boolean;
  allowCalls: boolean;
  allowPuts: boolean;
  webhookUrl: string;
}

export const DEFAULT_ALGO_ORDER_CONFIG: AlgoOrderConfig = {
  enabled: false,
  channel: "paper",
  lots: 1,
  orderType: "MARKET",
  productType: "INTRADAY",
  executeOn: "fill",
  exitOnClose: true,
  exitOrderMode: "target-and-sl",
  telegramNotify: true,
  allowCalls: true,
  allowPuts: true,
  webhookUrl: "",
};

const ALGO_STORAGE_KEY = "mc_nifty_signals_algo_cfg_v1";

/**
 * Load saved preferences (`channel`, `lots`, `orderType`, `webhookUrl`, etc.) while
 * forcing `enabled: false` on every fresh page load for safety.
 */
export function loadAlgoOrderConfig(): AlgoOrderConfig {
  try {
    const raw = localStorage.getItem(ALGO_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ALGO_ORDER_CONFIG };
    const parsed = JSON.parse(raw) as Partial<AlgoOrderConfig>;
    return {
      ...DEFAULT_ALGO_ORDER_CONFIG,
      ...parsed,
      lots: Math.max(1, Math.min(10, Math.round(Number(parsed.lots) || 1))),
      enabled: false,
    };
  } catch {
    return { ...DEFAULT_ALGO_ORDER_CONFIG };
  }
}

export function saveAlgoOrderConfig(cfg: AlgoOrderConfig): void {
  try {
    // Persist preferences without ever persisting `enabled: true`
    localStorage.setItem(
      ALGO_STORAGE_KEY,
      JSON.stringify({ ...cfg, enabled: false }),
    );
  } catch {
    /* ignore storage quota errors */
  }
}

export type AlgoOrderRole = "ENTRY" | "TARGET" | "SL" | "EXIT";

export interface AlgoOrderPayload {
  correlationId: string;
  symbol: "NIFTY";
  expiry: string;
  strike: number;
  optionType: "CE" | "PE";
  transactionType: "BUY" | "SELL";
  lots: number;
  orderType: AlgoOrderType;
  productType: AlgoProductType;
  price: number;
  triggerPrice?: number;
  orderRole?: AlgoOrderRole;
  securityId?: string;
  eventKind: "ENTRY" | "EXIT";
  sourceEventId: string;
  signalTimeIst: string;
  tradeMode: SignalTradeMode;
  triggeredBy?: "CE" | "PE";
  exitType?: TradeExitType;
  initialSl?: number;
  target?: number;
  tsl?: number;
  reason: string;
}

export function roundOptionTick(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  return Number(Math.max(0.05, Math.round(price * 20) / 20).toFixed(2));
}

export interface AlgoOrderLogEntry {
  id: string;
  timestampMs: number;
  timeIst: string;
  channel: AlgoOrderChannel;
  status: "SENT" | "PAPER" | "BLOCKED" | "FAILED";
  payload: AlgoOrderPayload;
  orderId?: string;
  message: string;
}

export function eventKindOf(ev: IntradayTradeEvent): "SIGNAL" | "FILL" | "EXIT" {
  if (ev.eventType) return ev.eventType;
  if (ev.action === "FILL") return "FILL";
  if (ev.action === "SELL") return "EXIT";
  return "SIGNAL";
}

export function shouldDispatchSignalEvent(ev: IntradayTradeEvent, algoCfg: AlgoOrderConfig): boolean {
  if (!algoCfg.enabled) return false;
  const signalLeg = ev.triggeredBy ?? ev.side;
  if (signalLeg === "CE" && !algoCfg.allowCalls) return false;
  if (signalLeg === "PE" && !algoCfg.allowPuts) return false;

  const kind = eventKindOf(ev);
  if (kind === "EXIT") return algoCfg.exitOnClose;
  return algoCfg.executeOn === "fill" ? kind === "FILL" : kind === "SIGNAL";
}

export function buildAlgoOrderPayload(params: {
  event: IntradayTradeEvent;
  expiry: string;
  tradeMode: SignalTradeMode;
  algoConfig: AlgoOrderConfig;
  securityId?: string;
  quoteLtp?: number | null;
}): AlgoOrderPayload {
  const { event, expiry, tradeMode, algoConfig, securityId, quoteLtp } = params;
  const kind = eventKindOf(event);
  const eventKind: "ENTRY" | "EXIT" = kind === "EXIT" ? "EXIT" : "ENTRY";
  const isShort = event.positionDirection === "SHORT" || (eventKind === "ENTRY" && tradeMode === "sell");
  const transactionType: "BUY" | "SELL" =
    eventKind === "EXIT"
      ? isShort
        ? "BUY"
        : "SELL"
      : isShort
        ? "SELL"
        : "BUY";

  let orderType: AlgoOrderType = algoConfig.orderType === "SL" ? "MARKET" : algoConfig.orderType;
  let orderRole: AlgoOrderRole = eventKind === "EXIT" ? "EXIT" : "ENTRY";
  let triggerPrice: number | undefined;
  let rawPrice = quoteLtp && quoteLtp > 0 ? quoteLtp : event.price;

  if (eventKind === "EXIT") {
    if (event.exitType === "TG" && event.target !== undefined && event.target > 0) {
      rawPrice = event.target;
      orderType = "LIMIT";
      orderRole = "TARGET";
    } else if (event.exitType === "SL" && event.initialSl !== undefined && event.initialSl > 0) {
      const trig = roundOptionTick(event.initialSl);
      const buf = Math.max(0.5, roundOptionTick(trig * 0.02));
      triggerPrice = trig;
      rawPrice = transactionType === "SELL" ? Math.max(0.05, trig - buf) : trig + buf;
      orderType = "SL";
      orderRole = "SL";
    } else if (event.exitType === "TSL" && event.tsl !== undefined && event.tsl > 0) {
      const exitRef = event.price > 0 ? event.price : quoteLtp && quoteLtp > 0 ? quoteLtp : event.tsl;
      rawPrice = exitRef;
      orderType = algoConfig.orderType === "SL" ? "MARKET" : algoConfig.orderType;
      orderRole = "EXIT";
    } else {
      rawPrice = event.price > 0 ? event.price : quoteLtp && quoteLtp > 0 ? quoteLtp : 0;
      orderType = "MARKET";
      orderRole = "EXIT";
    }
  }

  const price = roundOptionTick(rawPrice);
  const cleanId = event.id.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 24);

  return {
    correlationId: `sig-${cleanId}`,
    symbol: "NIFTY",
    expiry: expiry || "",
    strike: event.strike,
    optionType: event.side,
    transactionType,
    lots: Math.max(1, Math.min(10, Math.round(algoConfig.lots || 1))),
    orderType,
    productType: algoConfig.productType,
    price,
    ...(triggerPrice !== undefined ? { triggerPrice } : {}),
    orderRole,
    ...(securityId ? { securityId } : {}),
    eventKind,
    sourceEventId: event.id,
    signalTimeIst: event.timeIst,
    tradeMode,
    ...(event.triggeredBy ? { triggeredBy: event.triggeredBy } : {}),
    ...(event.exitType ? { exitType: event.exitType } : {}),
    ...(event.initialSl !== undefined ? { initialSl: roundOptionTick(event.initialSl) } : {}),
    ...(event.target !== undefined ? { target: roundOptionTick(event.target) } : {}),
    ...(event.tsl !== undefined ? { tsl: roundOptionTick(event.tsl) } : {}),
    reason: event.reason,
  };
}

/**
 * Build resting broker exit orders (SL first for downside protection, then Target LIMIT)
 * immediately after an ENTRY fills.
 */
export function buildProtectiveExitPayloads(
  entryPayload: AlgoOrderPayload,
  exitOrderMode: AlgoExitOrderMode = "target-and-sl",
): AlgoOrderPayload[] {
  if (entryPayload.eventKind !== "ENTRY" || exitOrderMode === "on-signal") return [];
  const exitSide: "BUY" | "SELL" = entryPayload.transactionType === "BUY" ? "SELL" : "BUY";
  const out: AlgoOrderPayload[] = [];

  if ((exitOrderMode === "target-and-sl" || exitOrderMode === "sl-only") && entryPayload.initialSl && entryPayload.initialSl > 0) {
    const trig = roundOptionTick(entryPayload.initialSl);
    const slBuf = Math.max(0.5, roundOptionTick(trig * 0.02));
    const slLimit = exitSide === "SELL" ? roundOptionTick(Math.max(0.05, trig - slBuf)) : roundOptionTick(trig + slBuf);
    out.push({
      ...entryPayload,
      correlationId: `${entryPayload.correlationId}-SL`.slice(0, 38),
      transactionType: exitSide,
      orderType: "SL",
      orderRole: "SL",
      eventKind: "EXIT",
      exitType: "SL",
      triggerPrice: trig,
      price: slLimit,
      reason: `Protective SL @ ₹${trig.toFixed(2)} (Limit ₹${slLimit.toFixed(2)})`,
    });
  }

  if ((exitOrderMode === "target-and-sl" || exitOrderMode === "target-only") && entryPayload.target && entryPayload.target > 0) {
    const tg = roundOptionTick(entryPayload.target);
    out.push({
      ...entryPayload,
      correlationId: `${entryPayload.correlationId}-TG`.slice(0, 38),
      transactionType: exitSide,
      orderType: "LIMIT",
      orderRole: "TARGET",
      eventKind: "EXIT",
      exitType: "TG",
      triggerPrice: undefined,
      price: tg,
      reason: `Protective Target LIMIT @ ₹${tg.toFixed(2)}`,
    });
  }

  return out;
}

export async function dispatchAlgoOrder(params: {
  payload: AlgoOrderPayload;
  algoConfig: AlgoOrderConfig;
  bearerToken?: string;
  isLiveMode: boolean;
  isReplaying: boolean;
  isHistoricalDate: boolean;
  isManualTest?: boolean;
}): Promise<AlgoOrderLogEntry> {
  const {
    payload,
    algoConfig,
    bearerToken,
    isLiveMode,
    isReplaying,
    isHistoricalDate,
    isManualTest = false,
  } = params;
  const ts = Date.now();
  const ist = nowIST();
  const timeIst = `${String(ist.hh).padStart(2, "0")}:${String(ist.mm).padStart(2, "0")}`;

  const makeEntry = (
    status: AlgoOrderLogEntry["status"],
    message: string,
    orderId?: string,
  ): AlgoOrderLogEntry => ({
    id: `algo-${ts}-${Math.random().toString(36).slice(2, 7)}`,
    timestampMs: ts,
    timeIst,
    channel: algoConfig.channel,
    status,
    payload,
    ...(orderId ? { orderId } : {}),
    message,
  });

  if (!algoConfig.enabled && !isManualTest) {
    return makeEntry("BLOCKED", "Order API is disabled.");
  }

  if (!isManualTest && (!isLiveMode || isReplaying || isHistoricalDate)) {
    return makeEntry(
      "BLOCKED",
      "Auto Order API only dispatches in Live Market mode (blocked during Replay / Historical scrubbing).",
    );
  }

  if (algoConfig.channel === "paper") {
    const orderId = `PAPER-${ts.toString(36).toUpperCase()}`;
    const priceNote =
      payload.triggerPrice !== undefined
        ? `${payload.orderType} trig ₹${payload.triggerPrice.toFixed(2)} / ₹${payload.price.toFixed(2)}`
        : `${payload.orderType} @ ₹${payload.price.toFixed(2)}`;
    return makeEntry(
      "PAPER",
      `Paper API ${payload.transactionType} ${payload.lots}× NIFTY ${payload.strike} ${payload.optionType} (${priceNote})`,
      orderId,
    );
  }

  if (algoConfig.channel === "webhook") {
    const check = validateWebhookUrl(algoConfig.webhookUrl);
    if (!check.ok) {
      return makeEntry("BLOCKED", check.error);
    }
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (bearerToken && bearerToken.trim()) {
        headers.Authorization = `Bearer ${bearerToken.trim()}`;
      }
      const res = await fetch(check.url, {
        method: "POST",
        headers,
        body: JSON.stringify({ ...payload, sentAt: new Date(ts).toISOString() }),
        signal: typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(10_000) : undefined,
      });
      let bodyText = "";
      let orderId: string | undefined;
      try {
        bodyText = await res.text();
        const parsed = JSON.parse(bodyText) as Record<string, unknown>;
        if (typeof parsed?.orderId === "string") orderId = parsed.orderId;
        else if (typeof parsed?.order_id === "string") orderId = parsed.order_id;
        else if (typeof parsed?.id === "string") orderId = parsed.id;
      } catch {
        /* non-JSON webhook response */
      }
      if (!res.ok) {
        return makeEntry(
          "FAILED",
          `Webhook HTTP ${res.status}${bodyText ? `: ${bodyText.slice(0, 140)}` : ""}`,
        );
      }
      return makeEntry(
        "SENT",
        `Webhook ${payload.transactionType} ${payload.lots}× NIFTY ${payload.strike} ${payload.optionType} accepted (${res.status})`,
        orderId,
      );
    } catch (err) {
      return makeEntry("FAILED", err instanceof Error ? err.message : "Webhook request failed");
    }
  }

  // Live broker channels:
  // 1) "dhan-live": sanctioned placeOrder() -> /api/dhan-proxy?endpoint=place-order
  if (algoConfig.channel === "dhan-live") {
    const active = getActiveBroker();
    if (active?.brokerId !== "dhan") {
      return makeEntry(
        "BLOCKED",
        `Active broker is "${active?.brokerId ?? "none"}". Dhan Connection requires Dhan as the Active Broker in Broker Settings so order headers are attached (or use Upstox/Zerodha/Webhook).`,
      );
    }

    const arm = armLive(false);
    if (!arm.token) {
      return makeEntry("BLOCKED", arm.message ?? "Live Trading is disabled in Broker Settings.");
    }

    if (!payload.securityId) {
      return makeEntry(
        "BLOCKED",
        `Missing Dhan securityId for NIFTY ${payload.strike} ${payload.optionType}. Refresh live option chain first.`,
      );
    }

    try {
      const res = await placeOrder(
        {
          transactionType: payload.transactionType,
          exchangeSegment: "NSE_FNO",
          productType: payload.productType,
          orderType: payload.orderType === "SL" ? "STOP_LOSS" : payload.orderType,
          validity: "DAY",
          securityId: payload.securityId,
          symbol: payload.symbol,
          expiry: payload.expiry,
          strike: payload.strike,
          optionType: payload.optionType,
          lots: payload.lots,
          price: payload.orderType === "MARKET" ? 0 : payload.price,
          ...(payload.triggerPrice !== undefined ? { triggerPrice: payload.triggerPrice } : {}),
          correlationId: payload.correlationId,
        },
        arm.token,
      );
      return makeEntry(
        "SENT",
        `Dhan ${res.orderStatus}: ${payload.transactionType} ${payload.lots}× NIFTY ${payload.strike} ${payload.optionType}${payload.orderRole && payload.orderRole !== "ENTRY" ? ` [${payload.orderRole}]` : ""}`,
        res.orderId,
      );
    } catch (err) {
      return makeEntry("FAILED", err instanceof Error ? err.message : "Dhan order placement failed");
    }
  }

  // 2) "upstox-live": gated /api/upstox-proxy?endpoint=place-order + orderGuard + issueOrderGate
  //    "zerodha-live": gated /api/broker-proxy?broker=zerodha&endpoint=place-order (ORDER_PATH_BLOCKED)
  const meta = LIVE_BROKER_CHANNEL_META[algoConfig.channel];
  if (SAMPLE_DATA_MODE) {
    return makeEntry("BLOCKED", `Sample data mode: ${meta.label} trading proxy is disabled.`);
  }

  const conn = getBrokerConnectionStatus(meta.brokerId);
  if (!conn.configured) {
    return makeEntry(
      "BLOCKED",
      `${meta.label} is not configured in Broker Settings (add ${meta.shortLabel} credentials first).`,
    );
  }

  const arm = armLive(false);
  if (!arm.token) {
    return makeEntry("BLOCKED", arm.message ?? "Live Trading is disabled in Broker Settings.");
  }

  if (algoConfig.channel === "upstox-live" && !payload.securityId) {
    return makeEntry(
      "BLOCKED",
      `Missing Upstox instrument key for NIFTY ${payload.strike} ${payload.optionType}. Refresh live option chain first.`,
    );
  }

  const targetUrl =
    algoConfig.channel === "upstox-live"
      ? `${PROXY_BASE}/api/upstox-proxy?endpoint=place-order`
      : `${PROXY_BASE}/api/broker-proxy?${new URLSearchParams({ broker: meta.brokerId, endpoint: "place-order" }).toString()}`;

  const localCreds = conn.saved?.values;
  const hasLocalCreds = Boolean(localCreds && Object.values(localCreds).some((v) => typeof v === "string" && v.trim().length > 0));

  try {
    const res = await fetch(targetUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "x-arm-session": tokenSessionId(arm.token),
        ...(hasLocalCreds && localCreds ? { "x-broker-credentials": encodeCredsHeader(localCreds) } : {}),
      },
      body: JSON.stringify({
        transactionType: payload.transactionType,
        exchangeSegment: "NSE_FNO",
        productType: payload.productType,
        orderType: payload.orderType,
        validity: "DAY",
        symbol: payload.symbol,
        expiry: payload.expiry,
        strike: payload.strike,
        optionType: payload.optionType,
        securityId: payload.securityId,
        ...(algoConfig.channel === "upstox-live" && payload.securityId?.includes("|")
          ? { instrumentKey: payload.securityId }
          : {}),
        lots: payload.lots,
        price: payload.orderType === "MARKET" ? 0 : payload.price,
        ...(payload.triggerPrice !== undefined ? { triggerPrice: payload.triggerPrice } : {}),
        ...(payload.orderRole ? { orderRole: payload.orderRole } : {}),
        correlationId: payload.correlationId,
        liveArmed: true,
      }),
      signal: typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(10_000) : undefined,
    });

    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (res.status === 403 && data?.code === "ORDER_PATH_BLOCKED") {
      return makeEntry(
        "BLOCKED",
        typeof data.reason === "string" && data.reason
          ? data.reason
          : `${meta.label} browser order placement is blocked by proxy (${String(data.code)}).`,
      );
    }
    if (!res.ok) {
      const reason =
        (typeof data?.reason === "string" && data.reason) ||
        (typeof data?.message === "string" && data.message) ||
        (typeof data?.error === "string" && data.error) ||
        `${meta.label} order failed (HTTP ${res.status})`;
      return makeEntry("FAILED", reason);
    }

    const orderId =
      typeof data?.orderId === "string"
        ? data.orderId
        : typeof data?.order_id === "string"
          ? data.order_id
          : undefined;
    const orderStatus = typeof data?.orderStatus === "string" ? data.orderStatus : "SUBMITTED";
    return makeEntry(
      "SENT",
      `${meta.label} ${orderStatus}: ${payload.transactionType} ${payload.lots}× NIFTY ${payload.strike} ${payload.optionType}${payload.orderRole && payload.orderRole !== "ENTRY" ? ` [${payload.orderRole}]` : ""}`,
      orderId,
    );
  } catch (err) {
    return makeEntry("FAILED", err instanceof Error ? err.message : `${meta.label} order request failed`);
  }
}

export async function fetchBrokerAlgoOrders(channel: AlgoOrderChannel): Promise<DhanOrderResult[]> {
  if (SAMPLE_DATA_MODE || (channel !== "dhan-live" && channel !== "upstox-live")) return [];
  if (channel === "dhan-live") {
    return fetchDhanBrokerOrders().catch(() => []);
  }
  const conn = getBrokerConnectionStatus("upstox");
  if (!conn.configured) return [];
  const localCreds = conn.saved?.values;
  const hasLocalCreds = Boolean(localCreds?.accessToken?.trim());
  try {
    const res = await fetch(`${PROXY_BASE}/api/upstox-proxy?endpoint=orders`, {
      headers: {
        Accept: "application/json",
        ...(hasLocalCreds && localCreds ? { "x-broker-credentials": encodeCredsHeader(localCreds) } : {}),
      },
      signal: typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(8_000) : undefined,
    });
    if (!res.ok) return [];
    const data = await res.json().catch(() => []);
    return Array.isArray(data) ? (data as DhanOrderResult[]) : [];
  } catch {
    return [];
  }
}

export async function cancelBrokerAlgoOrder(channel: AlgoOrderChannel, orderId: string): Promise<boolean> {
  if (!orderId || SAMPLE_DATA_MODE) return false;
  if (channel === "dhan-live") {
    try {
      await cancelDhanBrokerOrder(orderId);
      return true;
    } catch {
      return false;
    }
  }
  if (channel === "upstox-live") {
    const conn = getBrokerConnectionStatus("upstox");
    const arm = armLive(false);
    if (!conn.configured || !arm.token) return false;
    const localCreds = conn.saved?.values;
    const hasLocalCreds = Boolean(localCreds?.accessToken?.trim());
    try {
      const res = await fetch(`${PROXY_BASE}/api/upstox-proxy?endpoint=cancel-order`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "x-arm-session": tokenSessionId(arm.token),
          ...(hasLocalCreds && localCreds ? { "x-broker-credentials": encodeCredsHeader(localCreds) } : {}),
        },
        body: JSON.stringify({ orderId, liveArmed: true }),
        signal: typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(8_000) : undefined,
      });
      return res.ok;
    } catch {
      return false;
    }
  }
  return false;
}

// ── Headless Node.js Server Runner client (/api/signal-runner/*) ──

export interface ServerSignalRunnerStatus {
  enabled: boolean;
  running: boolean;
  pollIntervalMs: number;
  signalConfig: SignalConfig;
  algoConfig: Omit<AlgoOrderConfig, "enabled">;
  manualCenter: number | null;
  selectedStrikeOverride: number | null;
  selectedExpiry: string;
  credentials: {
    hasUpstoxCreds: boolean;
    hasDhanCreds: boolean;
    hasWebhookBearer: boolean;
    hasTelegramCreds?: boolean;
  };
  snapshot: {
    sessionDateIst: string;
    expiry: string;
    vix: number | null;
    spotPrice: number;
    evalCeStrike: number;
    evalPeStrike: number;
    baseCaptured: boolean;
    baseCaptureSource: string;
    extendOiConditionLive: boolean;
    activeCall: ActiveTradeState | null;
    activePut: ActiveTradeState | null;
    dataSources: { index: string; chain: string; candles: string };
    lastTickAt: number | null;
    tickCount: number;
    lastError: string | null;
  };
  logs: AlgoOrderLogEntry[];
}

export interface ServerRunnerControlPayload {
  signalConfig?: SignalConfig;
  algoConfig?: Omit<AlgoOrderConfig, "enabled"> | AlgoOrderConfig;
  manualCenter?: number | null;
  selectedStrikeOverride?: number | null;
  selectedExpiry?: string;
  bearerToken?: string;
  brokerCreds?: {
    upstox?: Record<string, string>;
    dhan?: Record<string, string>;
  };
  telegramCreds?: {
    botToken: string;
    chatId: string;
  };
}

function collectSavedBrokerCredsForServer(): { upstox?: Record<string, string>; dhan?: Record<string, string> } {
  const upstox = getBrokerConnectionStatus("upstox");
  const dhan = getBrokerConnectionStatus("dhan");
  return {
    ...(upstox.configured && upstox.saved ? { upstox: upstox.saved.values } : {}),
    ...(dhan.configured && dhan.saved ? { dhan: dhan.saved.values } : {}),
  };
}

function collectSavedTelegramCreds(): { botToken: string; chatId: string } | undefined {
  try {
    const s = alertStore.getState().settings;
    const v = validateTelegramConfig(s.telegramBotToken, s.telegramChatId);
    return v.ok ? { botToken: v.botToken, chatId: v.chatId } : undefined;
  } catch {
    return undefined;
  }
}

export async function notifyOrderViaTelegram(entry: AlgoOrderLogEntry): Promise<void> {
  try {
    const s = alertStore.getState().settings;
    const saved = collectSavedTelegramCreds();
    if (!saved && !s.telegramUseServerEnv) return;
    const p = entry.payload;
    const icon = entry.status === "SENT" ? "✅" : entry.status === "PAPER" ? "📝" : entry.status === "FAILED" ? "❌" : "⚠️";
    const priceStr =
      p.triggerPrice !== undefined
        ? `${p.orderType} trig ₹${p.triggerPrice.toFixed(2)} / ₹${p.price.toFixed(2)}`
        : `${p.orderType} @ ₹${p.price.toFixed(2)}`;
    const lines = [
      `${icon} NIFTY ${p.strike} ${p.optionType} — ${p.transactionType} ${p.lots}L (${priceStr})`,
      `Status: ${entry.status}${entry.orderId ? ` | ID: ${entry.orderId}` : ""}`,
      `Time: ${entry.timeIst} IST | Channel: ${entry.channel}`,
    ];
    if (p.target || p.initialSl) {
      lines.push(`Target: ${p.target ? `₹${p.target.toFixed(2)}` : "—"} | Initial SL: ${p.initialSl ? `₹${p.initialSl.toFixed(2)}` : "—"}`);
    }
    if (entry.message) lines.push(entry.message);
    await sendTelegramAlert({
      botToken: saved?.botToken,
      chatId: saved?.chatId,
      useServerEnv: s.telegramUseServerEnv,
      text: lines.join("\n"),
    });
  } catch {
    /* keep order logging non-blocking */
  }
}

async function runnerPost<T>(path: string, body: unknown): Promise<T> {
  if (SAMPLE_DATA_MODE) throw new Error("Sample data mode: proxy server disabled.");
  const res = await fetch(`${PROXY_BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body ?? {}),
    signal: typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(12_000) : undefined,
  });
  const data = (await res.json().catch(() => null)) as (T & { error?: string; reason?: string }) | null;
  if (!res.ok || !data) {
    throw new Error(data?.reason || data?.error || `Server runner error (HTTP ${res.status})`);
  }
  return data;
}

export async function fetchServerRunnerStatus(): Promise<ServerSignalRunnerStatus | null> {
  if (SAMPLE_DATA_MODE || !shouldTryProxy()) return null;
  try {
    const res = await fetch(`${PROXY_BASE}/api/signal-runner/status`, {
      headers: { Accept: "application/json" },
      signal: typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(2_500) : undefined,
    });
    if (!res.ok) return null;
    return (await res.json()) as ServerSignalRunnerStatus;
  } catch {
    return null;
  }
}

export async function startServerRunner(payload: ServerRunnerControlPayload): Promise<ServerSignalRunnerStatus> {
  const tgCreds = payload.telegramCreds ?? collectSavedTelegramCreds();
  return runnerPost<ServerSignalRunnerStatus>("/api/signal-runner/start", {
    ...payload,
    brokerCreds: payload.brokerCreds ?? collectSavedBrokerCredsForServer(),
    ...(tgCreds ? { telegramCreds: tgCreds } : {}),
  });
}

export async function stopServerRunner(): Promise<ServerSignalRunnerStatus> {
  return runnerPost<ServerSignalRunnerStatus>("/api/signal-runner/stop", {});
}

export async function updateServerRunnerConfig(payload: ServerRunnerControlPayload): Promise<ServerSignalRunnerStatus> {
  return runnerPost<ServerSignalRunnerStatus>("/api/signal-runner/config", payload);
}

export async function sendServerRunnerTest(payload: {
  algoConfig?: AlgoOrderConfig;
  bearerToken?: string;
}): Promise<{ status: number; entry: AlgoOrderLogEntry | null; error?: string }> {
  return runnerPost<{ status: number; entry: AlgoOrderLogEntry | null; error?: string }>(
    "/api/signal-runner/test",
    payload,
  );
}

export async function clearServerRunnerLogs(): Promise<ServerSignalRunnerStatus> {
  return runnerPost<ServerSignalRunnerStatus>("/api/signal-runner/clear-logs", {});
}
