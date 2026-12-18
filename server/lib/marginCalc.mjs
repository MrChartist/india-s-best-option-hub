/**
 * Exact margin from Dhan for a strategy: the read-only `margin-calc` trading endpoint.
 *
 * POST /api/dhan-proxy?endpoint=margin-calc with `{ legs: [...], productType? }`. Nothing is placed,
 * modified or cancelled: Dhan's margin calculator only computes. It is POST because the legs ride in a
 * JSON body, like every other trading endpoint, never in a URL.
 *
 * Dhan offers two calls (OpenAPI spec, Funds tag, checked December 2026):
 *   - POST /margincalculator        one order: span, exposure, total and the available balance.
 *   - POST /margincalculator/multi  a basket: combined span/exposure/total with the hedge benefit.
 * Every leg is margined on its own (that gives `perLeg[]` and the available balance). For two or more
 * legs the basket call runs as well; when it answers, its total is the headline and `hedgeBenefit` is
 * true. When it fails, the legs are summed and labelled "per leg, no hedge benefit", never passed off
 * as the hedged figure.
 *
 * Input rules are the order path's own (dhanOrders.mjs / orderGuard.mjs): the same segment, side and
 * product vocabularies, a numeric securityId, whole lots, and the lot size from the exchange instrument
 * master (instrumentLookup.mjs), so a quantity that is not a lot multiple is refused. A leg may name a
 * contract instead of a securityId (`symbol`, `expiry`, `strike`, `optionType`); it is resolved against
 * the same master. Calls go through a rate queue, and identical requests are cached for 30 s per account.
 *
 * Pure apart from the injected `deps`, so it is tested without a network (marginCalc.test.mjs).
 */

import { createHash } from "node:crypto";
import { RateQueue } from "./rateQueue.mjs";
import { createSessionCache } from "./boundedCache.mjs";
import { findContract, segmentForSymbol } from "./marginContracts.mjs";

export const MARGIN_SEGMENTS = new Set(["NSE_FNO", "BSE_FNO", "MCX_COMM", "NSE_EQ", "BSE_EQ"]);
export const MARGIN_PRODUCTS = new Set(["INTRADAY", "MARGIN", "CNC"]);
export const MAX_MARGIN_LEGS = 20;
export const MAX_MARGIN_LOTS = 1000;
export const MARGIN_CACHE_TTL_MS = 30_000;
/** Dhan's non-trading APIs allow 20 requests a second; stay well under it (about 8 a second). */
export const MARGIN_QUEUE_INTERVAL_MS = 125;

export const PER_LEG_LABEL = "per leg, no hedge benefit";
export const BASKET_LABEL = "basket, with hedge benefit";
export const SINGLE_LABEL = "single leg";

const SECURITY_ID_RE = /^\d{1,12}$/;
const SYMBOL_RE = /^[A-Z0-9&-]{1,20}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A refusal with an HTTP status and a machine-readable code (proxy-server.mjs turns it into a TradeError). */
export class MarginCalcError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.name = "MarginCalcError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

const bad = (message) => new MarginCalcError(422, "MARGIN_INPUT_INVALID", message);

const isPosInt = (v) => typeof v === "number" && Number.isInteger(v) && v > 0;

/**
 * Validate the request body and return normalised legs. Throws MarginCalcError(422) on the first
 * problem, naming the leg. Accepts numbers only as JSON numbers (a "3" string is refused, as on the
 * order path).
 */
