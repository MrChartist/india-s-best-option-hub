/**
 * Optimizer: re-rank the top results with Dhan's exact margin.
 *
 * Ranking runs on the SPAN-style estimate (thousands of candidates, no network). Afterwards the top
 * 10 are priced by Dhan's margin calculator; each one's funds required, capital and return are
 * replaced with Dhan's total and the ten are ranked again with the same utility (ROI normalised over
 * the whole feasible set, so the scale does not change, plus the Neutral-view boost). Results Dhan
 * could not price keep their estimate. Pure: the fetching lives in the page's hook.
 */
import { brokerMarginRequest, type BrokerMarginQuote, type BrokerMarginRequest } from "@/lib/options";
import { NEUTRAL_VIEW_BOOST, matchesView } from "./insights";
import type { Sentiment } from "./preview";
import { roiNormaliser, toLegs, utility } from "./score";
import type { RankedCandidate, ScoredCandidate } from "./types";

/** How many of the top results get Dhan's margin. */
export const BROKER_MARGIN_TOP_N = 10;

/** The margin-calc request for one result at its sized lot count. */
export function candidateMarginRequest(c: RankedCandidate, symbol: string): BrokerMarginRequest | null {
  return brokerMarginRequest(toLegs(c, c.lots, symbol, c.lotSize));
}

export interface RerankOptions {
  w: number;
  view?: Sentiment | null;
  budget?: number;
}

/**
 * Apply Dhan quotes (by result id) to `top` and rank those results again. `all` is the full scored
 * set the ROI normaliser was built from. Returns `top` unchanged (same order, same objects) when no
 * quote applies.
 */
export function rerankWithBrokerMargin(
  top: RankedCandidate[],
  all: Array<Pick<ScoredCandidate, "roi">>,
  quotes: Record<string, BrokerMarginQuote | undefined>,
  opts: RerankOptions,
): RankedCandidate[] {
  const usable = (q: BrokerMarginQuote | undefined): q is BrokerMarginQuote & { total: number } => !!q && typeof q.total === "number" && q.total > 0;
  if (!top.some((c) => usable(quotes[c.id]))) return top;
  const norm = roiNormaliser(all);
  const view = opts.view ?? null;
  const out = top.map((c) => {
    const q = quotes[c.id];
    if (!usable(q)) return { ...c, estimateRank: c.rank };
    const roi = c.netProfit / q.total;
    const roiNorm = norm(roi);
    const fits = matchesView(c, view);
    const boost = view === "neutral" && fits ? NEUTRAL_VIEW_BOOST : 0;
    return {
      ...c,
      fundsRequired: q.total,
      capital: q.total,
      roi,
      roiNorm,
      utility: utility(roiNorm, c.pop, opts.w) + boost,
      estimateRank: c.rank,
      brokerMargin: {
        total: q.total,
        basis: q.basis,
        label: q.label,
        estimateFunds: c.fundsRequired,
        overBudget: typeof opts.budget === "number" && opts.budget > 0 && q.total > opts.budget,
      },
    };
  });
  out.sort((a, b) => b.utility - a.utility || b.roi - a.roi || b.pop - a.pop || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  // Ranks stay within the slots the ten already held (1..10 on the Top picks tab).
  const slots = top.map((c) => c.rank).sort((a, b) => a - b);
  return out.map((c, i) => ({ ...c, rank: slots[i] }));
}
