import { memo, useId, useMemo } from "react";
import { formatINR, formatStrike } from "@/lib/options";

export interface PayoffSparkProps {
  points: Array<{ spot: number; pnl: number }>;
  spot: number;
  label: string;
  height?: number;
}

const W = 100;

/** Tiny payoff curve: profit above zero in the gain colour, loss below in the loss colour, spot dashed. */
function PayoffSparkImpl({ points, spot, label, height = 56 }: PayoffSparkProps) {
  const uid = useId().replace(/:/g, "");
  const shape = useMemo(() => {
    if (points.length < 2) return null;
    const H = height;
    const pad = 4;
    const x0 = points[0].spot;
    const x1 = points[points.length - 1].spot;
    const ys = points.map((p) => p.pnl);
    const lo = Math.min(0, ...ys);
    const hi = Math.max(0, ...ys);
    const span = hi - lo || 1;
    const sx = (x: number) => ((x - x0) / (x1 - x0 || 1)) * W;
    const sy = (y: number) => pad + (1 - (y - lo) / span) * (H - 2 * pad);
    const line = points.map((p, i) => `${i ? "L" : "M"}${sx(p.spot).toFixed(2)},${sy(p.pnl).toFixed(2)}`).join("");
    const zero = sy(0);
    const area = `${line}L${W},${zero.toFixed(2)}L0,${zero.toFixed(2)}Z`;
    const spotX = spot > x0 && spot < x1 ? sx(spot) : null;
    return { H, line, area, zero, spotX, best: hi, worst: lo };
  }, [points, spot, height]);

  if (!shape) return <div className="flex items-center text-body-sm text-muted-foreground" style={{ height }}>No payoff to show</div>;
  const { H, line, area, zero, spotX, best, worst } = shape;
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      width="100%"
      height={H}
      role="img"
      aria-label={`Payoff at expiry for ${label}: best ${formatINR(best, { decimals: 0 })}, worst ${formatINR(worst, { decimals: 0 })}, spot ${formatStrike(Math.round(spot))}.`}
      className="block overflow-visible"
    >
      <defs>
        <clipPath id={`up-${uid}`}>
          <rect x="0" y="0" width={W} height={zero} />
        </clipPath>
        <clipPath id={`dn-${uid}`}>
          <rect x="0" y={zero} width={W} height={H - zero} />
        </clipPath>
      </defs>
      <g className="text-bullish" clipPath={`url(#up-${uid})`}>
        <path d={area} fill="currentColor" fillOpacity={0.14} />
        <path d={line} fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      </g>
      <g className="text-bearish" clipPath={`url(#dn-${uid})`}>
        <path d={area} fill="currentColor" fillOpacity={0.14} />
        <path d={line} fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      </g>
      <line x1="0" x2={W} y1={zero} y2={zero} className="text-border" stroke="currentColor" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      {spotX !== null ? (
        <line x1={spotX} x2={spotX} y1={0} y2={H} className="text-muted-foreground" stroke="currentColor" strokeWidth={1} strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
      ) : null}
    </svg>
  );
}

export const PayoffSpark = memo(PayoffSparkImpl);
