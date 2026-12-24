/**
 * The option chain's headline: the live price, a "where price sits" track between the put and call
 * walls, and the few numbers a trader checks first. It is one plain card: only
 * the numbers, their labels and the track carry colour, so it reads as the
 * page's headline. Every figure comes from the chain model; a missing one shows a dash.
 */
import type { CSSProperties, ReactNode } from "react";
import { TrendingDown, TrendingUp } from "lucide-react";
import MetricHelp from "@/components/learn/MetricHelp";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Tone } from "@/components/ui/icon-tile";
import { cn } from "@/lib/utils";
import { expectedMoveFromIV, expectedMoveFromStraddle, formatNumberIN, formatStrike, isIndexSymbol, MINUS } from "@/lib/options";
import type { ChainModel } from "./chainModel";
import { trackScale } from "./heroTrack";

const n2 = (v: number) => formatNumberIN(v, 2, { minDecimals: 2 });
const ok = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);
const sign = (v: number) => (v > 0 ? "+" : v < 0 ? MINUS : "");

export interface DayChange {
  abs: number;
  pct: number;
}

export function HeroShell({ children, className, ...rest }: { children: ReactNode; className?: string } & Record<`aria-${string}`, unknown>) {
  return (
    <section {...rest} className={cn("chain-hero relative overflow-hidden rounded-[20px] border border-border bg-card", className)}>
      {children}
    </section>
  );
}

function Level({ side, strike, spot, index }: { side: "support" | "resistance"; strike: number; spot: number; index: boolean }) {
  const up = side === "resistance";
  // A wall on the wrong side of spot is no longer support or resistance: name it for what it is.
  const holds = ok(strike) && (up ? strike >= spot : strike <= spot);
  const name = holds ? (up ? "Resistance" : "Support") : up ? "Call wall" : "Put wall";
  const gap = ok(strike) && ok(spot) ? strike - spot : NaN;
  return (
    <div className={cn("min-w-0", up && "text-right")} title={`Strike with the most ${up ? "call" : "put"} open interest`}>
      <p className={cn("text-[11px] font-semibold uppercase leading-4 tracking-[0.05em]", up ? "text-chart-call" : "text-chart-put")}>{name}</p>
      <p className="font-num text-[17px] font-semibold leading-6 tabular-nums sm:text-[19px]">
        {ok(strike) ? formatStrike(strike) : "—"}
        {ok(gap) ? <span className="ml-1.5 text-[12px] font-medium text-muted-foreground max-[359px]:hidden">{`${sign(gap)}${formatNumberIN(Math.abs(gap), index ? 0 : 1)}`}</span> : null}
      </p>
    </div>
  );
}

