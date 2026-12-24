import { useId, useMemo, useState, type ReactNode, type RefObject } from "react";
import { CalendarClock, MoveHorizontal, Percent, RotateCcw, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Input } from "@/components/ui/input";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  calendarDaysBetween,
  expectedMoveFromIV,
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
import { PayoffPlot } from "./PayoffPlot";
import { buildPayoffRows, type PayoffRow } from "./payoffRows";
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
  /** The strategy's headline numbers, drawn at the top of the same card. */
  headline?: ReactNode;
}

const ZOOMS = [
  { value: "0.03", label: "±3%" },
  { value: "0.06", label: "±6%" },
  { value: "0.1", label: "±10%" },
  { value: "0.2", label: "±20%" },
] as const;
type Zoom = (typeof ZOOMS)[number]["value"];

const NO_RANGE = { lower: NaN, upper: NaN };
const YEAR_MS = 365 * 24 * 3600 * 1000;

type Row = PayoffRow;

export function PayoffChart(props: PayoffChartProps) {
  const { legs, spot, now, r, q, timeline, targetIndex, onTargetIndex, ivShift, onIvShift, atmIv, breakevens, multiExpiry, frontAt, frontExpiry, chartRef, headline } = props;
  const [zoom, setZoom] = useState<Zoom>("0.06");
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
    () => buildPayoffRows({ legs, spot, zoom: Number(zoom), breakevens, multiExpiry, frontAt, targetAt, ivShift, now, r, q, steps: narrow ? 100 : 200 }),
    [legs, spot, zoom, breakevens, multiExpiry, frontAt, targetAt, ivShift, now, r, q, narrow],
  );

  const spotPnl = useMemo(() => (legs.length ? strategyValueAt(legs, spot, { now, atDate: targetAt, ivShift, r, q, spot }) : NaN), [legs, spot, now, targetAt, ivShift, r, q]);
  const whatIfPnl = useMemo(
    () => (legs.length && spotPct !== 0 ? strategyValueAt(legs, whatIfSpot, { now, atDate: targetAt, ivShift, r, q, spot }) : spotPnl),
    [legs, spotPct, whatIfSpot, now, targetAt, ivShift, r, q, spot, spotPnl],
  );

  const whatIf = useMemo(() => (spotPct !== 0 ? { spot: whatIfSpot, pnl: whatIfPnl } : null), [spotPct, whatIfSpot, whatIfPnl]);

  const bands = useMemo(() => {
    const frontT = frontAt ? Math.max((frontAt.getTime() - now.getTime()) / YEAR_MS, 0) : 0;
    let Tt = Math.max((targetAt.getTime() - now.getTime()) / YEAR_MS, 0);
    if (Tt < 1 / (365 * 24)) Tt = frontT;
    const sigma = Math.max(atmIv + ivShift, 0.01);
    const F = forwardFromSpot(spot, Tt, r, q);
    return { one: expectedMoveFromIV(F, sigma, Tt, 1), two: expectedMoveFromIV(F, sigma, Tt, 2), T: Tt };
  }, [frontAt, now, targetAt, atmIv, ivShift, spot, r, q]);

  const crushTo = -Math.min(0.1, Math.max(0.02, Math.round(atmIv * 0.3 * 200) / 200));
  const tDays = Math.max(0, calendarDaysBetween(istDateString(now), istDateString(targetAt)));
  const targetLabel = idx === 0 ? "Today (T+0)" : target.final ? `T+${tDays} · ${formatTimeIST(targetAt)}` : `T+${tDays} close`;
  const expiryLabel = multiExpiry ? "Front expiry" : "At expiry";

  const dateText = idx === 0 ? "Now" : target.label === "At expiry" ? "At expiry" : timeLabel(targetAt);
  const changed = idx !== 0 || spotPct !== 0 || ivShift !== 0;
  const resetAll = () => {
    onTargetIndex(0);
    setSpotPct(0);
    onIvShift(0);
  };
  const label = "flex items-center gap-1.5 text-[13px] font-medium";

  return (
    <section aria-label="Payoff" className="overflow-hidden rounded-[20px] border border-border bg-card">
      <div className="space-y-3 p-3.5 sm:p-5">
        {headline}
        <div ref={chartRef} className="h-[270px] max-sm:-mx-1.5 sm:h-[clamp(320px,40vh,480px)]">
          {data.length === 0 ? (
            <div className="flex h-full items-center justify-center rounded-[14px] border border-dashed border-border px-6 text-center text-body text-muted-foreground">Add legs to see the payoff.</div>
          ) : (
            <PayoffPlot
              data={data}
              spot={spot}
              spotPnl={spotPnl}
              breakevens={breakevens}
              one={bands.T > 0 ? bands.one : NO_RANGE}
              two={bands.T > 0 ? bands.two : NO_RANGE}
              whatIf={whatIf}
              targetLabel={targetLabel}
              expiryLabel={expiryLabel}
              label={`Payoff chart. P&L at the current spot on the target date is ${formatINR(spotPnl, { decimals: 0 })}.`}
            />
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-muted-foreground">
            <LegendSwatch kind="split">{multiExpiry ? "Front expiry (later legs at model value)" : "At expiry"}</LegendSwatch>
            <LegendSwatch kind="line">{targetLabel}</LegendSwatch>
            <LegendSwatch kind="band">
              <span>IV 1σ</span> <span className="font-num">{bands.T > 0 ? `±${formatPct(bands.one.pct, { decimals: 1 })}` : ""}</span>
            </LegendSwatch>
            <LegendSwatch kind="breakeven">Breakeven</LegendSwatch>
          </div>
          <Segmented ariaLabel="Spot zoom" value={zoom} options={ZOOMS} onChange={setZoom} className="max-sm:w-full" itemClassName="max-sm:flex-1" />
        </div>
      </div>

      <div className="border-t border-border p-3.5 sm:px-5 sm:py-4" role="group" aria-label="What if">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[12px] font-semibold uppercase tracking-[0.05em] text-[hsl(var(--tone-blue-ink))]">What if</p>
            <p className="text-[13px] leading-5 text-muted-foreground">
              Spot <span className="font-num font-medium text-foreground">{formatStrike(Math.round(whatIfSpot))}</span> {idx === 0 ? "today" : target.label === "At expiry" ? "at expiry" : `on ${timeLabel(targetAt)}`}, IV{" "}
              <span className="font-num font-medium text-foreground">{formatPct((atmIv + ivShift) * 100, { decimals: 1 })}</span>
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button type="button" variant="ghost" size="icon" onClick={resetAll} disabled={!changed} aria-label="Reset what-if" title="Back to today's spot, date and IV">
              <RotateCcw />
            </Button>
            <p className={`font-num text-[24px] font-semibold leading-9 tracking-[-0.02em] tabular-nums ${!Number.isFinite(whatIfPnl) ? "text-muted-foreground" : whatIfPnl >= 0 ? "text-bullish" : "text-bearish"}`} aria-live="polite">
              {Number.isFinite(whatIfPnl) ? formatINR(whatIfPnl, { decimals: 0 }) : "—"}
            </p>
          </div>
        </div>
        <div className="mt-3 grid gap-x-6 gap-y-4 md:grid-cols-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor={`${uid}-spot`} className={label}>
                <MoveHorizontal className="h-3.5 w-3.5 text-[hsl(var(--tone-teal-ink))]" aria-hidden="true" /> Spot
              </label>
              <span className="font-num text-[13px] font-semibold tabular-nums">{formatPct(spotPct, { decimals: 1, signed: true })}</span>
            </div>
            <Slider id={`${uid}-spot`} value={[spotPct]} min={-10} max={10} step={0.25} onValueChange={([v]) => setSpotPct(v)} aria-label="What-if spot move in percent" aria-valuetext={`${formatPct(spotPct, { decimals: 2, signed: true })}, ${formatStrike(Math.round(whatIfSpot))}`} />
            <div className="flex min-h-8 items-center justify-between text-[12px] text-muted-foreground">
              <span>−10%</span>
              <Button type="button" variant="ghost" size="pill" onClick={() => setSpotPct(0)} disabled={spotPct === 0}>
                Today&apos;s spot
              </Button>
              <span>+10%</span>
            </div>
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor={`${uid}-date`} className={label}>
                <CalendarClock className="h-3.5 w-3.5 text-[hsl(var(--tone-orange-ink))]" aria-hidden="true" /> Target date
              </label>
              <span className="truncate font-num text-[13px] font-semibold tabular-nums" aria-live="polite">
                {dateText}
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
            <div className="flex min-h-8 items-center justify-between gap-2 text-[12px] text-muted-foreground">
              <span className="whitespace-nowrap font-num">{Number.isFinite(dte) ? `${dte} day${dte === 1 ? "" : "s"} left` : ""}</span>
              <Input
                type="date"
                aria-label="Jump to date"
                className="h-8 w-[8.75rem] px-2.5 font-num text-[12px] [@media(pointer:coarse)]:h-11"
                min={istDateString(now)}
                max={frontExpiry || undefined}
                value={istDateString(targetAt)}
                onChange={(e) => pickDate(e.target.value)}
                disabled={timeline.length < 2}
              />
            </div>
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor={`${uid}-iv`} className={label}>
                <Percent className="h-3.5 w-3.5 text-[hsl(var(--tone-purple-ink))]" aria-hidden="true" /> IV shift
              </label>
              <span className="font-num text-[13px] font-semibold tabular-nums">
                {ivShift >= 0 ? "+" : "−"}
                {Math.abs(ivShift * 100).toFixed(1)} pts
              </span>
            </div>
            <Slider id={`${uid}-iv`} value={[ivShift * 100]} min={-10} max={10} step={0.5} onValueChange={([v]) => onIvShift(v / 100)} aria-label="IV shift in vol points" />
            <div className="flex min-h-8 items-center justify-between gap-1 text-[12px] text-muted-foreground">
              <span>−10</span>
              <span className="flex gap-2">
                <Button type="button" variant="outline" size="pill" onClick={() => onIvShift(crushTo)} title="Typical post-event drop of about 30% of ATM IV">
                  <Zap /> IV crush
                </Button>
                <Button type="button" variant="ghost" size="pill" onClick={() => onIvShift(0)} disabled={ivShift === 0}>
                  Reset
                </Button>
              </span>
              <span>+10</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

type SwatchKind = "line" | "split" | "band" | "breakeven";

/** Legend keys drawn with the same tokens as the chart series. */
function LegendSwatch({ kind, children }: { kind: SwatchKind; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {kind === "line" && <span className="inline-block h-0.5 w-4 rounded-full bg-chart-1" aria-hidden="true" />}
      {kind === "split" && (
        <span className="inline-flex h-0.5 w-4 overflow-hidden rounded-full" aria-hidden="true">
          <span className="flex-1 bg-bullish" />
          <span className="flex-1 bg-bearish" />
        </span>
      )}
      {kind === "band" && <span className="inline-block h-1 w-4 rounded-full bg-info" aria-hidden="true" />}
      {kind === "breakeven" && <span className="inline-block h-2 w-2 rounded-full border-2 border-warning" aria-hidden="true" />}
      {children}
    </span>
  );
}
