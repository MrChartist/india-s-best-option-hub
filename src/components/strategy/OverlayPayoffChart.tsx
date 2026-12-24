import { useMemo } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipProps } from "recharts";
import { InkCapsuleLabel } from "@/components/charts/InkCapsuleLabel";
import { axisProps, gridProps, payoffFills, tooltipCursor, tooltipStyle } from "@/lib/chartTheme";
import { formatCompactIN, formatINR, formatPct, formatStrike, type Leg } from "@/lib/options";
import { overlaySeries, type OverlayRow } from "@/lib/strategyLab/overlay";
import { niceTicks } from "./payoffRows";

export interface OverlaySeriesSpec {
  key: string;
  label: string;
  legs: Leg[];
  /** P&L already booked, added to every point. */
  booked?: number;
  /** A token colour (tokenColor(...)). */
  color: string;
  /** SVG dash pattern; undefined draws a solid line. */
  dash?: string;
  width?: number;
}

export interface OverlayPayoffChartProps {
  series: OverlaySeriesSpec[];
  spot: number;
  now: Date;
  r: number;
  q: number;
  /** Half-width of the range as a fraction of spot. */
  zoom?: number;
  /** Accessible name for the chart. */
  label: string;
  className?: string;
}

/**
 * Several strategies' payoffs (each at its own front expiry, booked P&L included) on one spot axis.
 * Lines differ by colour token and dash, so they stay apart for colour-blind readers too.
 */
export function OverlayPayoffChart({ series, spot, now, r, q, zoom = 0.06, label, className }: OverlayPayoffChartProps) {
  const data = useMemo(
    () => overlaySeries({ curves: series.map((s) => ({ legs: s.legs, booked: s.booked })), spot, now, r, q, zoom }),
    [series, spot, now, r, q, zoom],
  );
  const xMin = data[0]?.spot ?? 0;
  const xMax = data[data.length - 1]?.spot ?? 0;
  const hasData = data.length > 0 && series.some((s) => s.legs.length > 0);

  return (
    <div className={className}>
      <div className="h-[260px] sm:h-[320px]" role="img" aria-label={label}>
        {!hasData ? (
          <div className="flex h-full items-center justify-center rounded-[14px] border border-dashed border-border text-body text-muted-foreground">Nothing to plot yet.</div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 26, right: 12, bottom: 4, left: 0 }}>
              <CartesianGrid {...gridProps} />
              <XAxis {...axisProps} dataKey="spot" type="number" domain={["dataMin", "dataMax"]} ticks={niceTicks(xMin, xMax)} tickFormatter={(v: number) => formatStrike(Math.round(v))} />
              <YAxis {...axisProps} width={58} tickFormatter={(v: number) => formatCompactIN(v, { decimals: 1 })} />
              <ReferenceLine y={0} stroke={payoffFills.zeroLine} strokeWidth={1} />
              <ReferenceLine x={spot} stroke={payoffFills.spotLine} strokeWidth={1} label={<InkCapsuleLabel value={`Spot ${formatStrike(Math.round(spot))}`} />} />
              <Tooltip content={<OverlayTooltip series={series} spot={spot} />} cursor={tooltipCursor} />
              {series.map((s, i) => (
                <Line
                  key={s.key}
                  type="linear"
                  dataKey={`s${i}`}
                  name={s.label}
                  stroke={s.color}
                  strokeWidth={s.width ?? 2}
                  strokeDasharray={s.dash}
                  dot={false}
                  activeDot={{ r: 3.5, fill: s.color }}
                  isAnimationActive={false}
                  connectNulls
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-body-sm text-muted-foreground" aria-label="Legend">
        {series.map((s) => (
          <li key={s.key} className="inline-flex min-w-0 items-center gap-1.5">
            <LineSwatch color={s.color} dash={s.dash} />
            <span className="truncate">{s.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function LineSwatch({ color, dash }: { color: string; dash?: string }) {
  return (
    <svg width="18" height="6" aria-hidden="true" className="shrink-0">
      <line x1="1" y1="3" x2="17" y2="3" stroke={color} strokeWidth="2" strokeDasharray={dash} strokeLinecap="round" />
    </svg>
  );
}

function OverlayTooltip({ active, payload, series, spot }: TooltipProps<number, string> & { series: OverlaySeriesSpec[]; spot: number }) {
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload as OverlayRow | undefined;
  if (!row) return null;
  const pct = spot > 0 ? ((row.spot - spot) / spot) * 100 : NaN;
  return (
    <div style={tooltipStyle} className="w-[min(230px,56vw)]">
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <span className="font-num font-[550]">{formatStrike(Math.round(row.spot))}</span>
        <span className="font-num text-[11px] text-muted-foreground">{formatPct(pct, { decimals: 2, signed: true })}</span>
      </div>
      {series.map((s, i) => {
        const v = row[`s${i}`];
        return (
          <div key={s.key} className="flex items-center justify-between gap-3 text-body-sm">
            <span className="flex min-w-0 items-center gap-1 text-muted-foreground">
              <LineSwatch color={s.color} dash={s.dash} />
              <span className="truncate">{s.label}</span>
            </span>
            <span className={`font-num font-semibold ${v >= 0 ? "text-bullish" : "text-bearish"}`}>{formatINR(v, { decimals: 0 })}</span>
          </div>
        );
      })}
    </div>
  );
}
