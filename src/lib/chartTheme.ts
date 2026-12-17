/**
 * Recharts theme for the Mr. Chartist design language.
 *
 * Every value is a CSS-variable reference ("hsl(var(--chart-call))"), so charts follow
 * light/dark mode automatically without re-rendering. Use these instead of hex values.
 *
 * Indian convention: CE OI = resistance = bearish/red, PE OI = support = bullish/green.
 */
import type { CSSProperties } from "react";

/** Build a colour string from a token name, with optional alpha (0..1). */
export function tokenColor(name: string, alpha?: number): string {
  const clean = name.replace(/^--/, "");
  if (alpha === undefined || !Number.isFinite(alpha)) return `hsl(var(--${clean}))`;
  const a = Math.min(1, Math.max(0, alpha));
  return `hsl(var(--${clean}) / ${a})`;
}

export const chartColors = {
  /** Spot / primary series (orange-500) */
  primary: tokenColor("chart-1"),
  spot: tokenColor("chart-1"),
  /** Implied volatility (options navy) */
  iv: tokenColor("chart-2"),
  /** India VIX */
  vix: tokenColor("chart-3"),
  /** Call (CE) side: resistance, bearish */
  call: tokenColor("chart-call"),
  /** Put (PE) side: support, bullish */
  put: tokenColor("chart-put"),
  bullish: tokenColor("bullish"),
  bearish: tokenColor("bearish"),
  warning: tokenColor("warning"),
  info: tokenColor("info"),
  product: tokenColor("product"),
  fii: tokenColor("chart-fii"),
  dii: tokenColor("chart-6"),
  grid: tokenColor("chart-grid"),
  axis: tokenColor("chart-axis"),
  muted: tokenColor("muted-foreground"),
  foreground: tokenColor("foreground"),
  background: tokenColor("background"),
  card: tokenColor("card"),
  border: tokenColor("border"),
  c1: tokenColor("chart-1"),
  c2: tokenColor("chart-2"),
  c3: tokenColor("chart-3"),
  c4: tokenColor("chart-4"),
  c5: tokenColor("chart-5"),
  c6: tokenColor("chart-6"),
} as const;

/** Ordered categorical palette for multi-series charts (cycle with seriesColor). */
export const chartSeries: readonly string[] = [
  chartColors.c1,
  chartColors.c2,
  chartColors.c3,
  chartColors.c4,
  chartColors.c5,
  chartColors.c6,
];

export function seriesColor(index: number): string {
  const n = chartSeries.length;
  const i = Number.isFinite(index) ? ((Math.trunc(index) % n) + n) % n : 0;
  return chartSeries[i];
}

/** Colour for a signed value: positive bullish, negative bearish, zero muted. */
export function signedColor(value: number): string {
  if (!Number.isFinite(value) || value === 0) return chartColors.muted;
  return value > 0 ? chartColors.bullish : chartColors.bearish;
}

/**
 * Recharts <Tooltip contentStyle={tooltipStyle} />: the flat "card" tooltip for
 * multi-series charts (straddle legs, FII/DII, OI by strike) and for custom tooltip
 * content that uses gain/loss text colours. No blur, one hairline, one float shadow.
 */
export const tooltipStyle: CSSProperties = {
  background: "hsl(var(--popover))",
  border: "1px solid hsl(var(--border))",
  borderRadius: 12,
  boxShadow: "var(--shadow-float)",
  color: "hsl(var(--popover-foreground))",
  fontFamily: "Inter, system-ui, sans-serif",
  fontSize: 12,
  fontWeight: 450,
  fontFeatureSettings: '"tnum" 1, "zero" 1',
  padding: "8px 10px",
};

/** Alias that names the card tooltip explicitly (see tooltipStyle). */
export const tooltipCardStyle = tooltipStyle;

/** Recharts <Tooltip labelStyle={tooltipLabelStyle} /> */
export const tooltipLabelStyle: CSSProperties = {
  color: "hsl(var(--muted-foreground))",
  fontSize: 11,
  fontWeight: 500,
  marginBottom: 4,
};

/** Recharts <Tooltip itemStyle={tooltipItemStyle} /> */
export const tooltipItemStyle: CSSProperties = {
  color: "hsl(var(--popover-foreground))",
  padding: "1px 0",
};

