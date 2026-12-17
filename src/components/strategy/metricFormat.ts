import { DASH, MINUS, formatINR, formatNumberIN, formatPct, formatStrike } from "@/lib/options";
import { metricValue, type MetricKey, type StrategyMetrics } from "@/lib/strategyLab/metrics";

/** Display text for one metric of one strategy. */
export function formatMetric(m: StrategyMetrics, key: MetricKey): string {
  if (m.empty) return DASH;
  switch (key) {
    case "netCredit":
      return `${m.netCredit >= 0 ? "Cr " : "Dr "}${formatINR(Math.abs(m.netCredit), { decimals: 0 })}`;
    case "maxProfit":
      return m.unlimitedProfit ? "Unlimited" : formatINR(m.maxProfit, { decimals: 0 });
    case "maxLoss":
      return m.unlimitedLoss ? "Unlimited" : formatINR(m.maxLoss, { decimals: 0 });
    case "riskReward":
      return m.riskReward === null ? DASH : `${formatNumberIN(m.riskReward, 2)} : 1`;
    case "pop":
      return Number.isFinite(m.pop) ? formatPct(m.pop * 100, { decimals: 1 }) : DASH;
    case "breakevens":
      return m.breakevens.length ? m.breakevens.map((b) => formatStrike(Math.round(b))).join(", ") : "None";
    case "delta":
      return formatNumberIN(m.delta, 1);
    case "gamma":
      return formatNumberIN(m.gamma, 3);
    case "theta":
      return formatINR(m.theta, { decimals: 0 });
    case "vega":
      return formatINR(m.vega, { decimals: 0 });
    case "margin":
      return formatINR(m.margin, { decimals: 0 });
  }
}

/** Signed change text for the before/after table ("+₹1,200", "−3.1 pts"), or DASH. */
export function formatChange(key: MetricKey, before: StrategyMetrics, after: StrategyMetrics): string {
  const a = metricValue(before, key);
  const b = metricValue(after, key);
  if (key === "breakevens") return before.breakevens.join() === after.breakevens.join() ? "Same" : "Moved";
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    if (a === b || Number.isNaN(a) || Number.isNaN(b)) return DASH;
    return Number.isFinite(b) ? "Now capped" : "Now unlimited";
  }
  const d = b - a;
  if (Math.abs(d) < 1e-9) return "Same";
  const sign = d > 0 ? "+" : MINUS;
  switch (key) {
    case "pop":
      return `${sign}${formatNumberIN(Math.abs(d) * 100, 1)} pts`;
    case "riskReward":
      return `${sign}${formatNumberIN(Math.abs(d), 2)}`;
    case "delta":
      return `${sign}${formatNumberIN(Math.abs(d), 1)}`;
    case "gamma":
      return `${sign}${formatNumberIN(Math.abs(d), 3)}`;
    default:
      return `${sign}${formatINR(Math.abs(d), { decimals: 0 })}`;
  }
}
