/**
 * SPAN-style margin ESTIMATE (not the exchange's SPAN file).
 *
 * 16 scenarios: price moves of 0, ±1/3, ±2/3 and ±1 × the price scan range (index 9%, stock
 * 13.5% of spot, or 3.5σ over two days if larger; calibrated to Dhan's calculator), each with
 * volatility up and down (14), plus two extreme moves of ±2 × the scan range counted at 35%.
 * Exposure margin: 2% (index) / 3.5% (stock) of short-option and futures notional.
 * Expiry-day ELM: an extra 2% of notional on short index options expiring today (SEBI, Nov 2024).
 * Defined-risk structures are capped at their max loss; long-only positions need the premium only.
 *
 * Two totals:
 *  - `total`: span + exposure + ELM + gross premium paid (the legacy figure, kept for compatibility).
 *  - `fundsRequired`: span + exposure + ELM + max(0, premiumPaid − premiumReceived). Brokers credit
 *    the premium received on short legs against the premium paid on long legs, so a debit spread
 *    blocks only its net debit, not the gross cost of its long leg. Use this for return-on-capital.
 */
import { black76Price, forwardFromSpot } from "./blackScholes";
import { getContractSpec } from "./instruments";
import { getMarketParams } from "./marketParams";
import { maxProfitLoss } from "./payoff";
import { istDateString, timeToExpiryYears } from "./time";
import type { Leg } from "./types";
import { isLegEnabled, sideSign } from "./types";

export interface MarginEstimate {
  span: number;
  exposure: number;
  elmExpiryDay: number;
  premiumReceived: number;
  /** Gross premium paid on long legs (rupees). Always set by estimateMargin. */
  premiumPaid?: number;
  /** span + exposure + elmExpiryDay + gross premiumPaid (legacy total). */
  total: number;
  /**
   * Cash a broker blocks: span + exposure + elmExpiryDay + max(0, premiumPaid − premiumReceived).
   * Always set by estimateMargin; optional only so hand-built estimates stay valid.
   */
  fundsRequired?: number;
  hedgeBenefit: number;
  nakedTotal: number;
  definedRisk: boolean;
  method: "scenario-approx" | "defined-risk" | "long-only";
  isEstimate: true;
}

export interface MarginOptions {
  spot: number;
  now?: Date;
  /** Fallback vol (decimal) for legs without iv. */
  sigma?: number;
  /** Price scan range as a fraction of spot (default: index 9%, stock 13.5%, or 3.5σ over two days if larger). */
  priceScanPct?: number;
  /** Volatility scan in absolute decimal vol (default 0.04 = 4 vol points). */
  volScan?: number;
}

/** A margin estimate from estimateMargin: premiumPaid and fundsRequired are always present. */
export type FundedMarginEstimate = MarginEstimate & { premiumPaid: number; fundsRequired: number };

/** Funds required for an estimate, falling back to `total` for hand-built estimates without it. */
export function marginFundsRequired(m: MarginEstimate | null | undefined): number {
  if (!m) return 0;
  return typeof m.fundsRequired === "number" && Number.isFinite(m.fundsRequired) ? m.fundsRequired : m.total;
}

const SCENARIOS: Array<{ move: number; vol: 1 | -1 | 0; weight: number }> = [
  ...[0, 1 / 3, -1 / 3, 2 / 3, -2 / 3, 1, -1].flatMap((m) => [
    { move: m, vol: 1 as const, weight: 1 },
    { move: m, vol: -1 as const, weight: 1 },
  ]),
  { move: 2, vol: 0, weight: 0.35 },
  { move: -2, vol: 0, weight: 0.35 },
];

function qty(l: Leg): number {
  return (Number(l.lots) || 0) * (Number(l.lotSize) || 0);
}

function emptyEstimate(): FundedMarginEstimate {
  return { span: 0, exposure: 0, elmExpiryDay: 0, premiumReceived: 0, premiumPaid: 0, total: 0, fundsRequired: 0, hedgeBenefit: 0, nakedTotal: 0, definedRisk: false, method: "scenario-approx", isEstimate: true };
}

/**
 * Price scan range floors (fraction of spot). Calibrated against Dhan's margin calculator (NSE
 * SPAN + exposure) on 18 Dec 2026: one short ATM lot needed ₹1,80,392 on NIFTY, ₹2,06,038 on
 * BANKNIFTY and ₹1,00,027 on RELIANCE, which an index scan of 9% and a stock scan of 13.5%
 * reproduce within a few per cent. The old 6% / 12% floors put the index estimate about 30% low.
 */