export function validateMarginRequest(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("Send { legs: [...] }");
  const legs = body.legs;
  if (!Array.isArray(legs) || legs.length === 0 || legs.length > MAX_MARGIN_LEGS) {
    throw bad(`legs must hold 1-${MAX_MARGIN_LEGS} legs`);
  }
  const defaultProduct = body.productType ?? "MARGIN";
  if (!MARGIN_PRODUCTS.has(defaultProduct)) throw bad(`Invalid productType: ${String(defaultProduct).slice(0, 20)}`);

  return legs.map((leg, i) => {
    const at = `Leg ${i + 1}: `;
    if (!leg || typeof leg !== "object" || Array.isArray(leg)) throw bad(`${at}not an object`);
    if (leg.transactionType !== "BUY" && leg.transactionType !== "SELL") throw bad(`${at}transactionType must be BUY or SELL`);
    const productType = leg.productType ?? defaultProduct;
    if (!MARGIN_PRODUCTS.has(productType)) throw bad(`${at}invalid productType`);

    const hasLots = leg.lots !== undefined && leg.lots !== null;
    const hasQty = leg.quantity !== undefined && leg.quantity !== null;
    if (hasLots === hasQty) throw bad(`${at}send exactly one of lots or quantity`);
    if (hasLots && (!isPosInt(leg.lots) || leg.lots > MAX_MARGIN_LOTS)) throw bad(`${at}lots must be a whole number from 1 to ${MAX_MARGIN_LOTS}`);
    if (hasQty && !isPosInt(leg.quantity)) throw bad(`${at}quantity must be a positive whole number`);

    if (typeof leg.price !== "number" || !Number.isFinite(leg.price) || leg.price < 0) throw bad(`${at}price must be a number ≥ 0`);
    if (leg.triggerPrice !== undefined && (typeof leg.triggerPrice !== "number" || !Number.isFinite(leg.triggerPrice) || leg.triggerPrice <= 0)) {
      throw bad(`${at}triggerPrice must be a positive number`);
    }

    const out = {
      transactionType: leg.transactionType,
      productType,
      lots: hasLots ? leg.lots : null,
      quantity: hasQty ? leg.quantity : null,
      price: leg.price,
      ...(leg.triggerPrice !== undefined ? { triggerPrice: leg.triggerPrice } : {}),
    };

    if (leg.securityId !== undefined && leg.securityId !== null && leg.securityId !== "") {
      const securityId = String(leg.securityId);
      if (!SECURITY_ID_RE.test(securityId)) throw bad(`${at}securityId must be numeric`);
      const exchangeSegment = leg.exchangeSegment ?? "NSE_FNO";
      if (!MARGIN_SEGMENTS.has(exchangeSegment)) throw bad(`${at}unsupported exchangeSegment ${String(exchangeSegment).slice(0, 20)}`);
      return { ...out, securityId, exchangeSegment };
    }

    // A contract named by its terms, resolved against the instrument master later.
    const symbol = typeof leg.symbol === "string" ? leg.symbol.trim().toUpperCase() : "";
    if (!SYMBOL_RE.test(symbol)) throw bad(`${at}send a securityId or a symbol`);
    const expiry = typeof leg.expiry === "string" ? leg.expiry.slice(0, 10) : "";
    if (!ISO_RE.test(expiry)) throw bad(`${at}expiry must be yyyy-mm-dd`);
    const optionType = leg.optionType;
    if (optionType !== "CE" && optionType !== "PE" && optionType !== "FUT") throw bad(`${at}optionType must be CE, PE or FUT`);
    const strike = optionType === "FUT" ? 0 : leg.strike;
    if (optionType !== "FUT" && (typeof strike !== "number" || !Number.isFinite(strike) || strike <= 0)) throw bad(`${at}strike must be a positive number`);
    const exchangeSegment = leg.exchangeSegment ?? segmentForSymbol(symbol);
    if (!MARGIN_SEGMENTS.has(exchangeSegment)) throw bad(`${at}unsupported exchangeSegment ${String(exchangeSegment).slice(0, 20)}`);
    return { ...out, contract: { symbol, expiry, strike, optionType }, exchangeSegment };
  });
}

/** Stable cache key: account + product + legs in request order. Never holds the token itself. */
export function marginCacheKey(clientId, legs) {
  const canon = legs.map((l) => [
    l.exchangeSegment, l.securityId ?? "", l.contract ? `${l.contract.symbol}|${l.contract.expiry}|${l.contract.strike}|${l.contract.optionType}` : "",
    l.transactionType, l.productType, l.lots ?? "", l.quantity ?? "", l.price, l.triggerPrice ?? "",
  ]);
  return createHash("sha256").update(JSON.stringify([String(clientId ?? ""), canon])).digest("hex");
}

/**
 * Resolve every leg's securityId and authoritative lot size, and its quantity in units.
 * deps: { getInstrumentIndex(), lookupInstrument(seg, id), resolveLotSize(seg, id) }.
 */