/**
 * Ink capsule tooltip for single-series price lines (spot, VIX, ATM IV, futures).
 * Ink on paper in light mode and paper on graphite in dark mode: the same two tokens
 * swap automatically. Use only when the content is plain text (no gain/loss colours).
 */
export const inkTooltipStyle: CSSProperties = {
  background: "hsl(var(--foreground))",
  color: "hsl(var(--background))",
  border: "none",
  borderRadius: 999,
  boxShadow: "var(--shadow-float)",
  fontFamily: "Inter, system-ui, sans-serif",
  fontSize: 12,
  fontWeight: 500,
  fontFeatureSettings: '"tnum" 1, "zero" 1',
  padding: "4px 12px",
  whiteSpace: "nowrap",
  // Recharts' default content is a label <p> plus an item <ul>: lay them out on one line,
  // so the capsule reads "17 Dec  VIX 13.30".
  display: "flex",
  alignItems: "baseline",
  gap: 8,
};

export const inkTooltipLabelStyle: CSSProperties = {
  color: "hsl(var(--background) / 0.7)",
  fontSize: 11,
  fontWeight: 500,
  marginBottom: 0,
};

export const inkTooltipItemStyle: CSSProperties = {
  color: "hsl(var(--background))",
  padding: 0,
};

/** Recharts <Tooltip cursor={tooltipCursor} /> for line/area charts: a solid, faint vertical crosshair. */
export const tooltipCursor = { stroke: tokenColor("foreground", 0.3), strokeWidth: 1 };

/** Spread onto a single-series price <Tooltip {...inkTooltipProps} /> (style + crosshair). */
export const inkTooltipProps = {
  contentStyle: inkTooltipStyle,
  labelStyle: inkTooltipLabelStyle,
  itemStyle: inkTooltipItemStyle,
  cursor: tooltipCursor,
  separator: " ",
} as const;

/** Recharts <Tooltip cursor={barCursor} /> for bar charts */
export const barCursor = { fill: tokenColor("foreground", 0.04) };

/** Spread onto both <XAxis {...axisProps} /> and <YAxis {...axisProps} />: no axis line, no ticks, muted 11px labels. */
export const axisProps = {
  stroke: "transparent",
  tick: { fill: chartColors.axis, fontSize: 11, fontFamily: "Inter, system-ui, sans-serif" },
  tickLine: false,
  axisLine: false,
  tickMargin: 8,
} as const;

/** <CartesianGrid {...gridProps} />: analytical charts only. Horizontal, solid, faint. */
export const gridProps = {
  stroke: tokenColor("chart-grid", 0.6),
  vertical: false,
} as const;

/** <CartesianGrid {...priceGridProps} />: price charts are naked (no grid at all). */
export const priceGridProps = {
  vertical: false,
  horizontal: false,
} as const;

/** Spread onto a price <Line>/<Area>: 2px, no dots, ringed active dot, no animation for live data. */
export const priceLineProps = {
  strokeWidth: 2,
  strokeLinejoin: "round",
  strokeLinecap: "round",
  dot: false,
  activeDot: { r: 4, strokeWidth: 2, stroke: chartColors.card },
  isAnimationActive: false,
} as const;

/** <ReferenceLine y={prevClose} {...prevCloseLine} />: dashed previous-close / reference level. */
export const prevCloseLine = {
  stroke: tokenColor("muted-foreground", 0.5),
  strokeDasharray: "4 4",
  strokeWidth: 1,
  ifOverflow: "extendDomain",
} as const;

/** <ReferenceDot x y {...endDotProps(color)} />: the last-point marker on a price line. */
export function endDotProps(color: string) {
  return { r: 3, fill: color, stroke: tokenColor("card"), strokeWidth: 1.5, isFront: true } as const;
}

/** Area fill stops for price areas: a faint wash that fades to nothing (0.12 → 0). */
export const areaFillOpacity = { top: 0.12, bottom: 0 } as const;

/**
 * Colour of a price line by direction: last versus the reference (previous close,
 * or the first point). Gain/loss tokens only; flat is muted.
 */
export function directionColor(values: readonly number[], reference?: number): string {
  const pts = values.filter((v) => Number.isFinite(v));
  if (pts.length === 0) return chartColors.muted;
  const ref = reference !== undefined && Number.isFinite(reference) && reference > 0 ? reference : pts[0];
  return signedColor(pts[pts.length - 1] - ref);
}

