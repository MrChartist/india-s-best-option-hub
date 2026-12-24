import { useId, useMemo } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Activity } from "lucide-react";
import { Blank, Legend, SectionCard } from "@/components/analytics/SectionCard";
import { usePhone } from "@/components/analytics/usePhone";
import { Skeleton } from "@/components/ui/skeleton";
import {
  axisProps,
  chartColors,
  gridProps,
  tokenColor,
  tooltipCursor,
  tooltipLabelStyle,
  tooltipStyle,
  zeroCrossOffset,
} from "@/lib/chartTheme";
import { InkCapsuleLabel } from "@/components/charts/InkCapsuleLabel";
import { priceTicks } from "@/lib/gex";
import { compactAxisFormatter } from "@/lib/options";
import type { GammaLevels, GexConvention, GexProfilePoint } from "@/lib/gexData";
import { fmtCr, fmtLevel } from "./format";

interface Props {
  profile: GexProfilePoint[];
  spot: number;
  levels: GammaLevels | null;
  /** Flip from the dealer model, drawn when the seller view (which has no flip) is active. */
  dealerFlip?: number | null;
  convention: GexConvention;
  loading?: boolean;
  title?: string;
  /** Underlying, for round price ticks (250 for NIFTY, 500 for BANKNIFTY). */
  symbol?: string;
  className?: string;
}

interface LegendItem {
  key: string;
  label: string;
  value: number | null | undefined;
  color: string;
  dash?: string;
}

