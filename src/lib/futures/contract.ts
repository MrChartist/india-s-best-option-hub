/**
 * Lot size, contract value and an APPROXIMATE initial margin for a futures contract.
 *
 * No exchange SPAN file is available to the app, so margin is an estimate: the price scan range
 * plus exposure margin that the app's SPAN-style estimator uses by default (src/lib/options/margin.ts):
 * index 6% + 2% = 8%, stock 12% + 3.5% = 15.5% of contract value. Real SPAN margins vary daily and
 * by stock (often higher for volatile names); always label the figure "approx.".
 */
import { getLotSize, isIndexSymbol } from "@/lib/options";

const fin = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

export const APPROX_MARGIN_PCT = { index: 8, stock: 15.5 } as const;

export function approxMarginPct(symbol: string): number {
  return isIndexSymbol(symbol) ? APPROX_MARGIN_PCT.index : APPROX_MARGIN_PCT.stock;
}

export interface ContractDetail {
  label: string;
  expiry: string;
  price: number | null;
  lotSize: number | null;
  /** price × lot size, rupees. */
  contractValue: number | null;
  marginPct: number;
  /** contractValue × marginPct, rupees (approx.). */
  approxMargin: number | null;
}

export function contractValue(price: number | null | undefined, lot: number | null | undefined): number | null {
  if (!fin(price) || !fin(lot) || price <= 0 || lot <= 0) return null;
  return Math.round(price * lot * 100) / 100;
}

export function contractDetails(
  symbol: string,
  series: ReadonlyArray<{ label: string; expiry: string; price: number | null }>,
  /** Lot size from the NSE lot-size file, used only when the app's contract table has none. */
  fallbackLot?: number | null,
): ContractDetail[] {
  const pct = approxMarginPct(symbol);
  return series.map((s) => {
    const lot = getLotSize(symbol, s.expiry) ?? (fin(fallbackLot) && fallbackLot > 0 ? fallbackLot : null);
    const value = contractValue(s.price, lot);
    return {
      label: s.label,
      expiry: s.expiry,
      price: fin(s.price) ? s.price : null,
      lotSize: lot,
      contractValue: value,
      marginPct: pct,
      approxMargin: value === null ? null : Math.round((value * pct) / 100),
    };
  });
}

/** Parse the proxy's /api/x/lot-sizes payload into symbol → current lot size. */
export function parseLotSizes(data: unknown): Map<string, number> {
  const out = new Map<string, number>();
  if (!Array.isArray(data)) return out;
  for (const d of data) {
    if (!d || typeof d !== "object") continue;
    const r = d as Record<string, unknown>;
    if (typeof r.symbol === "string" && fin(r.lotSize) && r.lotSize > 0) out.set(r.symbol.toUpperCase(), r.lotSize);
  }
  return out;
}
