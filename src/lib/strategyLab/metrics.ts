/**
 * Strategy metrics for the adjust (before/after) and compare views. Every number comes from the
 * builder's own analyseStrategy pass (which uses @/lib/options), so a strategy reads the same here
 * as on the main stats panel. P&L already booked by an adjustment is added as a constant through
 * cashLegs, which keeps max profit/loss, breakevens and POP exact.
 */
import { marginFundsRequired } from "@/lib/options";
import { analyseStrategy, type AnalysisInput, type StrategyAnalysis } from "@/components/strategy/strategyAnalysis";
import type { BuilderLeg } from "@/components/strategy/strategyState";
import { cashLegs } from "./adjustments";

export interface StrategyMetrics {
  empty: boolean;
  /** Net premium: + credit received, − debit paid. */
  netCredit: number;
  maxProfit: number;
  maxLoss: number;
  unlimitedProfit: boolean;
  unlimitedLoss: boolean;
  breakevens: number[];
  /** 0..1, NaN when it cannot be computed. */
  pop: number;
  riskReward: number | null;
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  /** Approx. funds required (SPAN-style estimate, net debit included). */
  margin: number;
  /** P&L booked when the adjustment closed legs (0 for a plain strategy). */
  booked: number;
}

export type MetricsInput = Omit<AnalysisInput, "legs">;

export function metricsFromAnalysis(a: StrategyAnalysis, booked = 0, withCash?: StrategyAnalysis): StrategyMetrics {
  const o = withCash ?? a;
  return {
    empty: a.empty,
    netCredit: a.empty ? 0 : a.net.type === "CREDIT" ? Math.abs(a.net.net) : -Math.abs(a.net.net),
    maxProfit: o.unlimitedProfit ? Infinity : o.maxProfit,
    maxLoss: o.unlimitedLoss ? -Infinity : o.maxLoss,
    unlimitedProfit: o.unlimitedProfit,
    unlimitedLoss: o.unlimitedLoss,
    breakevens: o.breakevens,
    pop: o.pop,
    riskReward: o.riskReward,
    delta: a.netGreeks.delta,
    gamma: a.netGreeks.gamma,
    theta: a.netGreeks.theta,
    vega: a.netGreeks.vega,
    margin: a.empty ? 0 : marginFundsRequired(a.margin),
    booked,
  };
}

/** Metrics for a set of legs, with `booked` cash folded into the payoff-based numbers. */
export function strategyMetrics(legs: BuilderLeg[], input: MetricsInput, booked = 0): StrategyMetrics {
  const a = analyseStrategy({ ...input, legs });
  if (a.empty || Math.abs(booked) < 0.005) return metricsFromAnalysis(a, booked);
  const cash = cashLegs(booked, legs[0]?.symbol ?? "", a.frontExpiry).map((l, i) => ({ ...l, id: `cash-${i}`, enabled: true }));
  const withCash = analyseStrategy({ ...input, legs: [...legs, ...cash] });
  return metricsFromAnalysis(a, booked, withCash);
}

// ───────────────────────────── Rows, deltas and "best" ─────────────────────────────

export type MetricKey = "netCredit" | "maxProfit" | "maxLoss" | "riskReward" | "pop" | "breakevens" | "delta" | "gamma" | "theta" | "vega" | "margin";

/** Which way is better for a metric; "none" for numbers that are a matter of view (Greeks, breakevens). */
export type Better = "higher" | "lower" | "none";

export interface MetricRow {
  key: MetricKey;
  label: string;
  better: Better;
  /** Short help text. */
  help?: string;
}

export const METRIC_ROWS: readonly MetricRow[] = [
  { key: "netCredit", label: "Net credit", better: "higher", help: "Premium received (+) or paid (−) to open." },
  { key: "maxProfit", label: "Max profit", better: "higher" },
  { key: "maxLoss", label: "Max loss", better: "higher", help: "Closer to zero is better." },
  { key: "riskReward", label: "Reward : risk", better: "higher" },
  { key: "pop", label: "Prob. of profit", better: "higher", help: "Lognormal model at the current IV, not a forecast." },
  { key: "breakevens", label: "Breakevens", better: "none" },
  { key: "delta", label: "Delta", better: "none" },
  { key: "gamma", label: "Gamma", better: "none" },
  { key: "theta", label: "Theta / day", better: "none" },
  { key: "vega", label: "Vega / IV pt", better: "none" },
  { key: "margin", label: "Margin (approx.)", better: "lower" },
] as const;

/** A comparable number for a metric (unlimited profit = +∞, unlimited loss = −∞), or NaN. */
export function metricValue(m: StrategyMetrics, key: MetricKey): number {
  if (m.empty) return NaN;
  switch (key) {
    case "breakevens":
      return NaN;
    case "riskReward":
      return m.riskReward ?? NaN;
    default: {
      const v = m[key];
      return typeof v === "number" ? v : NaN;
    }
  }
}

/**
 * Indexes of the best strategy for a metric. Empty when the metric has no better direction, when
 * fewer than two strategies have a value, or when every value is the same (nothing stands out).
 * Ties for best are all returned.
 */
export function bestIndexes(values: number[], better: Better): number[] {
  if (better === "none") return [];
  const valid = values.map((v, i) => ({ v, i })).filter(({ v }) => !Number.isNaN(v));
  if (valid.length < 2) return [];
  const pick = better === "higher" ? Math.max(...valid.map((x) => x.v)) : Math.min(...valid.map((x) => x.v));
  if (valid.every(({ v }) => v === pick)) return [];
  const eps = Number.isFinite(pick) ? Math.max(1e-9, Math.abs(pick) * 1e-9) : 0;
  return valid.filter(({ v }) => (Number.isFinite(pick) ? Math.abs(v - pick) <= eps : v === pick)).map(({ i }) => i);
}

export interface CompareRow extends MetricRow {
  values: number[];
  best: number[];
}

/** One row per metric with the best value(s) marked. */
export function compareMetrics(list: StrategyMetrics[]): CompareRow[] {
  return METRIC_ROWS.map((row) => {
    const values = list.map((m) => metricValue(m, row.key));
    return { ...row, values, best: bestIndexes(values, row.better) };
  });
}

export type DeltaTone = "better" | "worse" | "neutral";

/** Change after − before and whether it is an improvement. Infinite or missing values give NaN. */
export function metricDelta(before: StrategyMetrics, after: StrategyMetrics, row: MetricRow): { change: number; tone: DeltaTone } {
  const a = metricValue(before, row.key);
  const b = metricValue(after, row.key);
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    // From unlimited to capped (or back) is still a clear direction.
    if (row.better !== "none" && !Number.isNaN(a) && !Number.isNaN(b) && a !== b) {
      const up = b > a;
      return { change: NaN, tone: (row.better === "higher") === up ? "better" : "worse" };
    }
    return { change: NaN, tone: "neutral" };
  }
  const change = b - a;
  if (row.better === "none" || Math.abs(change) < 1e-9) return { change, tone: "neutral" };
  return { change, tone: (row.better === "higher") === change > 0 ? "better" : "worse" };
}
