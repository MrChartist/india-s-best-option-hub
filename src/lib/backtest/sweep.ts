/**
 * Parameter sweep for the EOD backtester: run the same rules over a grid of two parameters (for
 * example entry DTE × profit target) on one dataset and keep each cell's headline numbers.
 *
 * Every cell is an ordinary backtest on the same data, so the grid is in-sample: the best cell is the
 * one that fitted this history best, not a forecast. The UI says so next to the heatmap.
 */
import { runBacktestSync } from "./engine";
import { generateSampleDataset } from "./sampleData";
import type { BacktestConfig, BacktestData, BacktestProgress, DatasetSource, StrikeMode } from "./types";

export const SWEEP_PARAMS = ["dte", "profitPct", "stopPct", "exitDte", "maxDaysHeld", "delta", "atmOffset", "premium"] as const;
export type SweepParam = (typeof SWEEP_PARAMS)[number];

interface ParamSpec {
  label: string;
  /** Short unit shown after values. */
  unit: string;
  min: number;
  max: number;
  /** "Off" (null) is a valid value. */
  nullable: boolean;
  integer: boolean;
  defaults: Array<number | null>;
  /** Strike mode the parameter only makes sense in. */
  strikeMode?: StrikeMode;
}

export const SWEEP_SPECS: Record<SweepParam, ParamSpec> = {
  dte: { label: "Entry DTE", unit: "d", min: 1, max: 90, nullable: false, integer: true, defaults: [2, 3, 5, 7, 10, 14] },
  profitPct: { label: "Profit target", unit: "%", min: 1, max: 1000, nullable: true, integer: false, defaults: [25, 40, 50, 65, 80, null] },
  stopPct: { label: "Stop loss", unit: "%", min: 1, max: 1000, nullable: true, integer: false, defaults: [50, 100, 150, 200, null] },
  exitDte: { label: "Exit at DTE", unit: "d", min: 0, max: 90, nullable: true, integer: true, defaults: [null, 0, 1, 2, 3, 5] },
  maxDaysHeld: { label: "Days held", unit: "d", min: 1, max: 90, nullable: true, integer: true, defaults: [1, 2, 3, 5, null] },
  delta: { label: "Short delta", unit: "Δ", min: 0.02, max: 0.9, nullable: false, integer: false, defaults: [0.1, 0.15, 0.2, 0.25, 0.3], strikeMode: "delta" },
  atmOffset: { label: "Strikes OTM", unit: "", min: 0, max: 40, nullable: false, integer: true, defaults: [0, 1, 2, 3, 4, 6], strikeMode: "atm" },
  premium: { label: "Target premium", unit: "₹", min: 0.05, max: 100_000, nullable: false, integer: false, defaults: [20, 30, 40, 60, 80], strikeMode: "premium" },
};

/** At most this many values per axis (8 × 8 = 64 backtests). */
export const SWEEP_MAX_VALUES = 8;

export interface SweepAxis {
  param: SweepParam;
  values: Array<number | null>;
}

export interface SweepInput {
  base: BacktestConfig;
  data: BacktestData;
  x: SweepAxis;
  y: SweepAxis;
}

export interface SweepCell {
  xi: number;
  yi: number;
  trades: number;
  netPnl: number;
  expectancy: number;
  winRate: number;
  maxDrawdown: number;
  profitFactor: number;
  sharpe: number;
}

export interface SweepOutput {
  symbol: string;
  source: DatasetSource;
  templateName: string;
  x: SweepAxis;
  y: SweepAxis;
  /** Row-major by y then x. */
  cells: SweepCell[];
  /** Cell with the highest expectancy among cells with at least 3 trades. */
  best: { xi: number; yi: number } | null;
  range: { from: string; to: string; days: number };
}

