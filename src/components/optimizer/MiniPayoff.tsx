import { memo, useId, useMemo, useState, type PointerEvent } from "react";
import { formatINR, formatStrike } from "@/lib/options";
import { payoffPreview, type ScoredCandidate } from "@/lib/optimizer";

export interface MiniPayoffProps {
  candidate: Pick<ScoredCandidate, "legs" | "lots" | "lotSize" | "label">;
  symbol: string;
  spot: number;
  target: number;
  lower: number;
  upper: number;
  nowMs: number;
  atDateMs: number;
  frontExpiryMs: number;
  atExpiry: boolean;
  r: number;
  height?: number;
}

const W = 100;
const PAD = 5;

/**
 * Compact payoff: expiry P&L as a green/red area, target-date P&L as a dashed line, spot and target
 * markers. Hand-drawn (no chart library), so a page of ten cards stays quick. Hover, or tap, reads a price.
 */
function MiniPayoffImpl({ candidate, symbol, spot, target, lower, upper, nowMs, atDateMs, frontExpiryMs, atExpiry, r, height = 96 }: MiniPayoffProps) {
  const uid = useId().replace(/:/g, "");
  const [hover, setHover] = useState<number | null>(null);
  const shape = useMemo(() => {
    const strikes = candidate.legs.map((l) => l.strike);
    const span = Math.max(upper - lower, spot * 0.01);
    const lo = Math.max(Math.min(lower, target, ...strikes) - span * 0.35, spot * 0.5);
    const hi = Math.max(upper, target, ...strikes) + span * 0.35;
    const data = payoffPreview(candidate, { symbol, lo, hi, points: 72, nowMs, atDateMs, frontExpiryMs, r });
    if (data.length < 2) return null;
    const ys = data.flatMap((d) => (atExpiry ? [d.expiry] : [d.expiry, d.target]));
    const min = Math.min(0, ...ys);
    const max = Math.max(0, ...ys);
    const sx = (p: number) => ((p - lo) / (hi - lo || 1)) * W;
    const sy = (v: number) => PAD + (1 - (v - min) / (max - min || 1)) * (height - 2 * PAD);
    const path = (key: "expiry" | "target") => data.map((d, i) => `${i ? "L" : "M"}${sx(d.spot).toFixed(2)},${sy(d[key]).toFixed(2)}`).join("");
    const zero = sy(0);
    const line = path("expiry");
    return { data, lo, hi, zero, line, area: `${line}L${W},${zero.toFixed(2)}L0,${zero.toFixed(2)}Z`, today: atExpiry ? null : path("target"), spotX: sx(spot), targetX: sx(target) };
  }, [candidate, symbol, spot, target, lower, upper, nowMs, atDateMs, frontExpiryMs, atExpiry, r, height]);

  if (!shape) {
    return (
      <div className="flex items-center justify-center text-body-sm text-muted-foreground" style={{ height }}>
        No payoff to show
      </div>
    );
  }

  const { data, lo, hi, zero, line, area, today, spotX, targetX } = shape;
  const at = hover === null ? null : data[hover];
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (!(box.width > 0)) return;
    const price = lo + ((e.clientX - box.left) / box.width) * (hi - lo);
    let best = 0;
    data.forEach((d, i) => {
      if (Math.abs(d.spot - price) < Math.abs(data[best].spot - price)) best = i;
    });
    setHover(best);
  };
  const atX = at ? ((at.spot - lo) / (hi - lo || 1)) * W : 0;

  return (
    <div className="relative touch-pan-y outline-none" style={{ height }} onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={(e) => e.pointerType !== "touch" && setHover(null)} onBlur={() => setHover(null)} tabIndex={-1}>
      <svg
        viewBox={`0 0 ${W} ${height}`}
        preserveAspectRatio="none"
        width="100%"
        height={height}
        role="img"
        aria-label={`Payoff for ${candidate.label}: profit zone in green, loss zone in red. Target ${formatStrike(target)}, spot ${formatStrike(spot)}.`}
        className="block overflow-visible"
      >
        <defs>
          <clipPath id={`up-${uid}`}>
            <rect x="0" y="-4" width={W} height={zero + 4} />
          </clipPath>
          <clipPath id={`dn-${uid}`}>
            <rect x="0" y={zero} width={W} height={height - zero + 4} />
          </clipPath>
        </defs>
        <g className="text-bullish" clipPath={`url(#up-${uid})`}>
          <path d={area} fill="currentColor" fillOpacity={0.2} />
          <path d={line} fill="none" stroke="currentColor" strokeWidth={2.25} vectorEffect="non-scaling-stroke" />
        </g>
        <g className="text-bearish" clipPath={`url(#dn-${uid})`}>
          <path d={area} fill="currentColor" fillOpacity={0.2} />
          <path d={line} fill="none" stroke="currentColor" strokeWidth={2.25} vectorEffect="non-scaling-stroke" />
        </g>
        <line x1="0" x2={W} y1={zero} y2={zero} className="stroke-border" vectorEffect="non-scaling-stroke" />
        <line x1={spotX} x2={spotX} y1={0} y2={height} className="stroke-muted-foreground" strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
        <line x1={targetX} x2={targetX} y1={0} y2={height} className="stroke-primary" strokeWidth={1.75} vectorEffect="non-scaling-stroke" />
        {today ? <path d={today} fill="none" className="stroke-primary" strokeWidth={1.5} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" /> : null}
        {at ? <line x1={atX} x2={atX} y1={0} y2={height} className="stroke-foreground" vectorEffect="non-scaling-stroke" /> : null}
      </svg>
      {at ? (
        <div
          className="pointer-events-none absolute top-0 z-10 whitespace-nowrap rounded-[10px] border border-border bg-popover px-2 py-1 font-num text-[12px] leading-[17px] tabular-nums shadow-sm"
          style={atX > 50 ? { right: `${100 - atX + 2}%` } : { left: `${atX + 2}%` }}
        >
          <span className="text-muted-foreground">At {formatStrike(Math.round(at.spot))}</span>
          <br />
          <span className={at.expiry >= 0 ? "font-semibold text-bullish" : "font-semibold text-bearish"}>{formatINR(at.expiry, { decimals: 0 })}</span> at expiry
          {!atExpiry ? (
            <>
              <br />
              <span className={at.target >= 0 ? "font-semibold text-bullish" : "font-semibold text-bearish"}>{formatINR(at.target, { decimals: 0 })}</span> on target date
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export const MiniPayoff = memo(MiniPayoffImpl);