export const INDEX_PSR_FLOOR = 0.09;
export const STOCK_PSR_FLOOR = 0.135;

function isIndexLegs(legs: Leg[]): boolean {
  const s = getContractSpec(legs[0]?.symbol ?? "");
  return s ? s.kind === "INDEX" : true;
}

function estimateCore(legs: Leg[], o: MarginOptions): Omit<FundedMarginEstimate, "hedgeBenefit" | "nakedTotal"> {
  const now = o.now ?? new Date();
  const spot = o.spot;
  const { r } = getMarketParams();
  const index = isIndexLegs(legs);
  const baseSigma = o.sigma && o.sigma > 0 ? o.sigma : 0.15;
  const psr =
    o.priceScanPct && o.priceScanPct > 0 ? o.priceScanPct : Math.max(index ? INDEX_PSR_FLOOR : STOCK_PSR_FLOOR, 3.5 * baseSigma * Math.sqrt(2 / 252));
  const volScan = o.volScan && o.volScan > 0 ? o.volScan : 0.04;
  const exposurePct = index ? 0.02 : 0.035;
  const today = istDateString(now);

  let premiumReceived = 0;
  let premiumPaid = 0;
  let exposure = 0;
  let elm = 0;
  let hasShortOrFut = false;
  for (const l of legs) {
    const n = qty(l);
    if (l.type === "FUT") {
      hasShortOrFut = true;
      exposure += exposurePct * spot * n;
      continue;
    }
    if (l.side === "SELL") {
      hasShortOrFut = true;
      premiumReceived += (Number(l.premium) || 0) * n;
      exposure += exposurePct * spot * n;
      if (index && l.expiry === today) elm += 0.02 * spot * n;
    } else {
      premiumPaid += (Number(l.premium) || 0) * n;
    }
  }

  if (!hasShortOrFut) {
    return {
      span: 0,
      exposure: 0,
      elmExpiryDay: 0,
      premiumReceived: 0,
      premiumPaid,
      total: premiumPaid,
      fundsRequired: premiumPaid,
      definedRisk: true,
      method: "long-only",
      isEstimate: true,
    };
  }

  const legT = legs.map((l) => timeToExpiryYears(l.expiry, now));
  const valueAt = (S: number, dVol: number) => {
    let v = 0;
    legs.forEach((l, i) => {
      const T = legT[i];
      const F = T > 0 ? forwardFromSpot(S, T, r, 0) : S;
      const px =
        l.type === "FUT"
          ? F
          : black76Price({ F, K: l.strike, T: T > 0 ? T : 0, r, sigma: Math.max((l.iv && l.iv > 0 ? l.iv : baseSigma) + dVol, 0.01), type: l.type });
      v += sideSign(l.side) * px * qty(l);
    });
    return v;
  };
  const base = valueAt(spot, 0);
  let worst = 0;
  for (const sc of SCENARIOS) {
    const loss = (base - valueAt(spot * (1 + sc.move * psr), sc.vol * volScan)) * sc.weight;
    if (loss > worst) worst = loss;
  }

  const pl = maxProfitLoss(legs);
  const hasFut = legs.some((l) => l.type === "FUT");
  // maxProfitLoss values every leg at intrinsic as if all expired together. With mixed expiries a
  // far short leg is naked once the near long leg expires, so the expiry max loss is no cap there.
  const singleExpiry = new Set(legs.filter((l) => l.type !== "FUT").map((l) => l.expiry)).size <= 1;
  const definedRisk = singleExpiry && !hasFut && !pl.unlimitedLoss && Number.isFinite(pl.maxLoss);
  let span = worst;
  let method: MarginEstimate["method"] = "scenario-approx";
  if (definedRisk) {
    // A hedged structure can never lose more than its expiry max loss. For a debit structure
    // part of that loss is the net debit, which is already collected below as premiumPaid
    // (SPAN's net-option-value credit), so only the remainder needs to be blocked as span.
    const netDebit = Math.max(0, premiumPaid - premiumReceived);
    const cap = Math.max(0, Math.abs(pl.maxLoss) - netDebit);
    if (cap < span) span = cap;
    method = "defined-risk";
  }
  const total = span + exposure + elm + premiumPaid;
  const fundsRequired = span + exposure + elm + Math.max(0, premiumPaid - premiumReceived);
  return { span, exposure, elmExpiryDay: elm, premiumReceived, premiumPaid, total, fundsRequired, definedRisk, method, isEstimate: true };
}

