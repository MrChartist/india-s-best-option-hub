/**
 * Order placement (Dhan only — real money, requires a static IP whitelisted
 * with Dhan for order-mutating calls; see server/lib/dhanOrders.mjs).
 *
 * Split out of marketApi.ts, which crossed 300 lines once this section (and
 * the futures/FII-DII/global-cues additions alongside it) was added.
 * Re-exported from marketApi.ts so every existing
 * `import { placeOrder, fetchOrders, cancelOrder } from "@/lib/marketApi"`
 * keeps working unchanged.
 *
 * The proxy base URL and Dhan credential headers come from src/lib/api/proxyClient.ts (shared with
 * every other proxy call); the reachability gate is deliberately not applied to order calls.
 */

import { PROXY_BASE, SAMPLE_DATA_MODE, dhanHeaders, encodeCredsHeader } from "./api/proxyClient";
import { getActiveBroker } from "./brokerConfig";
import { tokenSessionId, type LiveArmToken } from "./liveArm";

function dhanCredHeaders(): Record<string, string> {
  if (SAMPLE_DATA_MODE) throw new Error("Sample data mode: the trading proxy is disabled");
  return dhanHeaders();
}

export interface PlaceOrderParams {
  transactionType: "BUY" | "SELL";
  exchangeSegment?: string;
  productType?: "CNC" | "INTRADAY" | "MARGIN" | "MTF" | "CO" | "BO";
  orderType: "LIMIT" | "MARKET" | "STOP_LOSS" | "STOP_LOSS_MARKET";
  validity?: "DAY" | "IOC";
  securityId: string;
  symbol?: string;
  expiry?: string;
  strike?: number;
  optionType?: "CE" | "PE";
  lots: number;
  price: number;
  triggerPrice?: number;
  correlationId?: string;
  limits?: Record<string, number>;
}

export interface DhanOrderResult {
  orderId: string;
  orderStatus: "TRANSIT" | "PENDING" | "REJECTED" | "CANCELLED" | "TRADED" | "EXPIRED" | "COMPLETE" | "OPEN" | "TRIGGER_PENDING" | "UNKNOWN" | string;
  tradingSymbol?: string;
  securityId?: string;
  transactionType?: string;
  quantity?: number;
  filledQty?: number;
  pendingQty?: number;
  price?: number;
  avgPrice?: number;
  orderType?: string;
  product?: string;
  createTime?: string;
  exchangeTime?: string;
  source?: string;
  resolvedLotSize?: number;
  warnings?: string[];
}

export interface BrokerTradeResult {
  tradeId: string;
  orderId: string;
  tradingSymbol: string;
  exchange: string;
  transactionType: "BUY" | "SELL" | string;
  quantity: number;
  price: number;
  tradedAt: string;
  source?: string;
}

export interface BrokerPositionResult {
  tradingSymbol: string;
  exchange?: string;
  product?: string;
  netQty: number;
  avgPrice: number;
  ltp?: number | null;
  pnl: number;
  realisedPnl?: number | null;
  unrealisedPnl?: number | null;
  source?: string;
}

/** Places a REAL order (Dhan only; live execution for other brokers is gated for security). */
export async function placeOrder(order: PlaceOrderParams, token: LiveArmToken): Promise<DhanOrderResult> {
  const res = await fetch(`${PROXY_BASE}/api/dhan-proxy?endpoint=place-order`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-arm-session": tokenSessionId(token),
      ...dhanCredHeaders(),
    },
    body: JSON.stringify({ ...order, liveArmed: true }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.message || data?.errorMessage || data?.error || `Order failed [${res.status}]`);
  return data;
}

/**
 * Fetch today's order book from the active broker (Upstox, Dhan, or other configured broker).
 */
