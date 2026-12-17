/**
 * Pure selectors behind the compact widgets. Each reuses an existing calculation (findATMStrike,
 * classifyBuildup, unrealisedPnl) and only shapes it for a small tile.
 */
import type { FnOStockData } from "@/lib/marketApi";
import type { OptionData } from "@/lib/mockData";
import { classifyBuildup, findATMStrike, type Buildup } from "@/lib/options";

const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Rows within `each` strikes of ATM (ATM included), ascending by strike. */
export function strikesAroundAtm(chain: readonly OptionData[], spot: number, each: number): { rows: OptionData[]; atm: number } {
  const sorted = [...chain].sort((a, b) => a.strikePrice - b.strikePrice);
  if (sorted.length === 0 || !(spot > 0)) return { rows: [], atm: NaN };
  const atm = findATMStrike(sorted, spot);
  const i = Math.max(0, sorted.findIndex((r) => r.strikePrice === atm));
  return { rows: sorted.slice(Math.max(0, i - each), i + each + 1), atm };
}

export type BuildupCounts = Record<Exclude<Buildup, "NEUTRAL">, number>;

/** Stocks per build-up from today's price and OI change. Stocks missing either are skipped. */
export function countBuildups(stocks: readonly FnOStockData[]): { counts: BuildupCounts; classified: number } {
  const counts: BuildupCounts = { LONG_BUILDUP: 0, SHORT_BUILDUP: 0, SHORT_COVERING: 0, LONG_UNWINDING: 0 };
  let classified = 0;
  for (const s of stocks) {
    if (!fin(s.changePercent) || !fin(s.oiChange)) continue;
    const b = classifyBuildup(s.changePercent, s.oiChange);
    if (b === "NEUTRAL") continue;
    counts[b] += 1;
    classified += 1;
  }
  return { counts, classified };
}

/** Top `n` stocks by OI added (largest first) or shed (most negative first). */
export function topByOiChange(stocks: readonly FnOStockData[], side: "added" | "shed", n: number): FnOStockData[] {
  return stocks
    .filter((s) => fin(s.oiChange) && (side === "added" ? s.oiChange > 0 : s.oiChange < 0))
    .sort((a, b) => (side === "added" ? (b.oiChange as number) - (a.oiChange as number) : (a.oiChange as number) - (b.oiChange as number)))
    .slice(0, n);
}
