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

import { PROXY_BASE, SAMPLE_DATA_MODE, dhanHeaders } from "./api/proxyClient";
import { tokenSessionId, type LiveArmToken } from "./liveArm";
import { DhanProxyError, tradeErrorMessage } from "./dhanProxyClient";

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
  /**
   * Quantity in LOTS. There is deliberately no `lotSize` field: the server
   * resolves it from the exchange instrument master and rejects the order if it
   * cannot. The app's hardcoded LOT_SIZE_MAP had drifted from NSE's actual lot
   * sizes, and since quantity = lots × lotSize, sending it from here meant a
   * stale constant silently traded the wrong size.
   */
  lots: number;
  price: number;
  triggerPrice?: number;
  correlationId?: string;
  /** Per-user caps. The server takes the stricter of these and its own. */
  limits?: Record<string, number>;
}

export interface DhanOrderResult {
  orderId: string;
  orderStatus: "TRANSIT" | "PENDING" | "REJECTED" | "CANCELLED" | "TRADED" | "EXPIRED";
  /** Echoed back by the server so the UI reports the size that was actually sent. */
  resolvedLotSize?: number;
  quantity?: number;
  warnings?: string[];
}

/**
 * Places a REAL order.
 *
 * The `token` parameter is the point: a LiveArmToken can only be produced by
 * armLive() in liveArm.ts, so this function is unreachable without passing the
 * live-trading gate. Adding a new caller cannot accidentally skip the check —
 * it will not compile. The server re-validates everything regardless.
 */
export async function placeOrder(order: PlaceOrderParams, token: LiveArmToken): Promise<DhanOrderResult> {
  const res = await fetch(`${PROXY_BASE}/api/dhan-proxy?endpoint=place-order`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-arm-session": tokenSessionId(token),
      ...dhanCredHeaders(),
    },
    // liveArmed is asserted here because we hold a token; the server still runs
    // its own ladder before anything reaches the exchange.
    body: JSON.stringify({ ...order, liveArmed: true }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const code: string | null = data?.code ?? null;
    const fallback = data?.message || data?.errorMessage || data?.error || `Order failed [${res.status}]`;
    throw new DhanProxyError(tradeErrorMessage(code, fallback), res.status, code);
  }
  return data;
}

export async function fetchOrders(): Promise<DhanOrderResult[]> {
  const res = await fetch(`${PROXY_BASE}/api/dhan-proxy?endpoint=orders`, { headers: dhanCredHeaders() });
  if (!res.ok) throw new Error(`Fetching orders failed: ${res.status}`);
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

export async function cancelOrder(orderId: string): Promise<DhanOrderResult> {
  const res = await fetch(`${PROXY_BASE}/api/dhan-proxy?endpoint=cancel-order`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...dhanCredHeaders() },
    body: JSON.stringify({ orderId }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.message || data?.errorMessage || `Cancel failed [${res.status}]`);
  return data;
}

export interface ModifyOrderParams {
  orderId: string;
  /** Dhan requires orderType and validity on every modify; send the order's current values when unchanged. */
  orderType: PlaceOrderParams["orderType"];
  validity: "DAY" | "IOC";
  /** Total order quantity in units (shares/contracts), as the order book reports it. */
  quantity?: number;
  price?: number;
  triggerPrice?: number;
  legName?: string;
}

/**
 * Modifies a resting order (Dhan PUT /orders/{orderId} through the proxy's modify-order case). The
 * proxy takes orderId and the client id from its own authoritative values (buildModifyOrderBody).
 */
export async function modifyOrder(params: ModifyOrderParams): Promise<DhanOrderResult> {
  const res = await fetch(`${PROXY_BASE}/api/dhan-proxy?endpoint=modify-order`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...dhanCredHeaders() },
    body: JSON.stringify(params),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const code: string | null = data?.code ?? null;
    throw new DhanProxyError(tradeErrorMessage(code, data?.message || data?.errorMessage || data?.error || `Modify failed [${res.status}]`), res.status, code);
  }
  return data;
}

export interface CancelAllResult {
  success: boolean | null;
  remainingOrders: unknown[];
}

/**
 * Cancels every resting order through the panic layer's panic-cancel-all path (the same sweep as
 * 1Cliq's F7): the server re-reads the broker's open orders, cancels each, and re-checks. Open
 * positions are untouched.
 */
export async function cancelAllPendingOrders(source: string): Promise<CancelAllResult> {
  const intentId = `panic-cancel-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const res = await fetch(`${PROXY_BASE}/api/dhan-proxy?endpoint=panic-cancel-all`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...dhanCredHeaders() },
    body: JSON.stringify({ intentId, source }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const code: string | null = data?.code ?? null;
    throw new DhanProxyError(tradeErrorMessage(code, data?.message || data?.error || `Cancel all failed [${res.status}]`), res.status, code);
  }
  return data as CancelAllResult;
}
