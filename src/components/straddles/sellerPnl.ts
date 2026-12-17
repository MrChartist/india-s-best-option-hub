import type { PremiumSummary } from "@/lib/straddles";

export interface SellerPnl {
  /** Open premium − premium now, ₹ per unit. Positive when the premium fell (the seller is ahead). */
  pnl: number;
  /** The same as a percent of the opening premium. */
  pnlPct: number;
  /** Opening combined premium, ₹ per unit (NaN without history). */
  open: number;
}

/**
 * Short-pair P&L since the first snapshot, on the same prices as the header's premium (the
 * combined CE + PE at each snapshot). A seller collects the opening premium and buys it back at the
 * current one, so the sign is the opposite of the premium's change: a falling premium is a profit.
 */
export function sellerPnlSinceOpen(summary: Pick<PremiumSummary, "open" | "last">): SellerPnl {
  const open = summary.open?.straddle ?? NaN;
  const now = summary.last?.straddle ?? NaN;
  if (!Number.isFinite(open) || !Number.isFinite(now)) return { pnl: NaN, pnlPct: NaN, open };
  const pnl = open - now;
  return { pnl, pnlPct: open > 0 ? (pnl / open) * 100 : NaN, open };
}
