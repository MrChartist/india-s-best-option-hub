import { Line, LineChart, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  axisProps,
  chartColors,
  directionColor,
  endDotProps,
  priceLineProps,
  tooltipCursor,
  tooltipItemStyle,
  tooltipLabelStyle,
  tooltipStyle,
} from "@/lib/chartTheme";
import { formatDateIST, formatTimeIST } from "@/lib/options";
import type { VwapPoint } from "@/lib/futures/vwap";
import { fmtPrice } from "./format";

/** One session's price line with its running VWAP (dashed). */
export function IntradayVwapChart({ points, priceLabel }: { points: VwapPoint[]; priceLabel: string }) {
  const data = points.map((p) => ({ ...p, label: formatTimeIST(p.time * 1000) }));
  const color = directionColor(points.map((p) => p.close));
  const last = data[data.length - 1];
  const hasVwap = points.some((p) => p.vwap !== null);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-body-sm text-muted-foreground">
        <span>{last ? formatDateIST(last.session) : null}</span>
        <span className="flex flex-wrap gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-0.5 w-3 rounded-full" style={{ background: color }} />
            {priceLabel}
          </span>
          {hasVwap ? (
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="h-0 w-3 border-t-2 border-dashed" style={{ borderColor: chartColors.c2 }} />
              VWAP
            </span>
          ) : null}
        </span>
      </div>
      <div
        className="h-[220px]"
        role="img"
        aria-label={`${priceLabel} intraday, last ${fmtPrice(last?.close)}${last?.vwap != null ? `, VWAP ${fmtPrice(last.vwap)}` : ""}`}
      >
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 6, right: 8, bottom: 0, left: 0 }}>
            <XAxis dataKey="label" {...axisProps} interval="preserveStartEnd" minTickGap={28} />
            <YAxis
              {...axisProps}
              width={56}
              domain={["auto", "auto"]}
              tickFormatter={(v: number) => fmtPrice(v).replace(/\.00$/, "")}
            />
            <Tooltip
              contentStyle={tooltipStyle}
              labelStyle={tooltipLabelStyle}
              itemStyle={tooltipItemStyle}
              cursor={tooltipCursor}
              formatter={(v: number, name: string) => [fmtPrice(v), name === "vwap" ? "VWAP" : priceLabel]}
            />
            <Line
              type="monotone"
              dataKey="vwap"
              stroke={chartColors.c2}
              strokeDasharray="5 4"
              strokeWidth={1.5}
              dot={false}
              isAnimationActive={false}
              connectNulls
            />
            <Line type="monotone" dataKey="close" stroke={color} {...priceLineProps} />
            {last ? <ReferenceDot x={last.label} y={last.close} {...endDotProps(color)} /> : null}
          </LineChart>
        </ResponsiveContainer>
      </div>
      {last ? (
        <p className="text-body-sm text-muted-foreground">
          Last <span className="font-num tabular-nums text-foreground">{fmtPrice(last.close)}</span> · VWAP{" "}
          <span className="font-num tabular-nums text-foreground">{fmtPrice(last.vwap)}</span>. VWAP = Σ(typical price ×
          volume) ÷ Σ volume, reset each session; typical price = (high + low + close) ÷ 3.
        </p>
      ) : null}
    </div>
  );
}