export async function resolveMarginLegs(legs, deps) {
  const out = [];
  for (const [i, leg] of legs.entries()) {
    const at = `Leg ${i + 1}: `;
    let securityId = leg.securityId;
    let instrument = null;
    if (!securityId) {
      const index = await deps.getInstrumentIndex();
      instrument = findContract(index, { ...leg.contract, exchangeSegment: leg.exchangeSegment });
      if (!instrument) {
        const c = leg.contract;
        throw new MarginCalcError(422, "CONTRACT_NOT_FOUND", `${at}${c.symbol} ${c.expiry} ${c.optionType === "FUT" ? "FUT" : `${c.strike} ${c.optionType}`} is not in the exchange instrument master`);
      }
      securityId = instrument.securityId;
    } else {
      instrument = await deps.lookupInstrument(leg.exchangeSegment, securityId);
    }
    let lotSize;
    try {
      lotSize = await deps.resolveLotSize(leg.exchangeSegment, securityId);
    } catch (e) {
      throw new MarginCalcError(422, "LOT_SIZE_UNRESOLVED", `${at}${e?.message ?? "lot size unknown"}`);
    }
    const quantity = leg.lots !== null ? leg.lots * lotSize : leg.quantity;
    if (quantity % lotSize !== 0) {
      throw new MarginCalcError(422, "QTY_NOT_LOT_MULTIPLE", `${at}quantity ${quantity} is not a multiple of the lot size ${lotSize}`);
    }
    out.push({
      securityId: String(securityId),
      exchangeSegment: leg.exchangeSegment,
      transactionType: leg.transactionType,
      productType: leg.productType,
      quantity,
      lotSize,
      price: leg.price,
      ...(leg.triggerPrice !== undefined ? { triggerPrice: leg.triggerPrice } : {}),
      tradingSymbol: instrument?.tradingSymbol || "",
    });
  }
  return out;
}

/**
 * Body for POST /v2/margincalculator/multi as the live API accepts it (checked 18 Dec 2026): the
 * client id at the top level and the legs under `scripList` (the published spec says `scripts`,
 * which the API rejects with DH-905 "scripList is required").
 */
export function buildMultiMarginRequest(clientId, bodies) {
  return { dhanClientId: String(clientId ?? ""), includePosition: false, includeOrders: false, scripList: bodies };
}

/** Dhan's margin calculator request body for one resolved leg (MarginRequest in the OpenAPI spec). */
export function buildMarginRequest(clientId, leg) {
  const body = {
    dhanClientId: String(clientId ?? ""),
    exchangeSegment: leg.exchangeSegment,
    transactionType: leg.transactionType,
    quantity: leg.quantity,
    productType: leg.productType,
    securityId: leg.securityId,
    price: leg.price,
  };
  if (leg.triggerPrice !== undefined) body.triggerPrice = leg.triggerPrice;
  return body;
}

const num = (v) => {
  const n = typeof v === "string" ? Number(v.replace(/,/g, "")) : Number(v);
  return Number.isFinite(n) ? n : null;
};
const round2 = (n) => Math.round(n * 100) / 100;
const unwrap = (raw) => (raw && typeof raw === "object" && raw.data && typeof raw.data === "object" && !Array.isArray(raw.data) ? raw.data : raw);

/** One /margincalculator answer → the per-leg row. Missing figures stay null (never 0). */
export function mapLegMargin(leg, raw) {
  const r = unwrap(raw) ?? {};
  return {
    securityId: leg.securityId,
    exchangeSegment: leg.exchangeSegment,
    tradingSymbol: leg.tradingSymbol,
    transactionType: leg.transactionType,
    quantity: leg.quantity,
    lotSize: leg.lotSize,
    span: num(r.spanMargin),
    exposure: num(r.exposureMargin),
    variable: num(r.variableMargin),
    total: num(r.totalMargin),
    available: num(r.availableBalance),
  };
}

const sumOf = (rows, key) => (rows.every((r) => r[key] !== null) ? round2(rows.reduce((s, r) => s + r[key], 0)) : null);

/**
 * The response body from the per-leg rows and, for a basket, the /multi answer (or null when that
 * call failed or did not run). `available` is the account balance Dhan reported with the first leg.
 */
