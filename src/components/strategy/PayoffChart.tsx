import { useMemo, useState, type ReactNode, type RefObject } from "react";
import { CalendarClock, MoveHorizontal, Percent, RotateCcw, Zap } from "lucide-react";
import { Reveal } from "@/components/ui/reveal";
import { usePhone } from "./usePhone";
import { Button } from "@/components/ui/button";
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
import { DateJump } from "./DateJump";
import { Segmented } from "./Segmented";
import { StepSlider } from "./StepSlider";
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
  { value: "fit", label: "Fit", title: "Breakevens, strikes and the likely range" },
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
  const [zoom, setZoom] = useState<Zoom>("fit");
  const narrow = useIsMobile();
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

  /** "Fit" shows what matters (strikes, breakevens, the 2σ range), rounded so small moves do not rescale it. */
  const halfWidth = useMemo(() => {
    if (zoom !== "fit") return Number(zoom);
    if (!(spot > 0)) return 0.06;
    const T = frontAt ? Math.max((frontAt.getTime() - now.getTime()) / YEAR_MS, 1 / 365) : 1 / 52;
    const sigma = expectedMoveFromIV(spot, Math.max(atmIv, 0.01), T, 2);
    const far = [...breakevens, ...legs.filter((l) => l.type !== "FUT").map((l) => l.strike), sigma.lower, sigma.upper].filter(Number.isFinite).map((v) => Math.abs(v / spot - 1));
    return Math.min(0.3, Math.max(0.015, Math.ceil(Math.max(...far, 0) * 1.12 * 200) / 200));
  }, [zoom, spot, frontAt, now, atmIv, breakevens, legs]);

  const data = useMemo<Row[]>(
    () => buildPayoffRows({ legs, spot, zoom: halfWidth, breakevens, multiExpiry, frontAt, targetAt, ivShift, now, r, q, steps: narrow ? 100 : 200 }),
    [legs, spot, halfWidth, breakevens, multiExpiry, frontAt, targetAt, ivShift, now, r, q, narrow],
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

  const phone = usePhone();
  const zoomControl = <Segmented ariaLabel="Spot zoom" value={zoom} options={ZOOMS} onChange={setZoom} className="max-sm:w-full" itemClassName="max-sm:flex-1 max-sm:px-1" />;
  return (
    <section aria-label="Payoff" className="overflow-hidden rounded-[20px] border border-border bg-card">
      <div className="space-y-3 p-3.5 sm:p-5">
        {headline}
        <div ref={chartRef} className="h-[330px] sm:h-[clamp(360px,44vh,520px)]">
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
          <span className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">
            <span className="inline-block h-1 w-4 rounded-full bg-info" aria-hidden="true" />
            <span>
              Likely range <span className="font-num">{bands.T > 0 ? `±${formatPct(bands.one.pct, { decimals: 1 })}` : ""}</span> (IV 1σ)
            </span>
          </span>
          {phone ? null : zoomControl}
        </div>
      </div>

      <div className="border-t border-border px-3.5 py-1.5 sm:p-5" role="group" aria-label="What if">
        <Reveal look="line" label="What if the price or date changes?">
        {phone ? <div className="mb-3">{zoomControl}</div> : null}
        <div className="flex items-center justify-between gap-3">
          <h3 className="max-sm:sr-only text-[17px] font-semibold leading-6 tracking-[-0.01em]">What if…</h3>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onIvShift(crushTo)} aria-pressed={ivShift === crushTo} title="Typical post-event drop of about 30% of ATM IV">
              <Zap className="text-[hsl(var(--tone-purple-ink))]" aria-hidden="true" /> IV crush
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={resetAll} disabled={!changed} title="Back to today's spot, date and IV">
              <RotateCcw aria-hidden="true" /> Reset
            </Button>
          </div>
        </div>
        <div className="mt-2" aria-live="polite">
          <p className={`font-num text-[34px] font-semibold leading-10 tracking-[-0.03em] tabular-nums ${!Number.isFinite(whatIfPnl) ? "text-muted-foreground" : whatIfPnl >= 0 ? "text-bullish" : "text-bearish"}`}>{Number.isFinite(whatIfPnl) ? formatINR(whatIfPnl, { decimals: 0 }) : "—"}</p>
          <p className="text-[13px] leading-5 text-muted-foreground">
            with spot at <span className="font-num font-medium text-foreground">{formatStrike(Math.round(whatIfSpot))}</span> {idx === 0 ? "today" : target.label === "At expiry" ? "at expiry" : `on ${timeLabel(targetAt)}`} and IV{" "}
            <span className="font-num font-medium text-foreground">{formatPct((atmIv + ivShift) * 100, { decimals: 1 })}</span>
          </p>
        </div>
        <div className="mt-3 grid gap-x-8 gap-y-3 md:grid-cols-3">
          <StepSlider
            icon={<MoveHorizontal className="h-4 w-4 text-[hsl(var(--tone-teal-ink))]" aria-hidden="true" />}
            label="Spot"
            value={spotPct}
            min={-10}
            max={10}
            step={0.25}
            nudge={0.5}
            onChange={setSpotPct}
            ariaLabel="What-if spot move in percent"
            valueText={`${formatPct(spotPct, { decimals: 2, signed: true })}, ${formatStrike(Math.round(whatIfSpot))}`}
            readout={formatPct(spotPct, { decimals: 2, signed: true })}
          />
          <StepSlider
            icon={<CalendarClock className="h-4 w-4 text-[hsl(var(--tone-orange-ink))]" aria-hidden="true" />}
            label="Date"
            value={idx}
            min={0}
            max={Math.max(timeline.length - 1, 0)}
            step={1}
            onChange={onTargetIndex}
            ariaLabel="Target date"
            valueText={target.label}
            disabled={timeline.length < 2}
            readout={
              <>
                <span className="whitespace-nowrap text-[13px] font-medium text-muted-foreground">{Number.isFinite(dte) ? `${dte}d left` : ""}</span>
                <DateJump value={istDateString(targetAt)} min={istDateString(now)} max={frontExpiry} onPick={pickDate} disabled={timeline.length < 2}>
                  {dateText}
                </DateJump>
              </>
            }
          />
          <StepSlider
            icon={<Percent className="h-4 w-4 text-[hsl(var(--tone-purple-ink))]" aria-hidden="true" />}
            label="IV change"
            value={Math.round(ivShift * 1000) / 10}
            min={-10}
            max={10}
            step={0.5}
            onChange={(v) => onIvShift(v / 100)}
            ariaLabel="IV shift in vol points"
            readout={`${ivShift >= 0 ? "+" : "−"}${Math.abs(ivShift * 100).toFixed(1)} pts`}
          />
        </div>
        </Reveal>
      </div>
    </section>
  );
}
