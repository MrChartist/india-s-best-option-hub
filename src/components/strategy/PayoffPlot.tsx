/**
 * The payoff picture as one hand-drawn SVG: expiry P&L filled green above zero and red below, the
 * target-date curve on top, breakevens, spot and the IV range. Drawn directly (no chart library), so
 * it appears with the page and follows the sliders without lag on phones. Colours are attributes, not
 * classes, because the PNG export serialises this element on its own.
 */
import { usePhone } from "./usePhone";
import { memo, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { chartColors, payoffFills } from "@/lib/chartTheme";
import { formatCompactIN, formatINR, formatPct, formatStrike } from "@/lib/options";
import { niceTicks, type PayoffRow } from "./payoffRows";

const TOP = 40;
const BOTTOM = 34;
const NUM = "Inter, system-ui, sans-serif";

export interface PayoffPlotProps {
  data: PayoffRow[];
  spot: number;
  spotPnl: number;
  breakevens: number[];
  /** Spot range the IV implies, one and two standard deviations. */
  one: { lower: number; upper: number };
  two: { lower: number; upper: number };
  whatIf: { spot: number; pnl: number } | null;
  targetLabel: string;
  expiryLabel: string;
  /** What the picture shows, for screen readers. */
  label: string;
}

interface Geometry {
  w: number;
  h: number;
  left: number;
  right: number;
  x: (v: number) => number;
  y: (v: number) => number;
  xMin: number;
  xMax: number;
  xTicks: number[];
  yTicks: number[];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
const round1 = (v: number) => Math.round(v * 10) / 10;

function geometry(data: PayoffRow[], w: number, h: number): Geometry {
  const narrow = w < 520;
  const left = narrow ? 42 : 58;
  const right = w - (narrow ? 4 : 10);
  const xMin = data[0].spot;
  const xMax = data[data.length - 1].spot;
  let lo = 0;
  let hi = 0;
  for (const d of data) {
    for (const v of [d.expiry, d.target]) {
      if (!Number.isFinite(v)) continue;
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
  }
  if (hi === lo) hi = lo + 1;
  const pad = (hi - lo) * 0.06;
  lo -= pad;
  hi += pad;
  const span = xMax - xMin || 1;
  const x = (v: number) => left + ((v - xMin) / span) * (right - left);
  const y = (v: number) => TOP + ((hi - v) / (hi - lo)) * (h - TOP - BOTTOM);
  return { w, h, left, right, x, y, xMin, xMax, xTicks: niceTicks(xMin, xMax, narrow ? 4 : 7).filter((t) => x(t) > left + 14 && x(t) < right - 16), yTicks: niceTicks(lo, hi, narrow ? 4 : 5) };
}

const linePath = (data: PayoffRow[], key: "expiry" | "target", g: Geometry) => {
  let d = "";
  for (const r of data) if (Number.isFinite(r[key])) d += `${d ? "L" : "M"}${round1(g.x(r.spot))} ${round1(g.y(r[key]))}`;
  return d;
};

/** Labels for the breakevens, dropping any that would sit on another or on the edge. */
function breakevenLabels(bes: number[], spot: number, g: Geometry) {
  const taken: Array<[number, number]> = [];
  return bes.map((v) => {
    const at = g.x(v);
    const end = v < spot;
    const box: [number, number] = end ? [at - 44, at + 2] : [at - 2, at + 44];
    const free = box[0] >= 0 && box[1] <= g.w && taken.every(([a, b]) => box[1] < a || box[0] > b);
    if (free) taken.push(box);
    return { v, at, end, free };
  });
}

/** Everything that does not follow the pointer. */
const Layers = memo(function Layers({ data, g, spot, spotPnl, breakevens, one, two, whatIf, id }: Omit<PayoffPlotProps, "targetLabel" | "expiryLabel" | "label"> & { g: Geometry; id: string }) {
  const zero = g.y(0);
  const split = `${clamp((zero / g.h) * 100, 0, 100)}%`;
  const expiry = linePath(data, "expiry", g);
  const target = linePath(data, "target", g);
  const area = expiry ? `${expiry}L${round1(g.right)} ${round1(zero)}L${round1(g.left)} ${round1(zero)}Z` : "";
  const bes = breakevenLabels(breakevens.filter((b) => b >= g.xMin && b <= g.xMax), spot, g);
  const rangeY = g.h - BOTTOM + 5;
  const rangeX = (v: number) => g.x(clamp(v, g.xMin, g.xMax));
  const bottom = g.h - BOTTOM;
  const spotX = g.x(spot);
  const spotText = `Spot ${formatStrike(Math.round(spot))}`;
  const capW = spotText.length * 6.4 + 18;
  const capX = clamp(spotX - capW / 2, 0, g.w - capW);
  return (
    <>
      <defs>
        <linearGradient id={`${id}-fill`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2={g.h}>
          <stop offset="0%" stopColor={payoffFills.profitStroke} stopOpacity={0.34} />
          <stop offset={split} stopColor={payoffFills.profitStroke} stopOpacity={0.08} />
          <stop offset={split} stopColor={payoffFills.lossStroke} stopOpacity={0.03} />
          <stop offset="100%" stopColor={payoffFills.lossStroke} stopOpacity={0.16} />
        </linearGradient>
        <linearGradient id={`${id}-line`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2={g.h}>
          <stop offset={split} stopColor={payoffFills.profitStroke} />
          <stop offset={split} stopColor={payoffFills.lossStroke} />
        </linearGradient>
      </defs>
      {g.yTicks.map((t) => (
        <g key={t}>
          {t !== 0 ? <line x1={g.left} x2={g.right} y1={g.y(t)} y2={g.y(t)} stroke={chartColors.grid} strokeWidth={1} /> : null}
          <text x={g.left - 6} y={g.y(t) + 3.5} textAnchor="end" fontSize={10.5} fill={chartColors.muted}>
            {formatCompactIN(t, { decimals: 1 })}
          </text>
        </g>
      ))}
      {g.xTicks.map((t) => (
        <text key={t} x={g.x(t)} y={g.h - 5} textAnchor="middle" fontSize={10.5} fill={chartColors.muted}>
          {formatStrike(Math.round(t))}
        </text>
      ))}
      {area ? <path d={area} fill={`url(#${id}-fill)`} /> : null}
      <line x1={g.left} x2={g.right} y1={zero} y2={zero} stroke={payoffFills.zeroLine} strokeWidth={1} />
      {/* Where IV puts the spot: a slim ruler under the plot, so the plot itself stays clear. */}
      {Number.isFinite(two.lower) ? <rect x={rangeX(two.lower)} width={Math.max(0, rangeX(two.upper) - rangeX(two.lower))} y={rangeY} height={4} rx={2} fill={chartColors.info} opacity={0.28} /> : null}
      {Number.isFinite(one.lower) ? <rect x={rangeX(one.lower)} width={Math.max(0, rangeX(one.upper) - rangeX(one.lower))} y={rangeY} height={4} rx={2} fill={chartColors.info} opacity={0.95} /> : null}
      {bes.map((b) => (
        <g key={b.v}>
          <line x1={b.at} x2={b.at} y1={TOP - 14} y2={bottom} stroke={payoffFills.breakeven} strokeDasharray="3 4" strokeWidth={1} />
          {b.free ? (
            <text x={b.at + (b.end ? -4 : 4)} y={TOP - 6} textAnchor={b.end ? "end" : "start"} fontSize={11} fontWeight={600} fill="hsl(var(--tone-orange-ink))">
              {formatStrike(Math.round(b.v))}
            </text>
          ) : null}
        </g>
      ))}
      <line x1={spotX} x2={spotX} y1={20} y2={bottom} stroke={payoffFills.spotLine} strokeWidth={1} opacity={0.7} />
      {expiry ? <path d={expiry} fill="none" stroke={`url(#${id}-line)`} strokeWidth={2.75} strokeLinejoin="round" strokeLinecap="round" /> : null}
      {target ? <path d={target} fill="none" stroke={chartColors.primary} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" /> : null}
      {bes.map((b) => (
        <circle key={b.v} cx={b.at} cy={zero} r={4} fill={chartColors.card} stroke={payoffFills.breakeven} strokeWidth={2} />
      ))}
      <rect x={capX} y={1} width={capW} height={20} rx={10} fill={chartColors.foreground} />
      <text x={capX + capW / 2} y={15} textAnchor="middle" fontSize={11} fontWeight={600} fill={chartColors.background}>
        {spotText}
      </text>
      {Number.isFinite(spotPnl) ? <circle cx={spotX} cy={g.y(spotPnl)} r={5.5} fill={chartColors.primary} stroke={chartColors.card} strokeWidth={2.5} /> : null}
      {whatIf && whatIf.spot >= g.xMin && whatIf.spot <= g.xMax ? (
        <>
          <line x1={g.x(whatIf.spot)} x2={g.x(whatIf.spot)} y1={TOP} y2={bottom} stroke={chartColors.info} strokeDasharray="4 3" strokeWidth={1} />
          {Number.isFinite(whatIf.pnl) ? <circle cx={g.x(whatIf.spot)} cy={clamp(g.y(whatIf.pnl), 6, g.h - 6)} r={5.5} fill={chartColors.card} stroke={chartColors.info} strokeWidth={2.5} /> : null}
        </>
      ) : null}
    </>
  );
});

/** The value of each line at one price. It names the lines, so the chart needs no separate legend. */
function Reading({ row, spot, targetLabel, expiryLabel }: { row: PayoffRow; spot: number; targetLabel: string; expiryLabel: string }) {
  const pct = spot > 0 ? ((row.spot - spot) / spot) * 100 : NaN;
  const cell = (label: string, v: number, line: ReactNode) => (
    <span className="min-w-0 text-right">
      <span className="flex items-center justify-end gap-1.5 text-[12px] leading-4 text-muted-foreground">
        {line}
        <span className="truncate">{label}</span>
      </span>
      <span className={`block font-num text-[17px] font-semibold leading-6 tracking-[-0.01em] tabular-nums ${v >= 0 ? "text-bullish" : "text-bearish"}`}>{formatINR(v, { decimals: 0 })}</span>
    </span>
  );
  return (
    <div className="mb-1 flex items-end justify-between gap-3" aria-hidden="true">
      <span className="shrink-0">
        <span className="block text-[12px] leading-4 text-muted-foreground">{Math.abs(pct) < 0.005 ? "If spot stays at" : `If spot moves ${formatPct(pct, { decimals: 1, signed: true })}`}</span>
        <span className="block font-num text-[17px] font-semibold leading-6 tracking-[-0.01em] tabular-nums">{formatStrike(Math.round(row.spot))}</span>
      </span>
      <span className="flex min-w-0 gap-4">
        {cell(
          expiryLabel,
          row.expiry,
          <span className="inline-flex h-[3px] w-4 shrink-0 overflow-hidden rounded-full">
            <span className="flex-1 bg-bullish" />
            <span className="flex-1 bg-bearish" />
          </span>,
        )}
        {cell(targetLabel, row.target, <span className="inline-block h-[3px] w-4 shrink-0 rounded-full bg-primary" />)}
      </span>
    </div>
  );
}

export function PayoffPlot(p: PayoffPlotProps) {
  const id = useId().replace(/:/g, "");
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [hover, setHover] = useState<number | null>(null);
  const phone = usePhone();

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const w = Math.round(el.clientWidth) || 800;
      const h = Math.round(el.clientHeight) || 300;
      setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { data } = p;
  const g = useMemo(() => (size.w ? geometry(data, size.w, size.h) : null), [data, size]);

  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const el = box.current;
    if (!g || !el) return;
    const px = clamp(e.clientX - el.getBoundingClientRect().left, g.left, g.right);
    const want = g.xMin + ((px - g.left) / (g.right - g.left)) * (g.xMax - g.xMin);
    let lo = 0;
    let hi = data.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (data[mid].spot < want) lo = mid;
      else hi = mid;
    }
    setHover(want - data[lo].spot < data[hi].spot - want ? lo : hi);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") return setHover(null);
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const step = Math.max(1, Math.round(data.length / 60)) * (e.key === "ArrowRight" ? 1 : -1);
    const from = hover ?? data.findIndex((d) => d.spot >= p.spot);
    setHover(clamp(from + step, 0, data.length - 1));
  };

  const row = hover === null ? undefined : data[hover];
  const atSpot = useMemo(() => data.reduce((a, b) => (Math.abs(b.spot - p.spot) < Math.abs(a.spot - p.spot) ? b : a)), [data, p.spot]);
  return (
    <div className="flex h-full w-full flex-col">
    {phone && !row ? (
      <p className="mb-1 flex h-10 items-center text-[13px] text-muted-foreground">Touch the chart to see profit or loss at any price.</p>
    ) : (
    <Reading row={row ?? atSpot} spot={p.spot} targetLabel={p.targetLabel} expiryLabel={p.expiryLabel} />
    )}
    <div
      ref={box}
      className="relative min-h-0 w-full flex-1 cursor-crosshair touch-pan-y rounded-[10px] focus-visible:shadow-focus focus-visible:outline-none"
      tabIndex={0}
      role="img"
      aria-label={`${p.label} Left and right arrow keys read the value at each price.`}
      onPointerDown={pick}
      onPointerMove={pick}
      // A finger always "leaves" when it lifts: keep a tapped reading until focus moves on.
      onPointerLeave={(e) => e.pointerType !== "touch" && setHover(null)}
      onKeyDown={onKeyDown}
      onBlur={() => setHover(null)}
    >
      {g ? (
        <svg data-chart-svg="" width={g.w} height={g.h} viewBox={`0 0 ${g.w} ${g.h}`} fontFamily={NUM} className="absolute inset-0 block" aria-hidden="true" style={{ fontVariantNumeric: "tabular-nums" }}>
          <Layers data={data} spot={p.spot} spotPnl={p.spotPnl} breakevens={p.breakevens} one={p.one} two={p.two} whatIf={p.whatIf} g={g} id={id} />
          {row ? (
            <g>
              <line x1={g.x(row.spot)} x2={g.x(row.spot)} y1={TOP} y2={g.h - BOTTOM} stroke={chartColors.foreground} strokeOpacity={0.45} strokeWidth={1} />
              <circle cx={g.x(row.spot)} cy={g.y(row.expiry)} r={4.5} fill={row.expiry >= 0 ? chartColors.bullish : chartColors.bearish} stroke={chartColors.card} strokeWidth={2} />
              <circle cx={g.x(row.spot)} cy={g.y(row.target)} r={4.5} fill={chartColors.primary} stroke={chartColors.card} strokeWidth={2} />
            </g>
          ) : null}
        </svg>
      ) : null}
      </div>
      <span className="sr-only" aria-live="polite">
        {row ? `${formatStrike(Math.round(row.spot))}: ${p.expiryLabel} ${formatINR(row.expiry, { decimals: 0 })}, ${p.targetLabel} ${formatINR(row.target, { decimals: 0 })}` : ""}
      </span>
    </div>
  );
}
