import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  axisProps,
  chartColors,
  gridProps,
  prevCloseLine,
  tooltipCursor,
  tooltipItemStyle,
  tooltipLabelStyle,
  tooltipStyle,
} from "@/lib/chartTheme";
import { formatDateIST, formatSigned } from "@/lib/options";
import type { SpreadPoint } from "@/lib/futures/spread";
import { shortDate } from "./format";

const LINES = [
  { key: "nextNear", label: "Next − near", color: chartColors.c2 },
  { key: "farNear", label: "Far − near", color: chartColors.c3 },
] as const;

/** Next − near and far − near futures spreads, in points, over the stored sessions. */
export function CalendarSpreadChart({ points }: { points: SpreadPoint[] }) {
  const data = points.map((p) => ({ ...p, label: shortDate(p.date) }));
  const last = points[points.length - 1];
  const rolls = data.filter((p) => p.rolled);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-3 text-body-sm text-muted-foreground">
        {LINES.map((l) => (
          <span key={l.key} className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-0.5 w-3 rounded-full" style={{ background: l.color }} />
            {l.label}
          </span>
        ))}
      </div>
      <div
        className="h-[220px]"
        role="img"
        aria-label={`Calendar spreads over ${points.length} sessions. Latest next minus near ${formatSigned(last?.nextNear ?? NaN)} points, far minus near ${formatSigned(last?.farNear ?? NaN)} points on ${last ? formatDateIST(last.date) : ""}.`}
      >
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="label" {...axisProps} interval="preserveStartEnd" minTickGap={18} />
            <YAxis {...axisProps} width={52} domain={["auto", "auto"]} tickFormatter={(v: number) => formatSigned(v, 0)} />
            <ReferenceLine y={0} {...prevCloseLine} />
            {rolls.map((p) => (
              <ReferenceLine key={p.date} x={p.label} stroke={chartColors.border} strokeDasharray="2 3" />
            ))}
            <Tooltip
              contentStyle={tooltipStyle}
              labelStyle={tooltipLabelStyle}
              itemStyle={tooltipItemStyle}
              cursor={tooltipCursor}
              formatter={(v: number, name: string) => [
                `${formatSigned(v)} pts`,
                LINES.find((l) => l.key === name)?.label ?? name,
              ]}
            />
            {LINES.map((l) => (
              <Line
                key={l.key}
                type="monotone"
                dataKey={l.key}
                stroke={l.color}
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
                connectNulls
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="text-body-sm text-muted-foreground">
        Spread = later month − earlier month on the same day. Dotted verticals mark an expiry roll, where the series
        shift by one month. Widening spreads mean a costlier roll.
      </p>
    </div>
  );
}