function Track({ model, move, index, simple }: { model: ChainModel; move: number; index: boolean; simple: boolean }) {
  const { ce: res, pe: sup } = model.maxOiStrike;
  const lo = model.spot - move;
  const hi = model.spot + move;
  const at = trackScale([sup, res, model.spot, model.maxPain, lo, hi]);
  const left = (v: number): CSSProperties => ({ left: `${at(v)}%` });
  const between = (a: number, b: number): CSSProperties => ({ left: `${at(Math.min(a, b))}%`, width: `${Math.abs(at(b) - at(a))}%` });
  return (
    <div>
      <div
        role="img"
        aria-label={`Spot ${n2(model.spot)}. Most put open interest at ${ok(sup) ? formatStrike(sup) : "unknown"}, most call open interest at ${ok(res) ? formatStrike(res) : "unknown"}, max pain ${ok(model.maxPain) ? formatStrike(model.maxPain) : "unknown"}${ok(move) ? `, expected range ${formatNumberIN(lo, 0)} to ${formatNumberIN(hi, 0)}` : ""}.`}
        className={cn("relative", simple ? "h-9" : "h-12")}
      >
        {!simple && ok(move) && move > 0 ? <span className="chain-hero-range absolute inset-y-1 rounded-[10px]" style={between(lo, hi)} /> : null}
        <span className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 rounded-pill bg-foreground/10" />
        {ok(sup) ? <span className="absolute top-1/2 h-2 -translate-y-1/2 rounded-l-pill bg-gradient-to-r from-chart-put to-chart-put/20" style={between(sup, model.spot)} /> : null}
        {ok(res) ? <span className="absolute top-1/2 h-2 -translate-y-1/2 rounded-r-pill bg-gradient-to-l from-chart-call to-chart-call/20" style={between(model.spot, res)} /> : null}
        {ok(sup) ? <span className="absolute top-1/2 h-6 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-pill bg-chart-put" style={left(sup)} /> : null}
        {ok(res) ? <span className="absolute top-1/2 h-6 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-pill bg-chart-call" style={left(res)} /> : null}
        {!simple && ok(model.maxPain) ? <span className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[3px] bg-[hsl(var(--tone-orange-ink))] shadow-[0_0_0_2.5px_hsl(var(--card))]" style={left(model.maxPain)} /> : null}
        <span className="chain-hero-spot absolute top-1/2 h-[18px] w-[18px] -translate-x-1/2 -translate-y-1/2 rounded-full border-[5px] border-primary bg-card" style={left(model.spot)} />
      </div>
      <div className="mt-0.5 flex items-start justify-between gap-3">
        <Level side="support" strike={sup} spot={model.spot} index={index} />
        {ok(move) ? (
          <div className="min-w-0 text-center" title="One standard deviation to expiry from ATM IV: about 68% of outcomes land inside. A model estimate, not a forecast.">
            <p className="text-[11px] font-semibold uppercase leading-4 tracking-[0.05em] text-[hsl(var(--tone-blue-ink))]">
              <span className="sm:hidden">Likely range</span>
              <span className="max-sm:hidden">Expected range</span>
            </p>
            <p className="font-num text-[13px] font-medium leading-6 tabular-nums max-[359px]:text-[12px] sm:text-[15px] whitespace-nowrap">
              {formatNumberIN(lo, 0)} – {formatNumberIN(hi, 0)}
            </p>
          </div>
        ) : null}
        <Level side="resistance" strike={res} spot={model.spot} index={index} />
      </div>
    </div>
  );
}

function HeroStat({ tone, label, metric, metricValue, value, sub, hint, className, marker }: { tone: Tone; label: string; metric?: string; metricValue?: number; value: ReactNode; sub?: ReactNode; hint: string; className?: string; marker?: boolean }) {
  const name = (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] font-medium leading-4 text-[hsl(var(--stat-ink))]">
      {marker ? <span aria-hidden="true" className="h-2 w-2 rotate-45 rounded-[2px] bg-[hsl(var(--stat-ink))] max-sm:hidden" /> : null}
      {label}
    </span>
  );
  return (
    <div className={cn("min-w-0 border border-border max-sm:[&_svg]:hidden rounded-[14px] px-3 py-2 sm:px-3.5 sm:py-2.5 max-sm:px-2.5 max-[359px]:px-1.5", className)} style={{ "--stat-ink": `var(--tone-${tone}-ink)` } as CSSProperties}>
      {metric ? (
        <MetricHelp metric={metric} value={metricValue}>
          {name}
        </MetricHelp>
      ) : (
        name
      )}
      <Tooltip>
        <TooltipTrigger asChild openOnTap>
          <div tabIndex={0} aria-label={`${label}. ${hint}`} className="rounded-chip focus-visible:shadow-focus focus-visible:outline-none">
            <div className="font-num text-[15px] font-semibold leading-6 tabular-nums sm:text-[19px] sm:leading-7">{value}</div>
            {sub ? <div className="truncate text-[12px] leading-4 tabular-nums text-muted-foreground max-sm:hidden">{sub}</div> : null}
          </div>
        </TooltipTrigger>
        <TooltipContent className="max-w-[260px]">{hint}</TooltipContent>
      </Tooltip>
    </div>
  );
}