/**
 * Class names for a range-selector capsule (1W 1M 3M …) on a Radix ToggleGroupItem:
 * 32px outline pill, ink border and muted fill when active. Kept here so every chart
 * range row looks the same without depending on a toggle variant.
 */
export const rangePillGroupClass = "flex min-h-0 flex-wrap items-center justify-start gap-1.5 rounded-none border-0 bg-transparent p-0";
export const rangePillClass =
  "h-8 min-w-[2.75rem] rounded-full border border-border bg-transparent px-3 text-[12px] font-[550] text-muted-foreground shadow-none transition-colors duration-150 hover:bg-foreground/[0.04] hover:text-foreground data-[state=on]:border-foreground/80 data-[state=on]:bg-muted data-[state=on]:text-foreground data-[state=on]:shadow-none";

/** <Legend wrapperStyle={legendStyle} /> */
export const legendStyle: CSSProperties = {
  fontSize: 11,
  color: "hsl(var(--muted-foreground))",
  paddingTop: 6,
};

/** Payoff chart fills: profit zone green wash, loss zone red wash, expiry/T+0 lines. */
export const payoffFills = {
  profit: tokenColor("bullish", 0.18),
  profitStroke: chartColors.bullish,
  loss: tokenColor("bearish", 0.18),
  lossStroke: chartColors.bearish,
  expiryLine: chartColors.foreground,
  todayLine: chartColors.primary,
  zeroLine: tokenColor("muted-foreground", 0.6),
  /** Spot is a price marker: ink, never brand orange (pair with InkCapsuleLabel). */
  spotLine: tokenColor("foreground", 0.55),
  breakeven: chartColors.warning,
  expectedMoveBand: tokenColor("info", 0.08),
} as const;

/**
 * Split a payoff series into a gradient offset so one <Area> can be green above
 * zero and red below. Returns the fraction (0..1, top to bottom) where y crosses 0.
 */
export function zeroCrossOffset(values: number[]): number {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return 0.5;
  const max = Math.max(...finite);
  const min = Math.min(...finite);
  if (max <= 0) return 0;
  if (min >= 0) return 1;
  return max / (max - min);
}

/**
 * Read a token as a concrete colour string (for canvas libraries that cannot resolve
 * CSS variables). Falls back to the given value outside the browser.
 */
export function resolveTokenColor(name: string, fallback = "hsl(0 0% 50%)", alpha?: number): string {
  if (typeof window === "undefined" || typeof document === "undefined") return fallback;
  try {
    const raw = getComputedStyle(document.documentElement)
      .getPropertyValue(`--${name.replace(/^--/, "")}`)
      .trim();
    if (!raw) return fallback;
    return alpha === undefined ? `hsl(${raw})` : `hsl(${raw} / ${Math.min(1, Math.max(0, alpha))})`;
  } catch {
    return fallback;
  }
}

/**
 * Compact Indian-style axis tick, no unit: 950, 14k, −40k, 1.2L, 12L, 1.5Cr.
 * Uses the typographic minus. Non-finite values render as an empty string so
 * Recharts leaves the tick blank.
 */
export function compactAxisTick(v: number): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return "";
  if (v === 0) return "0";
  const sign = v < 0 ? "−" : "";
  const a = Math.abs(v);
  const trim = (n: number, dp: number) => {
    const f = 10 ** dp;
    return String(Math.round(n * f) / f);
  };
  const tiers = [
    { div: 1e7, suffix: "Cr" },
    { div: 1e5, suffix: "L" },
    { div: 1e3, suffix: "k" },
  ];
  for (let i = 0; i < tiers.length; i++) {
    const t = tiers[i];
    if (a >= t.div) {
      const scaled = a / t.div;
      const dp = scaled >= 100 ? 0 : 1;
      const out = trim(scaled, dp);
      // 99,960 must read "1L", not "100k": promote when rounding reaches the next tier.
      const up = i > 0 ? tiers[i - 1] : undefined;
      if (up && Number(out) * t.div >= up.div) return `${sign}${trim(a / up.div, 1)}${up.suffix}`;
      return `${sign}${out}${t.suffix}`;
    }
  }
  // Below 1,000: integers stay whole, fractions keep up to two decimals (Greeks, IV).
  const out = a >= 100 ? trim(a, 0) : a >= 1 ? trim(a, 1) : trim(a, 2);
  if (Number(out) >= 1000) return `${sign}1k`;
  return out === "0" ? "0" : `${sign}${out}`;
}
