import { useId, useMemo, useState, type ReactNode, type RefObject } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipProps,
} from "recharts";
import { CalendarClock, Crosshair, LineChart as LineChartIcon, MoveHorizontal, Percent, RotateCcw, Zap } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Input } from "@/components/ui/input";
import { useIsMobile } from "@/hooks/use-mobile";
import { InkCapsuleLabel } from "@/components/charts/InkCapsuleLabel";
import { axisProps, chartColors, gridProps, payoffFills, tooltipCursor, tooltipStyle, zeroCrossOffset } from "@/lib/chartTheme";
import {
  calendarDaysBetween,
  expectedMoveFromIV,
  formatCompactIN,
  formatINR,
  formatPct,
  formatStrike,
  formatTimeIST,
  forwardFromSpot,
  istDateString,
  strategyValueAt,
  type Leg,
} from "@/lib/options";
import { Segmented } from "./Segmented";
import { buildPayoffRows, niceTicks, type PayoffRow } from "./payoffRows";
import { timeLabel, type TimePoint } from "./strategyState";
import { daysToExpiry } from "@/lib/strategyLab/heatmap";

export interface PayoffChartProps {
  legs: Leg[];
  spot: number;
  now: Date;
  r: number;
  q: number;
  timeline: TimePoint[];
  targetIndex: number;
  onTargetIndex: (i: number) => void;
  /** Parallel IV shift in decimal vol points. */
  ivShift: number;
  onIvShift: (v: number) => void;
  /** Decimal ATM IV (front expiry). */
  atmIv: number;
  breakevens: number[];
  multiExpiry: boolean;
  frontAt: Date | null;
  frontExpiry: string;
  chartRef?: RefObject<HTMLDivElement>;
  badge?: ReactNode;
}

const ZOOMS = [
  { value: "0.03", label: "±3%" },
  { value: "0.06", label: "±6%" },
  { value: "0.1", label: "±10%" },
  { value: "0.2", label: "±20%" },
] as const;
type Zoom = (typeof ZOOMS)[number]["value"];

const YEAR_MS = 365 * 24 * 3600 * 1000;

type Row = PayoffRow;

