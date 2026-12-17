/**
 * Ranking. The core is the optimizer's own utility, w · ROI_norm + (1 − w) · POP, with ROI read as
 * max profit ÷ funds required and normalised by the optimizer's roiNormaliser. The rule's fit (how
 * well the family suits the regime) and a small theta term are blended in:
 *
 *   score = 0.55 · utility + 0.40 · fit + 0.05 · thetaEdge
 *
 * thetaEdge (−1..1) rewards positive daily theta relative to the maximum loss. Ideas whose funds
 * required exceed the max-margin setting are set aside, not ranked.
 */
import { roiNormaliser, utility } from "@/lib/optimizer";
import type { Idea, RankedIdea } from "./types";

export const RANK_WEIGHTS = { utility: 0.55, fit: 0.4, theta: 0.05 } as const;
/** Return-vs-chance balance passed to the optimizer's utility (0.5 = even). */
export const UTILITY_W = 0.5;
export const TOP_IDEAS = 5;

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

/** Daily theta as a share of the worst case, scaled to −1..1 (±5% of max loss per day saturates). */
export function thetaEdge(i: Pick<Idea, "thetaPerDay" | "maxLoss" | "margin">): number {
  if (!Number.isFinite(i.thetaPerDay)) return 0;
  const base = Number.isFinite(i.maxLoss) && i.maxLoss < 0 ? Math.abs(i.maxLoss) : i.margin > 0 ? i.margin : NaN;
  if (!(base > 0)) return 0;
  return clamp((i.thetaPerDay / base) * 20, -1, 1);
}

export interface RankOptions {
  /** Rupees; ideas needing more funds are set aside. Null or ≤ 0 = no cap. */
  maxMargin?: number | null;
  limit?: number;
}

export interface RankOutput {
  ranked: RankedIdea[];
  overBudget: Idea[];
}

export function rankIdeas(ideas: Idea[], opts: RankOptions = {}): RankOutput {
  const cap = opts.maxMargin && opts.maxMargin > 0 ? opts.maxMargin : Infinity;
  const overBudget: Idea[] = [];
  const eligible: Idea[] = [];
  for (const i of ideas) {
    if (!(i.margin > 0) || i.margin > cap) overBudget.push(i);
    else eligible.push(i);
  }
  const rois = eligible.map((i) => ({ roi: i.returnOnMargin ?? NaN }));
  const norm = roiNormaliser(rois);
  const ranked = eligible
    .map((i): RankedIdea => {
      // Unlimited profit has no finite ROI: count it as middling rather than best or worst.
      const roiNorm = i.returnOnMargin !== null && Number.isFinite(i.returnOnMargin) ? norm(i.returnOnMargin) : 0.5;
      const u = utility(roiNorm, i.pop, UTILITY_W);
      const score = RANK_WEIGHTS.utility * u + RANK_WEIGHTS.fit * i.fit + RANK_WEIGHTS.theta * thetaEdge(i);
      return { ...i, utility: u, score, rank: 0 };
    })
    .sort((a, b) => b.score - a.score || b.pop - a.pop || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, opts.limit ?? TOP_IDEAS);
  ranked.forEach((r, idx) => (r.rank = idx + 1));
  return { ranked, overBudget };
}
