import type { TickerQuote } from "@/components/MarketTicker";

/** NIFTY, BANKNIFTY and the rest as toolbar quotes, each opening its option chain. */
export function indexQuotes(indices: readonly { symbol: string; ltp: number; changePercent: number }[]): TickerQuote[] {
  return indices.slice(0, 4).map((i) => ({ key: i.symbol, label: i.symbol, value: i.ltp, changePct: i.changePercent, to: `/option-chain?symbol=${encodeURIComponent(i.symbol)}` }));
}

/** India VIX as a quote, or nothing when there is no reading. */
export function vixQuote(vix: { value: number; changePercent: number } | null | undefined): TickerQuote[] {
  return vix ? [{ key: "VIX", label: "VIX", value: vix.value, changePct: vix.changePercent, to: "/volatility", invert: true }] : [];
}