export function PayoffChart(props: PayoffChartProps) {
  const { legs, spot, now, r, q, timeline, targetIndex, onTargetIndex, ivShift, onIvShift, atmIv, breakevens, multiExpiry, frontAt, frontExpiry, chartRef, badge } = props;
  const [zoom, setZoom] = useState<Zoom>("0.06");
  // Phones: the in-plot "IV 1σ" label collides with the spot label and is already in the legend.
  const narrow = useIsMobile();
  const uid = useId().replace(/:/g, "");
  const idx = Math.max(0, Math.min(targetIndex, timeline.length - 1));
  const target = timeline[idx] ?? { at: now, label: "Now", final: false };
  const targetAt = target.at;
  /** What-if spot move in percent of today's spot. */
  const [spotPct, setSpotPct] = useState(0);
  const whatIfSpot = Math.round(spot * (1 + spotPct / 100) * 100) / 100;
  const dte = frontExpiry ? daysToExpiry(targetAt, frontExpiry) : NaN;
  const pickDate = (iso: string) => {
    if (!iso) return;
    const i = timeline.findIndex((p) => istDateString(p.at) >= iso);
    onTargetIndex(i >= 0 ? i : timeline.length - 1);
  };

  const data = useMemo<Row[]>(
    () => buildPayoffRows({ legs, spot, zoom: Number(zoom), breakevens, multiExpiry, frontAt, targetAt, ivShift, now, r, q }),
    [legs, spot, zoom, breakevens, multiExpiry, frontAt, targetAt, ivShift, now, r, q],
  );

  // Split the at-expiry fill and stroke where P&L crosses zero: green above, red below.
  const offset = useMemo(() => zeroCrossOffset(data.map((d) => d.expiry)), [data]);
  const spotPnl = useMemo(() => (legs.length ? strategyValueAt(legs, spot, { now, atDate: targetAt, ivShift, r, q, spot }) : NaN), [legs, spot, now, targetAt, ivShift, r, q]);
  const whatIfPnl = useMemo(
    () => (legs.length && spotPct !== 0 ? strategyValueAt(legs, whatIfSpot, { now, atDate: targetAt, ivShift, r, q, spot }) : spotPnl),
    [legs, spotPct, whatIfSpot, now, targetAt, ivShift, r, q, spot, spotPnl],
  );

  const bands = useMemo(() => {
    const frontT = frontAt ? Math.max((frontAt.getTime() - now.getTime()) / YEAR_MS, 0) : 0;
    let Tt = Math.max((targetAt.getTime() - now.getTime()) / YEAR_MS, 0);
    if (Tt < 1 / (365 * 24)) Tt = frontT;
    const sigma = Math.max(atmIv + ivShift, 0.01);
    const F = forwardFromSpot(spot, Tt, r, q);
    return { one: expectedMoveFromIV(F, sigma, Tt, 1), two: expectedMoveFromIV(F, sigma, Tt, 2), T: Tt };
  }, [frontAt, now, targetAt, atmIv, ivShift, spot, r, q]);

  const xMin = data[0]?.spot ?? 0;
  const xMax = data[data.length - 1]?.spot ?? 0;
  const clamp = (v: number) => Math.min(Math.max(v, xMin), xMax);
  const crushTo = -Math.min(0.1, Math.max(0.02, Math.round(atmIv * 0.3 * 200) / 200));
  const flat = data.length > 0 && data.every((d) => d.expiry === data[0].expiry);
  const flatTone = (data[0]?.expiry ?? 0) >= 0 ? payoffFills.profitStroke : payoffFills.lossStroke;
  const tDays = Math.max(0, calendarDaysBetween(istDateString(now), istDateString(targetAt)));
  const targetLabel = idx === 0 ? "Today (T+0)" : target.final ? `T+${tDays} · ${formatTimeIST(targetAt)}` : `T+${tDays} close`;
  const expiryLabel = multiExpiry ? "Front expiry" : "At expiry";

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            <LineChartIcon className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Payoff
            {badge}
          </CardTitle>
          <Segmented ariaLabel="Spot zoom" value={zoom} options={ZOOMS} onChange={setZoom} />
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-3 md:grid-cols-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-body-sm">
              <label htmlFor={`${uid}-date`} className="flex items-center gap-1 font-medium">
                <CalendarClock className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" /> Target date
              </label>
              <span className="truncate font-num text-muted-foreground" aria-live="polite">
                {idx === 0 ? "Now" : target.label === "At expiry" ? "At expiry" : timeLabel(targetAt)}
              </span>
            </div>
            <Slider
              id={`${uid}-date`}
              value={[idx]}
              min={0}
              max={Math.max(timeline.length - 1, 0)}
              step={1}
              onValueChange={([v]) => onTargetIndex(v)}
              aria-label="Target date"
              aria-valuetext={target.label}
              disabled={timeline.length < 2}
            />
            <div className="flex justify-between text-[10px] text-muted-foreground">
              <span>Now</span>
              <span className="font-num">{Number.isFinite(dte) ? `${dte} day${dte === 1 ? "" : "s"} to expiry` : ""}</span>
              <span>Expiry</span>
            </div>
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-body-sm">
              <label htmlFor={`${uid}-spot`} className="flex items-center gap-1 font-medium">
                <MoveHorizontal className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" /> Spot
              </label>
              <span className={`font-num ${spotPct > 0 ? "text-info" : spotPct < 0 ? "text-warning" : "text-muted-foreground"}`}>
                {formatStrike(Math.round(whatIfSpot))} · {formatPct(spotPct, { decimals: 1, signed: true })}
              </span>
            </div>
            <Slider id={`${uid}-spot`} value={[spotPct]} min={-10} max={10} step={0.25} onValueChange={([v]) => setSpotPct(v)} aria-label="What-if spot move in percent" aria-valuetext={`${formatPct(spotPct, { decimals: 2, signed: true })}, ${formatStrike(Math.round(whatIfSpot))}`} />
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] text-muted-foreground">−10%</span>
              <Button type="button" variant="ghost" size="pill" onClick={() => setSpotPct(0)} disabled={spotPct === 0}>
                <RotateCcw /> Today&apos;s spot
              </Button>
              <span className="text-[10px] text-muted-foreground">+10%</span>
            </div>
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-body-sm">
              <label htmlFor={`${uid}-iv`} className="flex items-center gap-1 font-medium">
                <Percent className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" /> IV shift
              </label>
              <div className="flex items-center gap-1">
                <span className={`font-num ${ivShift > 0 ? "text-info" : ivShift < 0 ? "text-warning" : "text-muted-foreground"}`}>
                  {ivShift >= 0 ? "+" : "−"}
                  {Math.abs(ivShift * 100).toFixed(1)} pts · IV {((atmIv + ivShift) * 100).toFixed(1)}%
                </span>
              </div>
            </div>
            <Slider id={`${uid}-iv`} value={[ivShift * 100]} min={-10} max={10} step={0.5} onValueChange={([v]) => onIvShift(v / 100)} aria-label="IV shift in vol points" />
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] text-muted-foreground">−10</span>
              <div className="flex gap-1">
                <Button type="button" variant="secondary" size="pill" onClick={() => onIvShift(crushTo)} title="Typical post-event drop of about 30% of ATM IV">
                  <Zap /> IV crush
                </Button>
                <Button type="button" variant="ghost" size="pill" onClick={() => onIvShift(0)} disabled={ivShift === 0}>
                  <RotateCcw /> Reset
                </Button>
              </div>
              <span className="text-[10px] text-muted-foreground">+10</span>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-2 rounded-md bg-control-track px-3 py-2 text-body-sm sm:flex-row sm:items-center" aria-label="What-if point">
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            <Crosshair className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="min-w-0">
              What-if: <span className="font-num font-medium">{formatStrike(Math.round(whatIfSpot))}</span> on <span className="font-num">{idx === 0 ? "today" : target.label === "At expiry" ? "expiry" : timeLabel(targetAt)}</span>, IV{" "}
              <span className="font-num">{formatPct((atmIv + ivShift) * 100, { decimals: 1 })}</span>
              {" → "}
              <span className={`font-num font-semibold ${whatIfPnl >= 0 ? "text-bullish" : "text-bearish"}`} aria-live="polite">
                {formatINR(whatIfPnl, { decimals: 0 })}
              </span>
            </span>
          </span>
          <label className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
            <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
            <Input
              type="date"
              aria-label="Jump to date"
              className="h-8 w-[9.5rem] font-num"
              min={istDateString(now)}
              max={frontExpiry || undefined}
              value={istDateString(targetAt)}
              onChange={(e) => pickDate(e.target.value)}
              disabled={timeline.length < 2}
            />
          </label>
        </div>

        <div ref={chartRef} className="h-[300px] sm:h-[clamp(360px,42vh,520px)]" role="img" aria-label={`Payoff chart. P&L at the current spot on the target date is ${formatINR(spotPnl, { decimals: 0 })}.`}>
          {data.length === 0 ? (
            <div className="flex h-full items-center justify-center rounded-md bg-control-track text-body text-muted-foreground">Add legs to see the payoff.</div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={data} margin={{ top: 26, right: 12, bottom: 4, left: 0 }}>
                <defs>
                  <linearGradient id={`${uid}-fill`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset={0} stopColor={payoffFills.profitStroke} stopOpacity={0.2} />
                    <stop offset={offset} stopColor={payoffFills.profitStroke} stopOpacity={0.06} />
                    <stop offset={offset} stopColor={payoffFills.lossStroke} stopOpacity={0.06} />
                    <stop offset={1} stopColor={payoffFills.lossStroke} stopOpacity={0.2} />
                  </linearGradient>
                  <linearGradient id={`${uid}-stroke`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset={offset} stopColor={payoffFills.profitStroke} />
                    <stop offset={offset} stopColor={payoffFills.lossStroke} />
                  </linearGradient>
                </defs>
                <CartesianGrid {...gridProps} />
                {Number.isFinite(bands.two.lower) && bands.T > 0 && (
                  <ReferenceArea x1={clamp(bands.two.lower)} x2={clamp(bands.two.upper)} fill={payoffFills.expectedMoveBand} fillOpacity={1} ifOverflow="hidden" />
                )}
                {Number.isFinite(bands.one.lower) && bands.T > 0 && (
                  <ReferenceArea
                    x1={clamp(bands.one.lower)}
                    x2={clamp(bands.one.upper)}
                    fill={payoffFills.expectedMoveBand}
                    fillOpacity={1}
                    ifOverflow="hidden"
                    label={narrow ? undefined : { value: "IV 1σ", position: "insideTopLeft", fill: chartColors.info, fontSize: 10 }}
                  />
                )}
                <XAxis
                  {...axisProps}
                  dataKey="spot"
                  type="number"
                  domain={["dataMin", "dataMax"]}
                  tickFormatter={(v: number) => formatStrike(Math.round(v))}
                  ticks={niceTicks(xMin, xMax)}
                />
                <YAxis {...axisProps} width={58} tickFormatter={(v: number) => formatCompactIN(v, { decimals: 1 })} />
                <Tooltip content={<PayoffTooltip spot={spot} targetLabel={targetLabel} expiryLabel={expiryLabel} />} cursor={tooltipCursor} />
                <ReferenceLine y={0} stroke={payoffFills.zeroLine} strokeWidth={1} />
                <ReferenceLine
                  x={spot}
                  stroke={payoffFills.spotLine}
                  strokeWidth={1}
                  label={<InkCapsuleLabel value={`Spot ${formatStrike(Math.round(spot))}`} />}
                />
                {breakevens
                  .filter((b) => b >= xMin && b <= xMax)
                  .map((b, i, list) => (
                    <ReferenceLine
                      key={b}
                      x={b}
                      stroke={payoffFills.breakeven}
                      strokeDasharray="3 3"
                      // Labels point away from spot so neighbouring breakevens never overlap; on phones
                      // with more than two they are dropped (the Breakevens tile lists them).
                      label={
                        narrow && list.length > 2
                          ? undefined
                          : {
                              value: narrow ? formatStrike(Math.round(b)) : `BE ${formatStrike(Math.round(b))}`,
                              position: b < spot ? "insideBottomRight" : "insideBottomLeft",
                              fill: chartColors.warning,
                              fontSize: 9,
                              offset: 4 + (list.length > 2 ? (i % 2) * 12 : 0),
                            }
                      }
                    />
                  ))}
                <Area
                  type="linear"
                  dataKey="expiry"
                  baseValue={0}
                  stroke={flat ? flatTone : `url(#${uid}-stroke)`}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  fill={flat ? (flatTone === payoffFills.profitStroke ? payoffFills.profit : payoffFills.loss) : `url(#${uid}-fill)`}
                  dot={false}
                  activeDot={{ r: 4, stroke: chartColors.card, strokeWidth: 2 }}
                  isAnimationActive={false}
                  name={expiryLabel}
                />
                <Line
                  type="monotone"
                  dataKey="target"
                  stroke={chartColors.primary}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  dot={false}
                  activeDot={{ r: 4, fill: chartColors.primary, stroke: chartColors.card, strokeWidth: 2 }}
                  isAnimationActive={false}
                  name={targetLabel}
                />
                {spotPct !== 0 && whatIfSpot >= xMin && whatIfSpot <= xMax && (
                  <ReferenceLine x={whatIfSpot} stroke={chartColors.info} strokeDasharray="4 3" strokeWidth={1} />
                )}
                {spotPct !== 0 && Number.isFinite(whatIfPnl) && whatIfSpot >= xMin && whatIfSpot <= xMax && (
                  <ReferenceDot x={whatIfSpot} y={Math.round(whatIfPnl)} r={4.5} fill={chartColors.info} stroke={chartColors.card} strokeWidth={2} ifOverflow="extendDomain" />
                )}
                {Number.isFinite(spotPnl) && (
                  <ReferenceDot x={spot} y={Math.round(spotPnl)} r={5} fill={spotPnl >= 0 ? chartColors.bullish : chartColors.bearish} stroke={chartColors.card} strokeWidth={2} ifOverflow="extendDomain" />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-body-sm text-muted-foreground">
          <LegendSwatch kind="line" label={targetLabel} />
          <LegendSwatch kind="split" label={multiExpiry ? "Front expiry (later legs at model value)" : "At expiry"} />
          <LegendSwatch kind="band" label={`IV 1σ / 2σ expected move${bands.T > 0 ? ` (±${formatPct(bands.one.pct, { decimals: 1 })})` : ""}`} />
          <LegendSwatch kind="breakeven" label="Breakeven" />
          <span className="ml-auto font-num">
            P&L at spot: <span className={spotPnl >= 0 ? "text-bullish" : "text-bearish"}>{formatINR(spotPnl, { decimals: 0 })}</span>
          </span>
        </div>
      </CardContent>
    </Card>
  );
}

type SwatchKind = "line" | "split" | "band" | "breakeven";

/** Legend keys drawn with the same tokens as the chart series. */
function LegendSwatch({ kind, label }: { kind: SwatchKind; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {kind === "line" && <span className="inline-block h-0.5 w-4 rounded-full bg-chart-1" aria-hidden="true" />}
      {kind === "split" && (
        <span className="inline-flex h-2.5 w-3 flex-col overflow-hidden rounded-[2px]" aria-hidden="true">
          <span className="flex-1 bg-bullish/60" />
          <span className="flex-1 bg-bearish/60" />
        </span>
      )}
      {kind === "band" && <span className="inline-block h-2 w-3 rounded-[2px] bg-info/25" aria-hidden="true" />}
      {kind === "breakeven" && <span className="inline-block h-2.5 w-0 border-l border-dashed border-warning" aria-hidden="true" />}
      {label}
    </span>
  );
}

function PayoffTooltip({ active, payload, spot, targetLabel, expiryLabel }: TooltipProps<number, string> & { spot: number; targetLabel: string; expiryLabel: string }) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload as Row | undefined;
  if (!row) return null;
  const pct = spot > 0 ? ((row.spot - spot) / spot) * 100 : NaN;
  return (
    <div style={tooltipStyle} className="min-w-[170px]">
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <span className="font-num font-[550]">{formatStrike(Math.round(row.spot))}</span>
        <span className="font-num text-[11px] text-muted-foreground">{formatPct(pct, { decimals: 2, signed: true })}</span>
      </div>
      <div className="flex justify-between gap-3 text-body-sm">
        <span className="flex items-center gap-1 text-muted-foreground">
          <span className="inline-block h-0.5 w-2.5 rounded-full bg-chart-1" aria-hidden="true" />
          {targetLabel}
        </span>
        <span className={`font-num font-semibold ${row.target >= 0 ? "text-bullish" : "text-bearish"}`}>{formatINR(row.target, { decimals: 0 })}</span>
      </div>
      <div className="flex justify-between gap-3 text-body-sm">
        <span className="text-muted-foreground">{expiryLabel}</span>
        <span className={`font-num ${row.expiry >= 0 ? "text-bullish" : "text-bearish"}`}>{formatINR(row.expiry, { decimals: 0 })}</span>
      </div>
    </div>
  );
}
