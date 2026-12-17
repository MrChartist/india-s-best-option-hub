/**
 * Paper stop-loss, target and limit orders for the background engine (pure).
 *
 * The browser syncs the open paper book (POST /api/x/engine/paper): positions with their SL and
 * target, and open LIMIT orders. While the Paper Trading page is open it says so (`active: true`)
 * and fills everything itself. Once it has gone quiet, the engine checks the book every cycle and
 * records a fill at the quote it saw, priced exactly like the browser (shared/paperCore.mjs).
 *
 * Fills wait in `pending` until the browser acknowledges them. Each has a deterministic id, so
 * re-evaluating or re-syncing the same position never produces a second fill, and the browser
 * applies a fill id at most once (paperTrading.ts applyServerFills).
 *
 * Nothing here can reach a broker: there is no order path, only numbers in the paper ledger.
 */
import { createHash } from "node:crypto";
import { limitFillPrice, marketFillPrice, quoteMark, stopTargetHit } from "./shared/paperCore.mjs";
import { EngineInputError } from "./rules.mjs";

export const MAX_PAPER_POSITIONS = 100;
export const MAX_PAPER_ORDERS = 100;
const ID_RE = /^[A-Za-z0-9:._|-]{1,120}$/;
const SYMBOL_RE = /^[A-Z0-9&_-]{1,24}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
const fin = (x) => typeof x === "number" && Number.isFinite(x);
const isObj = (x) => !!x && typeof x === "object" && !Array.isArray(x);
const optPrice = (v) => (fin(v) && v > 0 ? v : undefined);

function contract(x) {
  const symbol = typeof x.symbol === "string" ? x.symbol.toUpperCase() : "";
  if (!SYMBOL_RE.test(symbol)) throw new EngineInputError("symbol is missing or malformed");
  if (typeof x.expiry !== "string" || !ISO_RE.test(x.expiry)) throw new EngineInputError("expiry must be yyyy-mm-dd");
  if (!fin(x.strike) || x.strike <= 0) throw new EngineInputError("strike must be above zero");
  if (x.type !== "CE" && x.type !== "PE") throw new EngineInputError("type must be CE or PE");
  if (!Number.isInteger(x.lotSize) || x.lotSize <= 0 || x.lotSize > 100_000) throw new EngineInputError("lotSize must be a positive whole number");
  return { symbol, expiry: x.expiry, strike: x.strike, type: x.type, lotSize: x.lotSize };
}

/** Validate a paper sync body. Throws EngineInputError for anything unusable. */
export function validatePaperSync(body) {
  if (!isObj(body)) throw new EngineInputError("body must be a JSON object");
  const positionsIn = body.positions ?? [];
  const ordersIn = body.orders ?? [];
  if (!Array.isArray(positionsIn) || positionsIn.length > MAX_PAPER_POSITIONS) throw new EngineInputError(`positions must be an array of at most ${MAX_PAPER_POSITIONS}`);
  if (!Array.isArray(ordersIn) || ordersIn.length > MAX_PAPER_ORDERS) throw new EngineInputError(`orders must be an array of at most ${MAX_PAPER_ORDERS}`);
  const positions = positionsIn.map((p) => {
    if (!isObj(p) || typeof p.key !== "string" || !ID_RE.test(p.key)) throw new EngineInputError("position key is missing or malformed");
    if (!Number.isInteger(p.netLots) || p.netLots === 0 || Math.abs(p.netLots) > 100_000) throw new EngineInputError("netLots must be a non-zero whole number");
    return { key: p.key, ...contract(p), netLots: p.netLots, avgPrice: fin(p.avgPrice) ? p.avgPrice : 0, sl: optPrice(p.sl), target: optPrice(p.target) };
  });
  const orders = ordersIn.map((o) => {
    if (!isObj(o) || typeof o.id !== "string" || !ID_RE.test(o.id)) throw new EngineInputError("order id is missing or malformed");
    if (o.side !== "BUY" && o.side !== "SELL") throw new EngineInputError("side must be BUY or SELL");
    if (!Number.isInteger(o.lots) || o.lots <= 0 || o.lots > 100_000) throw new EngineInputError("lots must be a positive whole number");
    if (!fin(o.limitPrice) || o.limitPrice <= 0) throw new EngineInputError("limitPrice must be above zero");
    return { id: o.id, ...contract(o), side: o.side, lots: o.lots, limitPrice: o.limitPrice, sl: optPrice(o.sl), target: optPrice(o.target) };
  });
  const ack = Array.isArray(body.ackFillIds) ? body.ackFillIds.filter((s) => typeof s === "string" && ID_RE.test(s)).slice(0, 500) : [];
  const slippagePct = fin(body.slippagePct) ? Math.min(5, Math.max(0, body.slippagePct)) : 0.5;
  return { active: body.active === true, positions, orders, ackFillIds: ack, slippagePct };
}