/** Total GEX recomputed over a hypothetical spot grid. Above zero = damped, below = amplified. */
export function GexProfileChart({
  profile,
  spot,
  levels,
  dealerFlip,
  convention,
  loading,
  title = "GEX profile",
  symbol,
  className,
}: Props) {
  const phone = usePhone();
  const gradId = useId().replace(/:/g, "");
  const values = useMemo(() => profile.map((p) => p.totalGex), [profile]);
  // One unit for every tick ("−1.8L … −0.45L"), not "−1.4L" next to "−90k".
  const yTick = useMemo(() => compactAxisFormatter(...values), [values]);
  const offset = zeroCrossOffset(values);
  const flip = levels?.flip ?? null;
  const shownFlip = flip ?? (convention === "sellerShortBoth" ? (dealerFlip ?? null) : null);
  const flipIsDealer = flip === null && shownFlip !== null;
  const lo = profile[0]?.spot ?? 0;
  const hi = profile[profile.length - 1]?.spot ?? 0;
  const inRange = (v: number | null | undefined): v is number =>
    v !== null && v !== undefined && Number.isFinite(v) && v >= lo && v <= hi;
  const seller = convention === "sellerShortBoth";
  const hasPositive = !seller && values.some((v) => v > 0);
  const hasNegative = !seller && values.some((v) => v < 0);
  const xTicks = useMemo(() => priceTicks(symbol, lo, hi, 11), [symbol, lo, hi]);

  const legend: LegendItem[] = [
    { key: "spot", label: "Spot", value: spot, color: chartColors.foreground },
    {
      key: "flip",
      label: flipIsDealer ? "Flip (dealer model)" : "Gamma flip",
      value: shownFlip,
      color: chartColors.warning,
      dash: "4 3",
    },
    { key: "cw", label: "Call wall", value: levels?.callWall, color: chartColors.call, dash: "2 3" },
    { key: "pw", label: "Put wall", value: levels?.putWall, color: chartColors.put, dash: "2 3" },
  ];

  return (
    <SectionCard
      title={title}
      icon={Activity}
      tone="purple"
      about={`Total GEX if spot moved ±5%, IV per strike held fixed. ${seller ? "Seller view: writers are short gamma at every level, so the curve stays below zero." : "Above zero hedging damps moves; below zero it amplifies them."}`}
      className={className}
    >
      <Legend label="Chart markers" className="mb-2" items={legend.map((l) => ({ ...l, value: phone ? undefined : fmtLevel(l.value) }))} />
        {loading ? (
          <Skeleton className="min-h-[320px] w-full flex-1 rounded-tile" />
        ) : profile.length < 2 ? (
          <Blank className="min-h-[320px]">No open interest to build a profile.</Blank>
        ) : (
          <>
            <p className="mb-1 text-[12px] text-muted-foreground" aria-hidden>
              ₹ Cr per 1% move
            </p>
            <div
              className="relative min-h-[320px] w-full flex-1"
              role="img"
              aria-label={`GEX profile from ${fmtLevel(lo)} to ${fmtLevel(hi)}. ${shownFlip !== null ? `Flip at ${fmtLevel(shownFlip)}.` : "No flip in range."}`}
            >
              {hasPositive && (
                <span className="pointer-events-none absolute left-16 top-2 z-10 bg-card px-1 text-[13px] font-semibold text-bullish">
                  Volatility damped
                </span>
              )}
              {hasNegative && (
                <span className="pointer-events-none absolute bottom-9 left-16 z-10 bg-card px-1 text-[13px] font-semibold text-bearish">
                  Volatility amplified
                </span>
              )}
              {seller && values.length > 0 && (
                <span className="pointer-events-none absolute bottom-9 left-16 z-10 bg-card px-1 text-[13px] font-semibold text-bearish">
                  Writers short gamma
                </span>
              )}
              <div className="absolute inset-0">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={profile} margin={{ top: 24, right: 8, bottom: 0, left: 0 }}>
                    <defs>
                      <linearGradient id={`gexFill-${gradId}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset={0} stopColor={chartColors.bullish} stopOpacity={0.32} />
                        <stop offset={offset} stopColor={chartColors.bullish} stopOpacity={0.06} />
                        <stop offset={offset} stopColor={chartColors.bearish} stopOpacity={0.06} />
                        <stop offset={1} stopColor={chartColors.bearish} stopOpacity={0.32} />
                      </linearGradient>
                      <linearGradient id={`gexStroke-${gradId}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset={offset} stopColor={chartColors.bullish} />
                        <stop offset={offset} stopColor={chartColors.bearish} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid {...gridProps} />
                    <XAxis
                      {...axisProps}
                      dataKey="spot"
                      type="number"
                      domain={[lo, hi]}
                      tickFormatter={(v: number) => Math.round(v).toLocaleString("en-IN")}
                      ticks={xTicks.length >= 2 ? xTicks : undefined}
                      interval="preserveStartEnd"
                      minTickGap={8}
                    />
                    <YAxis {...axisProps} width={48} tickFormatter={yTick} />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      labelStyle={tooltipLabelStyle}
                      cursor={tooltipCursor}
                      labelFormatter={(v: number) => `Spot ${Math.round(v).toLocaleString("en-IN")}`}
                      formatter={(v: number) => [fmtCr(v, { signed: true }), "Total GEX"]}
                    />
                    <ReferenceLine y={0} stroke={tokenColor("muted-foreground", 0.6)} />
                    {inRange(levels?.putWall) && (
                      <ReferenceLine x={levels?.putWall} stroke={chartColors.put} strokeDasharray="2 3" />
                    )}
                    {inRange(levels?.callWall) && (
                      <ReferenceLine x={levels?.callWall} stroke={chartColors.call} strokeDasharray="2 3" />
                    )}
                    {inRange(shownFlip) && (
                      <ReferenceLine
                        x={shownFlip}
                        stroke={chartColors.warning}
                        strokeDasharray="4 3"
                        strokeWidth={1.5}
                      />
                    )}
                    <ReferenceLine x={spot} stroke={chartColors.foreground} strokeOpacity={0.55} strokeWidth={1} label={<InkCapsuleLabel value="Spot" />} />
                    <Area
                      type="monotone"
                      dataKey="totalGex"
                      stroke={`url(#gexStroke-${gradId})`}
                      strokeWidth={2.5}
                      fill={`url(#gexFill-${gradId})`}
                      isAnimationActive={false}
                      dot={false}
                      activeDot={{ r: 4, strokeWidth: 2, stroke: chartColors.card }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          </>
        )}
    </SectionCard>
  );
}