export async function fetchOrders(): Promise<DhanOrderResult[]> {
  const active = getActiveBroker();
  const brokerId = active?.brokerId ?? "upstox";

  if (brokerId !== "dhan") {
    const creds = active?.values ?? {};
    const qp = new URLSearchParams({ broker: brokerId, endpoint: "order-book" });
    const res = await fetch(`${PROXY_BASE}/api/broker-proxy?${qp.toString()}`, {
      headers: { Accept: "application/json", "x-broker-credentials": encodeCredsHeader(creds) },
    });
    if (!res.ok) throw new Error(`${brokerId} orders failed: ${res.status}`);
    const json = await res.json();
    const rows = Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : [];
    return rows.map((r: any) => ({
      orderId: String(r.orderId || r.order_id || ""),
      orderStatus: String(r.status || r.orderStatus || "UNKNOWN").toUpperCase(),
      tradingSymbol: String(r.tradingSymbol || r.tradingsymbol || r.symbol || ""),
      securityId: String(r.token || r.securityId || ""),
      transactionType: String(r.side || r.transactionType || "BUY").toUpperCase(),
      quantity: Number(r.qty ?? r.quantity ?? 0),
      filledQty: Number(r.filledQty ?? r.filled_quantity ?? 0),
      pendingQty: Number(r.pendingQty ?? r.pending_quantity ?? 0),
      price: Number(r.price ?? 0),
      avgPrice: Number(r.avgPrice ?? r.average_price ?? 0),
      orderType: String(r.orderType || r.order_type || "MARKET"),
      product: String(r.product || "INTRADAY"),
      createTime: r.placedAt || r.order_timestamp || r.createTime || "",
      source: brokerId,
    }));
  }

  const res = await fetch(`${PROXY_BASE}/api/dhan-proxy?endpoint=orders`, { headers: dhanCredHeaders() });
  if (!res.ok) throw new Error(`Fetching orders failed: ${res.status}`);
  const data = await res.json();
  const rows = Array.isArray(data) ? data : [];
  return rows.map((r: any) => ({
    orderId: String(r.orderId || ""),
    orderStatus: String(r.orderStatus || "UNKNOWN").toUpperCase(),
    tradingSymbol: String(r.tradingSymbol || r.securityId || ""),
    securityId: String(r.securityId || ""),
    transactionType: String(r.transactionType || "BUY").toUpperCase(),
    quantity: Number(r.quantity ?? 0),
    price: Number(r.price ?? 0),
    createTime: r.createTime || r.exchangeTime || "",
    source: "dhan",
  }));
}

/**
 * Fetch today's executed trades (Trade Book) from the active broker.
 */
export async function fetchTrades(): Promise<BrokerTradeResult[]> {
  const active = getActiveBroker();
  const brokerId = active?.brokerId ?? "upstox";

  if (brokerId !== "dhan") {
    const creds = active?.values ?? {};
    const qp = new URLSearchParams({ broker: brokerId, endpoint: "trade-book" });
    const res = await fetch(`${PROXY_BASE}/api/broker-proxy?${qp.toString()}`, {
      headers: { Accept: "application/json", "x-broker-credentials": encodeCredsHeader(creds) },
    });
    if (!res.ok) throw new Error(`${brokerId} trades failed: ${res.status}`);
    const json = await res.json();
    const rows = Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : [];
    return rows.map((r: any) => ({
      tradeId: String(r.tradeId || r.trade_id || ""),
      orderId: String(r.orderId || r.order_id || ""),
      tradingSymbol: String(r.tradingSymbol || r.tradingsymbol || ""),
      exchange: String(r.exchange || "NSE"),
      transactionType: String(r.side || r.transactionType || "BUY").toUpperCase(),
      quantity: Number(r.qty ?? r.quantity ?? 0),
      price: Number(r.price ?? r.average_price ?? 0),
      tradedAt: r.tradedAt || r.exchange_timestamp || "",
      source: brokerId,
    }));
  }

  const res = await fetch(`${PROXY_BASE}/api/dhan-proxy?endpoint=trades`, { headers: dhanCredHeaders() });
  if (!res.ok) throw new Error(`Fetching Dhan trades failed: ${res.status}`);
  const data = await res.json();
  const rows = Array.isArray(data) ? data : [];
  return rows.map((r: any) => ({
    tradeId: String(r.tradeId || ""),
    orderId: String(r.orderId || ""),
    tradingSymbol: String(r.tradingSymbol || r.securityId || ""),
    exchange: String(r.exchangeSegment || "NSE"),
    transactionType: String(r.transactionType || "BUY").toUpperCase(),
    quantity: Number(r.tradedQuantity ?? r.quantity ?? 0),
    price: Number(r.tradedPrice ?? r.price ?? 0),
    tradedAt: r.exchangeTime || r.createTime || "",
    source: "dhan",
  }));
}