const digest = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);

/** Deterministic fill id for an exit of this exact position (same position ⇒ same id). */
export function exitFillId(p, kind) {
  return `srv-${kind}-${digest(`${p.key}|${p.netLots}|${p.avgPrice}|${p.sl ?? ""}|${p.target ?? ""}`)}`;
}

/** Fill id for a limit order (one order fills once). */
export function limitFillId(orderId) {
  return `srv-limit-${digest(orderId)}`;
}

/** True once the contract has expired (15:30 IST on its expiry date); the browser settles those. */
export function contractExpired(expiry, now) {
  return Date.parse(`${expiry}T10:00:00Z`) <= now; // 15:30 IST = 10:00 UTC
}

/**
 * Merge a browser sync into the book. Acknowledged fills leave `pending`; a position or order that
 * still has an unacknowledged fill is not re-armed (the browser has not applied it yet).
 */
export function mergePaperSync(book, sync, now) {
  const acked = new Set(sync.ackFillIds);
  const pending = (book.pending ?? []).filter((f) => !acked.has(f.id));
  const filledKeys = new Set(pending.filter((f) => f.kind !== "limit").map((f) => f.key));
  const filledOrders = new Set(pending.filter((f) => f.kind === "limit").map((f) => f.orderId));
  return {
    positions: sync.positions.filter((p) => (p.sl !== undefined || p.target !== undefined) && !filledKeys.has(p.key)),
    orders: sync.orders.filter((o) => !filledOrders.has(o.id)),
    slippagePct: sync.slippagePct,
    pending,
    syncedAt: now,
  };
}

/**
 * One background pass over the book. `quoteFor(contract)` returns { bid, ask, ltp, source } or null.
 * Returns the new fills and the book without the filled positions/orders (fills join `pending`).
 */
export function evaluatePaper(book, quoteFor, now) {
  const fills = [];
  const positions = [];
  const orders = [];
  const pendingIds = new Set((book.pending ?? []).map((f) => f.id));
  for (const p of book.positions ?? []) {
    const q = contractExpired(p.expiry, now) ? null : quoteFor(p);
    const mark = quoteMark(q);
    const kind = q ? stopTargetHit(p.netLots, mark, p.sl, p.target) : null;
    const side = p.netLots > 0 ? "SELL" : "BUY";
    const price = kind ? marketFillPrice(q, side, book.slippagePct) : NaN;
    const id = kind ? exitFillId(p, kind) : "";
    if (!kind || !fin(price) || pendingIds.has(id)) {
      positions.push(p);
      continue;
    }
    fills.push({
      id, kind, origin: "server", key: p.key, symbol: p.symbol, expiry: p.expiry, strike: p.strike, type: p.type,
      side, lots: Math.abs(p.netLots), lotSize: p.lotSize, price, mark, quoteSource: q.source ?? "server", ts: now,
      trigger: kind === "sl" ? p.sl : p.target,
    });
  }
  for (const o of book.orders ?? []) {
    const q = contractExpired(o.expiry, now) ? null : quoteFor(o);
    const price = q ? limitFillPrice(q, o.side, o.limitPrice, book.slippagePct) : NaN;
    const id = limitFillId(o.id);
    if (!fin(price) || pendingIds.has(id)) {
      orders.push(o);
      continue;
    }
    fills.push({
      id, kind: "limit", origin: "server", orderId: o.id, key: `${o.symbol}|${o.expiry}|${o.strike}|${o.type}`, symbol: o.symbol, expiry: o.expiry,
      strike: o.strike, type: o.type, side: o.side, lots: o.lots, lotSize: o.lotSize, price, mark: quoteMark(q), quoteSource: q.source ?? "server", ts: now,
      trigger: o.limitPrice,
    });
  }
  return { fills, book: { ...book, positions, orders, pending: [...(book.pending ?? []), ...fills] } };
}

/** Plain-language line for a fill (trigger log and Telegram). */
export function describeFill(f) {
  const what = f.kind === "sl" ? "Stop-loss hit" : f.kind === "target" ? "Target hit" : "Limit order filled";
  return {
    title: `Paper: ${what} on ${f.symbol} ${f.strike} ${f.type} ${f.expiry}`,
    message: `${f.side} ${f.lots} lot${f.lots === 1 ? "" : "s"} at ₹${f.price.toFixed(2)} (mark ₹${Number(f.mark).toFixed(2)}, trigger ₹${Number(f.trigger).toFixed(2)}). Applied to your paper ledger next time the app opens.`,
    tone: f.kind === "target" ? "bullish" : f.kind === "sl" ? "bearish" : "info",
  };
}