export function ChainHero({
  symbol,
  model,
  change,
  badges,
  action,
  open,
  simple = false,
  children,
}: {
  symbol: string;
  model: ChainModel;
  /** The underlying's move since the previous close, when a quote for it exists. */
  change?: DayChange | null;
  badges?: ReactNode;
  action?: ReactNode;
  /** False shows the price line only. */
  open: boolean;
  /** Price, levels and likely range only: no ratio tiles and no unexplained marks on the track. */
  simple?: boolean;
  children?: ReactNode;
}) {
  const index = isIndexSymbol(symbol);
  const pts = (v: number, dp = 0) => (index ? formatNumberIN(v, dp) : `₹${formatNumberIN(v, Math.max(dp, 1))}`);
  const F = ok(model.forward) && model.forward > 0 ? model.forward : model.spot;
  const hasIv = ok(model.atmIv) && model.atmIv > 0;
  const em = hasIv ? expectedMoveFromIV(F, model.atmIv / 100, model.T) : null;
  const day = hasIv ? expectedMoveFromIV(F, model.atmIv / 100, 1 / 365) : null;
  const emS = ok(model.straddle.straddle) ? expectedMoveFromStraddle(model.straddle.straddle, model.spot) : null;
  const move = ok(em?.move) ? em.move : NaN;
  const pain = model.maxPain - model.spot;
  const hasSpot = ok(model.spot) && model.spot > 0;
  const Arrow = change && change.abs < 0 ? TrendingDown : TrendingUp;

  return (
    <HeroShell aria-label="Chain summary">
      <div className="relative p-3.5 sm:px-5 sm:py-4">
        {action ? <div className="absolute right-3.5 top-2.5 sm:right-5 sm:top-3">{action}</div> : null}
        <div className={cn("grid gap-3 lg:items-center lg:gap-10", open && "lg:grid-cols-[minmax(220px,auto)_1fr]")}>
          <div className={cn("min-w-0", !open && "flex flex-wrap items-center gap-x-4 gap-y-1 pr-28")}>
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-semibold text-foreground/85">
                {symbol}
                <span className="sr-only"> spot</span>
              </span>
              {badges}
            </div>
            <div className={cn("flex flex-wrap items-baseline gap-x-3", open && "lg:mt-1 lg:block")}>
              <p className={cn("font-num font-semibold tabular-nums tracking-[-0.03em]", open ? "text-[32px] leading-10 lg:text-[44px] lg:leading-[52px]" : "text-[22px] leading-8")}>{hasSpot ? n2(model.spot) : "—"}</p>
              {change ? (
                <p className={cn("inline-flex items-center gap-1.5 text-[14px] font-semibold tabular-nums", change.abs > 0 ? "text-bullish" : change.abs < 0 ? "text-bearish" : "text-muted-foreground")}>
                  <Arrow className="h-4 w-4" aria-hidden="true" />
                  {`${sign(change.abs)}${n2(Math.abs(change.abs))} (${sign(change.pct)}${Math.abs(change.pct).toFixed(2)}%)`}
                </p>
              ) : null}
            </div>
          </div>
          {open && hasSpot ? (
            <div className="min-w-0 lg:pt-6">
              <Track model={model} move={move} index={index} simple={simple} />
            </div>
          ) : null}
        </div>

        {open && !simple ? (
          <div className="mt-3 grid grid-cols-4 gap-1.5 sm:grid-cols-5 sm:gap-2.5">
            <HeroStat
              tone="purple"
              label="ATM IV"
              metric="ivr"
              metricValue={hasIv ? model.atmIv : undefined}
              value={hasIv ? `${model.atmIv.toFixed(1)}%` : "—"}
              sub={ok(day?.move) ? `±${pts(day.move)} a day` : undefined}
              hint="Implied volatility at the forward, interpolated between the two nearest strikes. The daily figure is the one standard deviation move over one calendar day at this IV."
            />
            <HeroStat
              tone="teal"
              label="PCR"
              metric="pcr"
              metricValue={ok(model.pcrOi) ? model.pcrOi : undefined}
              value={ok(model.pcrOi) ? model.pcrOi.toFixed(2) : "—"}
              sub={ok(model.pcrChgOi) ? `Today's OI ${model.pcrChgOi.toFixed(2)}` : model.pcrOi >= 1 ? "More puts than calls" : "More calls than puts"}
              hint="Put-call ratio: put OI ÷ call OI across all strikes. Above 1 often reads as put writing (support). Today's OI uses the day's change, shown only when both sides added OI."
            />
            <HeroStat
              tone="orange"
              marker
              label="Max pain"
              metric="maxPain"
              metricValue={ok(model.maxPain) ? model.maxPain : undefined}
              value={ok(model.maxPain) ? formatStrike(model.maxPain) : "—"}
              sub={ok(pain) ? `${sign(Math.round(pain))}${pts(Math.abs(pain))} from spot` : undefined}
              hint="Settlement strike where option writers pay out the least. The orange diamond on the track."
            />
            <HeroStat
              className="max-sm:hidden"
              tone="pink"
              label="ATM straddle"
              metric="straddle"
              value={ok(model.straddle.straddle) ? `₹${n2(model.straddle.straddle)}` : "—"}
              sub={ok(model.straddle.straddlePct) ? `${model.straddle.straddlePct.toFixed(2)}% of spot` : undefined}
              hint={`CE + PE at ${ok(model.straddle.strike) ? formatStrike(model.straddle.strike) : "ATM"} (mid prices when quotes exist)`}
            />
            <HeroStat
              tone="blue"
              label="Move"
              metric="em"
              value={ok(move) ? `±${pts(move)}` : "—"}
              sub={ok(emS?.move) ? `Straddle says ±${pts(emS.move)}` : undefined}
              hint="One standard deviation to expiry from ATM IV: about 68% of outcomes inside. The straddle figure (ATM straddle × 0.85) is roughly a 50% band. Both are model estimates, not forecasts."
            />
          </div>
        ) : null}
        {children}
      </div>
    </HeroShell>
  );
}