/**
 * Fetch current positions from the active broker.
 */
export async function fetchBrokerPositions(): Promise<BrokerPositionResult[]> {
  const active = getActiveBroker();
  const brokerId = active?.brokerId ?? "upstox";

  if (brokerId !== "dhan") {
    const creds = active?.values ?? {};
    const qp = new URLSearchParams({ broker: brokerId, endpoint: "positions" });
    const res = await fetch(`${PROXY_BASE}/api/broker-proxy?${qp.toString()}`, {
      headers: { Accept: "application/json", "x-broker-credentials": encodeCredsHeader(creds) },
    });
    if (!res.ok) throw new Error(`${brokerId} positions failed: ${res.status}`);
    const json = await res.json();
    const rows = Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : [];
    return rows.map((r: any) => ({
      tradingSymbol: String(r.tradingSymbol || r.tradingsymbol || ""),
      exchange: String(r.exchange || "NSE"),
      product: String(r.product || ""),
      netQty: Number(r.netQty ?? r.quantity ?? 0),
      avgPrice: Number(r.avgPrice ?? r.average_price ?? 0),
      ltp: r.ltp != null ? Number(r.ltp) : null,
      pnl: Number(r.pnl ?? 0),
      realisedPnl: r.realisedPnl != null ? Number(r.realisedPnl) : null,
      unrealisedPnl: r.unrealisedPnl != null ? Number(r.unrealisedPnl) : null,
      source: brokerId,
    }));
  }

  const res = await fetch(`${PROXY_BASE}/api/dhan-proxy?endpoint=positions`, { headers: dhanCredHeaders() });
  if (!res.ok) throw new Error(`Fetching Dhan positions failed: ${res.status}`);
  const data = await res.json();
  const rows = Array.isArray(data) ? data : [];
  return rows.map((r: any) => ({
    tradingSymbol: String(r.tradingSymbol || r.securityId || ""),
    exchange: String(r.exchangeSegment || "NSE"),
    product: String(r.productType || ""),
    netQty: Number(r.netQty ?? 0),
    avgPrice: Number(r.costPrice ?? 0),
    ltp: r.ltp != null ? Number(r.ltp) : null,
    pnl: Number(r.realizedProfit ?? 0) + Number(r.unrealizedProfit ?? 0),
    realisedPnl: r.realizedProfit != null ? Number(r.realizedProfit) : null,
    unrealisedPnl: r.unrealizedProfit != null ? Number(r.unrealizedProfit) : null,
    source: "dhan",
  }));
}

export async function cancelOrder(orderId: string): Promise<DhanOrderResult> {
  const active = getActiveBroker();
  const brokerId = active?.brokerId ?? "upstox";
  if (brokerId === "dhan") {
    const res = await fetch(`${PROXY_BASE}/api/dhan-proxy?endpoint=cancel-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...dhanCredHeaders() },
      body: JSON.stringify({ orderId }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.message || data?.errorMessage || `Cancel failed [${res.status}]`);
    return data;
  }
  throw new Error(`Browser order cancellation is currently gated for ${brokerId}. Please manage open orders directly in the ${brokerId} app.`);
}