export function combineMargins(perLeg, multiRaw, { asOf = Date.now(), basketError = null } = {}) {
  const perLegTotal = sumOf(perLeg, "total");
  const available = perLeg.find((r) => r.available !== null)?.available ?? null;
  const base = { source: "dhan", perLeg, perLegTotal, available, asOf };
  const m = multiRaw ? unwrap(multiRaw) : null;
  const multiTotal = m ? num(m.total_margin ?? m.totalMargin) : null;
  if (perLeg.length > 1 && m && multiTotal !== null) {
    const reported = num(m.hedge_benefit ?? m.hedgeBenefit);
    return {
      ...base,
      basis: "basket",
      label: BASKET_LABEL,
      hedgeBenefit: true,
      // Live Dhan answers hedgeBenefit: 0 even when the basket is far below the legs' sum (seen
      // 18 Dec 2026), so a zero or missing figure falls back to the measured difference.
      hedgeBenefitAmount: reported !== null && reported > 0 ? reported : perLegTotal !== null ? round2(Math.max(0, perLegTotal - multiTotal)) : null,
      span: num(m.span_margin ?? m.spanMargin),
      // The live /multi reply names it "exposure" (spec: exposure_margin).
      exposure: num(m.exposure_margin ?? m.exposureMargin ?? m.exposure),
      total: multiTotal,
    };
  }
  return {
    ...base,
    basis: perLeg.length > 1 ? "per-leg" : "single",
    label: perLeg.length > 1 ? PER_LEG_LABEL : SINGLE_LABEL,
    hedgeBenefit: false,
    hedgeBenefitAmount: null,
    span: sumOf(perLeg, "span"),
    exposure: sumOf(perLeg, "exposure"),
    total: perLegTotal,
    ...(basketError ? { basketError } : {}),
  };
}

/**
 * The endpoint's engine with its own queue and cache. `deps`:
 *   calculateMargin(creds, body), calculateMultiMargin(creds, body)      Dhan calls (server/brokers/dhan.mjs)
 *   getInstrumentIndex(), lookupInstrument(seg, id), resolveLotSize(seg, id)   instrumentLookup.mjs
 *   now()                                                                   clock (tests)
 */
export function createMarginCalculator(deps, { ttlMs = MARGIN_CACHE_TTL_MS, intervalMs = MARGIN_QUEUE_INTERVAL_MS, maxEntries = 256 } = {}) {
  const now = deps.now ?? (() => Date.now());
  const cache = createSessionCache({ maxEntries, now });
  const inflight = new Map();
  const queue = new RateQueue(intervalMs, {
    maxDepth: 120,
    maxWaitMs: 20_000,
    source: "Dhan margin",
    now,
    makeError: (message) => new MarginCalcError(429, "MARGIN_QUEUE_BUSY", message),
  });

  async function compute(creds, legs) {
    const resolved = await resolveMarginLegs(legs, deps);
    const bodies = resolved.map((l) => buildMarginRequest(creds.clientId, l));
    const rows = await Promise.all(bodies.map((b, i) => queue.schedule(() => deps.calculateMargin(creds, b)).then((raw) => mapLegMargin(resolved[i], raw))));
    let multi = null;
    let basketError = null;
    if (resolved.length > 1) {
      try {
        multi = await queue.schedule(() => deps.calculateMultiMargin(creds, buildMultiMarginRequest(creds.clientId, bodies)));
      } catch (e) {
        basketError = String(e?.message ?? e).slice(0, 200);
      }
    }
    return combineMargins(rows, multi, { asOf: now(), basketError });
  }

  return {
    /** Validated legs in, margin body out. `{ ...body, cached }`. */
    async calculate(creds, body) {
      const legs = validateMarginRequest(body);
      const key = marginCacheKey(creds?.clientId, legs);
      const hit = cache.get(key);
      if (hit) return { ...hit.value, cached: true };
      if (inflight.has(key)) return { ...(await inflight.get(key)), cached: true };
      const p = compute(creds, legs);
      inflight.set(key, p);
      try {
        const value = await p;
        cache.set(key, { value, expiresAt: now() + ttlMs });
        return { ...value, cached: false };
      } finally {
        inflight.delete(key);
      }
    },
    /** Test seam. */
    clear() {
      cache.clear();
      inflight.clear();
    },
  };
}