/** Parse "3, 5, 7, off" into sorted, de-duplicated, clamped axis values (max SWEEP_MAX_VALUES). */
export function parseAxisValues(text: string, param: SweepParam): Array<number | null> {
  const spec = SWEEP_SPECS[param];
  const out: Array<number | null> = [];
  for (const tok of String(text ?? "").split(/[,;\s]+/)) {
    const t = tok.trim().toLowerCase().replace(/[%₹Δd]/g, "");
    if (!t) continue;
    if (t === "off" || t === "none" || t === "-") {
      if (spec.nullable && !out.includes(null)) out.push(null);
      continue;
    }
    const n = Number(t);
    if (!Number.isFinite(n)) continue;
    let v = Math.min(spec.max, Math.max(spec.min, n));
    v = spec.integer ? Math.round(v) : Math.round(v * 100) / 100;
    if (!out.includes(v)) out.push(v);
  }
  const nums = (out.filter((v) => v !== null) as number[]).sort((a, b) => a - b);
  const sorted: Array<number | null> = out.includes(null) ? [...nums, null] : nums;
  return sorted.slice(0, SWEEP_MAX_VALUES);
}

export function formatAxisValue(v: number | null, param: SweepParam): string {
  if (v === null) return "Off";
  const u = SWEEP_SPECS[param].unit;
  if (u === "₹") return `₹${v}`;
  if (u === "Δ") return v.toFixed(2);
  return `${v}${u}`;
}

/** Config for one cell: the base with both parameters set (and the strike mode they need). */
export function cellConfig(base: BacktestConfig, x: SweepAxis, xv: number | null, y: SweepAxis, yv: number | null): BacktestConfig {
  const cfg: BacktestConfig = { ...base };
  for (const [param, v] of [
    [x.param, xv],
    [y.param, yv],
  ] as Array<[SweepParam, number | null]>) {
    const spec = SWEEP_SPECS[param];
    (cfg as unknown as Record<string, number | null>)[param] = v;
    if (spec.strikeMode) cfg.strikeMode = spec.strikeMode;
  }
  return cfg;
}

/** Run every cell; yields progress after each one. */
export function* sweepSteps(input: SweepInput): Generator<BacktestProgress, SweepOutput, void> {
  const { base, x, y } = input;
  if (x.param === y.param) throw new Error("Choose two different parameters to sweep");
  if (!x.values.length || !y.values.length) throw new Error("Each axis needs at least one value");
  const total = x.values.length * y.values.length;
  yield { phase: "prepare", done: 0, total, trades: 0 };
  const ds = input.data.kind === "sample" ? generateSampleDataset(base.symbol) : input.data.dataset;
  const cells: SweepCell[] = [];
  let templateName = "";
  let range = { from: base.from, to: base.to, days: 0 };
  let done = 0;
  for (let yi = 0; yi < y.values.length; yi++) {
    for (let xi = 0; xi < x.values.length; xi++) {
      const out = runBacktestSync(cellConfig(base, x, x.values[xi], y, y.values[yi]), ds);
      templateName = out.templateName;
      range = out.range;
      const s = out.stats;
      cells.push({ xi, yi, trades: s.trades, netPnl: s.netPnl, expectancy: s.expectancy, winRate: s.winRate, maxDrawdown: s.maxDrawdown, profitFactor: s.profitFactor, sharpe: s.sharpe });
      done += 1;
      yield { phase: "simulate", done, total, trades: s.trades };
    }
  }
  let best: SweepOutput["best"] = null;
  let bestV = -Infinity;
  for (const c of cells) {
    if (c.trades >= 3 && Number.isFinite(c.expectancy) && c.expectancy > bestV) {
      bestV = c.expectancy;
      best = { xi: c.xi, yi: c.yi };
    }
  }
  return { symbol: ds.symbol, source: ds.source, templateName, x, y, cells, best, range };
}

export function runSweepSync(input: SweepInput): SweepOutput {
  const it = sweepSteps(input);
  for (;;) {
    const s = it.next();
    if (s.done) return s.value;
  }
}