/** SPAN-style margin estimate with hedge benefit versus margining every leg on its own. */
export function estimateMargin(legs: Leg[], o: MarginOptions): FundedMarginEstimate {
  const act = (Array.isArray(legs) ? legs : []).filter((l) => l && isLegEnabled(l) && qty(l) > 0);
  if (act.length === 0 || !o || !(o.spot > 0)) return emptyEstimate();
  const core = estimateCore(act, o);
  const nakedTotal = act.length === 1 ? core.total : act.reduce((s, l) => s + estimateCore([l], o).total, 0);
  return { ...core, nakedTotal, hedgeBenefit: Math.max(0, nakedTotal - core.total) };
}

// ── Exact margin from the broker (Dhan's margin calculator via the proxy's read-only margin-calc) ──

/** One leg as the proxy's margin-calc endpoint takes it: named by its terms, in whole lots. */
export interface BrokerMarginLegRequest {
  symbol: string;
  expiry: string;
  strike: number;
  optionType: "CE" | "PE" | "FUT";
  transactionType: "BUY" | "SELL";
  lots: number;
  price: number;
}

export interface BrokerMarginRequest {
  legs: BrokerMarginLegRequest[];
  productType?: "MARGIN" | "INTRADAY";
}

export interface BrokerMarginLeg {
  securityId: string;
  exchangeSegment: string;
  tradingSymbol: string;
  transactionType: "BUY" | "SELL";
  quantity: number;
  lotSize: number;
  span: number | null;
  exposure: number | null;
  variable: number | null;
  total: number | null;
  available: number | null;
}

/**
 * The proxy's margin-calc answer. `basis`: "basket" = Dhan's multi-order calculator with hedge
 * benefit; "per-leg" = legs summed, no hedge benefit (label says so); "single" = one leg.
 * Figures Dhan did not report are null, never 0.
 */
export interface BrokerMarginQuote {
  source: "dhan";
  basis: "basket" | "per-leg" | "single";
  label: string;
  span: number | null;
  exposure: number | null;
  total: number | null;
  available: number | null;
  hedgeBenefit: boolean;
  hedgeBenefitAmount: number | null;
  perLeg: BrokerMarginLeg[];
  perLegTotal: number | null;
  asOf: number;
  cached?: boolean;
  basketError?: string;
}

/**
 * Build the margin-calc request for the enabled legs, or null when it cannot be asked for exactly
 * (no legs, a fractional lot count, a missing expiry or a non-positive strike).
 */
export function brokerMarginRequest(legs: Leg[], productType: BrokerMarginRequest["productType"] = "MARGIN"): BrokerMarginRequest | null {
  const act = (Array.isArray(legs) ? legs : []).filter((l) => l && isLegEnabled(l) && Number(l.lots) > 0);
  if (act.length === 0 || act.length > 20) return null;
  const out: BrokerMarginLegRequest[] = [];
  for (const l of act) {
    const lots = Number(l.lots);
    if (!Number.isInteger(lots)) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(l.expiry ?? "").slice(0, 10))) return null;
    if (l.type !== "FUT" && !(l.strike > 0)) return null;
    const price = Number(l.premium);
    out.push({
      symbol: String(l.symbol ?? "").toUpperCase(),
      expiry: String(l.expiry).slice(0, 10),
      strike: l.type === "FUT" ? 0 : l.strike,
      optionType: l.type,
      transactionType: l.side === "SELL" ? "SELL" : "BUY",
      lots,
      price: Number.isFinite(price) && price > 0 ? Math.round(price * 100) / 100 : 0,
    });
  }
  return { legs: out, productType };
}

/** Stable key for a request (client-side cache and debounce identity). */
export function brokerMarginKey(req: BrokerMarginRequest | null): string {
  return req ? JSON.stringify(req) : "";
}

/**
 * The estimate figure that is like-for-like with the broker's: legs margined one by one (per-leg)
 * compare with the naked total; a basket or single leg compares with funds required.
 */
export function comparableEstimate(m: MarginEstimate | null | undefined, quote: Pick<BrokerMarginQuote, "basis">): number {
  if (!m) return 0;
  return quote.basis === "per-leg" ? m.nakedTotal : marginFundsRequired(m);
}

/** |estimate − broker| as a fraction of the broker figure; null when either is missing. */
export function marginGapPct(estimate: number, broker: number | null | undefined): number | null {
  if (!(typeof broker === "number" && broker > 0) || !Number.isFinite(estimate)) return null;
  return Math.abs(estimate - broker) / broker;
}

/** Show the "differs by N%" hint above this gap. */
export const MARGIN_GAP_HINT = 0.1;
