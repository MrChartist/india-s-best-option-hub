import type { BacktestSettings } from "@/lib/backtest";

export interface BacktestPreset {
  id: string;
  label: string;
  description: string;
  patch: Partial<BacktestSettings>;
}

/** One-click starting points shown in the empty state. */
export const BACKTEST_PRESETS: readonly BacktestPreset[] = [
  {
    id: "weekly-strangle",
    label: "Weekly short strangle",
    description: "Sell 0.20Δ each side, 7 days out. Exit at +50% or −100%.",
    patch: { templateId: "short-strangle", series: "nearest", timing: "dte", dte: 7, weekdays: [], strikeMode: "delta", delta: 0.2, profitPct: 50, stopPct: 100, maxDaysHeld: null, exitDte: null },
  },
  {
    id: "monthly-condor",
    label: "Monthly iron condor",
    description: "0.16Δ shorts with wings, 30 days out. Exit at +50% or 7 DTE.",
    patch: { templateId: "iron-condor", series: "monthly", timing: "dte", dte: 30, weekdays: [], strikeMode: "delta", delta: 0.16, profitPct: 50, stopPct: 200, maxDaysHeld: null, exitDte: 7 },
  },
  {
    id: "weekly-roll",
    label: "Weekly roll",
    description: "Sell ATM ± 2, 5 days out. Exit at +50% or a day before expiry.",
    patch: { templateId: "short-strangle", series: "nearest", timing: "dte", dte: 5, weekdays: [], strikeMode: "atm", atmOffset: 2, profitPct: 50, stopPct: null, maxDaysHeld: null, exitDte: 1 },
  },
  {
    id: "monday-straddle",
    label: "Monday long straddle",
    description: "Buy ATM every Monday, nearest expiry. Hold 2 sessions.",
    patch: { templateId: "long-straddle", series: "nearest", timing: "weekday", dte: 1, weekdays: [1], strikeMode: "template", profitPct: 40, stopPct: 40, maxDaysHeld: 2, exitDte: null },
  },
];
