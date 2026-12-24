import { useId, useState, type ReactNode } from "react";
import { BarChart3, ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { BuildupBadge } from "@/components/ui/buildup-badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import MetricHelp from "@/components/learn/MetricHelp";
import { cn } from "@/lib/utils";
import {
  expectedMoveFromIV,
  expectedMoveFromStraddle,
  formatDateIST,
  formatNumberIN,
  formatStrike,
  isIndexSymbol,
  MINUS,
} from "@/lib/options";
import type { BuildupCounts, ChainModel } from "./chainModel";
import type { GammaLevels } from "./gammaLevels";
import { SourceBadge, type SourceBadgeProps } from "./SourceBadge";
import { touchHitArea } from "@/components/ui/touch-target";
import { readStatsOpen, writeStatsOpen } from "./chainStatsPref";

export interface ChainSummaryBarProps {
  symbol: string;
  model: ChainModel;
  lotSize: number;
  lotEffectiveFrom?: string;
  dte: string;
  source: SourceBadgeProps;
  /** Gamma walls and flip from the GEX model (null when unavailable). */
  gamma?: GammaLevels | null;
  /** Legs per OI build-up class on each side. */
  buildup?: { ce: BuildupCounts; pe: BuildupCounts };
}

type Tone = "bullish" | "bearish" | "warning" | "primary";

/**
 * One grouped box with hairline dividers between the stats (macOS inspector / Stocks style),
 * instead of a row of separately shadowed tiles. The 1px gaps show the separator colour.
 */
const STAT_GRID = "grid gap-px overflow-hidden rounded-tile border border-border bg-border";

interface StatProps {
  label: string;
  /** Learn metric id: wraps the label in MetricHelp. */
  metric?: string;
  metricValue?: number | string;
  value: ReactNode;
  sub?: ReactNode;
  hint: string;
  tone?: Tone;
  className?: string;
}

function Stat({ label, metric, metricValue, value, sub, hint, tone, className }: StatProps) {
  const labelEl = (
    <span className="text-label leading-tight text-muted-foreground [overflow-wrap:anywhere]">{label}</span>
  );
  return (
    <div className={cn("min-w-0 bg-card px-4 py-3 max-sm:px-3 max-sm:py-2.5", className)}>
      <div className="flex min-w-0 items-center">
        {metric ? (
          <MetricHelp metric={metric} value={metricValue}>
            {labelEl}
          </MetricHelp>
        ) : (
          labelEl
        )}
      </div>
      <Tooltip>
        <TooltipTrigger asChild openOnTap>
          <div
            tabIndex={0}
            aria-label={`${label}. ${hint}`}
            className="mt-0.5 rounded-chip focus-visible:shadow-focus focus-visible:outline-none"
          >
            <div
              className={cn(
                "font-num text-[20px] font-[550] tabular-nums leading-[26px] tracking-[-0.005em] text-foreground [overflow-wrap:anywhere] max-sm:text-[17px] max-sm:leading-[22px]",
                tone === "bullish" && "text-bullish",
                tone === "bearish" && "text-bearish",
                tone === "warning" && "text-warning",
                tone === "primary" && "text-primary-ink",
              )}
            >
              {value}
            </div>
            {sub ? (
              <div className="text-body-sm tabular-nums text-muted-foreground [overflow-wrap:anywhere]">{sub}</div>
            ) : null}
          </div>
        </TooltipTrigger>
        <TooltipContent className="max-w-[260px]">{hint}</TooltipContent>
      </Tooltip>
    </div>
  );
}

function MethodTag({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex h-[15px] shrink-0 items-center whitespace-nowrap rounded-chip bg-control-track px-1 align-middle text-micro font-semibold text-muted-foreground">
      {children}
    </span>
  );
}

const n2 = (v: number) => formatNumberIN(v, 2, { minDecimals: 2 });
const ok = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);
/** Whole points with a sign; rounds first so a 0.1-point gap reads "0", not "−0". */
const signed0 = (v: number) => {
  const r = Math.round(v);
  return `${r > 0 ? "+" : r < 0 ? MINUS : ""}${formatNumberIN(Math.abs(r), 0)}`;
};

export function ChainSummaryBar({
  symbol,
  model,
  lotSize,
  lotEffectiveFrom,
  dte,
  source,
  gamma,
  buildup,
}: ChainSummaryBarProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(readStatsOpen);
  const moreId = useId();
  const statsId = useId();
  const basis = ok(model.synthFuture) && ok(model.spot) ? model.synthFuture - model.spot : NaN;
  // Index moves read in points; a stock's in rupees (a "±12 pts" move on a ₹1,258 share is ₹12).
  const index = isIndexSymbol(symbol);
  const moveAbs = (v: number) => (index ? `${formatNumberIN(v, 0)} pts` : `₹${formatNumberIN(v, 2)}`);
  const moveSigned = (v: number) => {
    if (index) return `${signed0(v)} pts`;
    const r = Math.round(v * 100) / 100;
    return `${r > 0 ? "+" : r < 0 ? MINUS : ""}₹${formatNumberIN(Math.abs(r), 2)}`;
  };
  const pcrTone = ok(model.pcrOi)
    ? model.pcrOi >= 1
      ? "bullish"
      : model.pcrOi < 0.7
        ? "bearish"
        : undefined
    : undefined;
  const F = ok(model.forward) && model.forward > 0 ? model.forward : model.spot;
  const emIv = ok(model.atmIv) ? expectedMoveFromIV(F, model.atmIv / 100, model.T) : null;
  const emDay = ok(model.atmIv) ? expectedMoveFromIV(F, model.atmIv / 100, 1 / 365) : null;
  const emStraddle = ok(model.straddle.straddle) ? expectedMoveFromStraddle(model.straddle.straddle, model.spot) : null;

  const priority = (
    <div className={cn(STAT_GRID, "grid-cols-3 sm:grid-cols-6")}>
      <Stat
        label={`${symbol} spot`}
        value={ok(model.spot) ? n2(model.spot) : "—"}
        sub={ok(basis) ? `Synth fut ${n2(model.synthFuture)}` : undefined}
        hint="Underlying spot price from the chain feed. Synth fut is the synthetic future for this expiry (ATM strike + CE − PE), not the traded futures contract."
      />
      <Stat
        label="ATM IV"
        metric="ivr"
        metricValue={ok(model.atmIv) ? model.atmIv : undefined}
        value={ok(model.atmIv) ? `${model.atmIv.toFixed(2)}%` : "—"}
        sub={ok(emDay?.move) ? `1-day ±${moveAbs(emDay.move)}` : undefined}
        hint="Implied volatility at the forward, interpolated between the two nearest strikes (OTM side preferred). 1-day is the one standard deviation move over one calendar day at this IV."
      />
      <Stat
        label="PCR (OI)"
        metric="pcr"
        metricValue={ok(model.pcrOi) ? model.pcrOi : undefined}
        value={ok(model.pcrOi) ? model.pcrOi.toFixed(2) : "—"}
        sub={ok(model.pcrChgOi) ? `ΔOI ${model.pcrChgOi.toFixed(2)}` : "ΔOI —"}
        hint="Put OI ÷ call OI across all strikes. ΔOI PCR uses today's change in OI and is shown only when both calls and puts added OI. Above 1 often reads as put writing (support)."
        tone={pcrTone}
      />
      <Stat
        label="Max pain"
        metric="maxPain"
        metricValue={ok(model.maxPain) ? model.maxPain : undefined}
        value={ok(model.maxPain) ? formatStrike(model.maxPain) : "—"}
        sub={ok(model.maxPain) && ok(model.spot) ? moveSigned(model.maxPain - model.spot) : undefined}
        hint="Settlement strike where option writers pay out the least"
      />
      <Stat
        label="Straddle"
        metric="straddle"
        value={ok(model.straddle.straddle) ? `₹${n2(model.straddle.straddle)}` : "—"}
        sub={
          ok(model.straddle.straddlePct)
            ? `${model.straddle.straddlePct.toFixed(2)}% · ${formatStrike(model.straddle.strike)}`
            : undefined
        }
        hint={`ATM straddle: CE + PE at ${ok(model.straddle.strike) ? formatStrike(model.straddle.strike) : "ATM"} (mid prices when quotes exist)`}
      />
      <Stat
        label="Exp. move"
        metric="em"
        value={
          <span className="flex flex-col">
            <span className="flex flex-wrap items-center gap-x-1">
              <span className="whitespace-nowrap">{ok(emIv?.move) ? `±${index ? formatNumberIN(emIv.move, 0) : `₹${formatNumberIN(emIv.move, 1)}`}` : "—"}</span>
              <MethodTag>IV 1σ</MethodTag>
            </span>
            <span className="flex flex-wrap items-center gap-x-1 text-body-sm font-semibold text-muted-foreground">
              <span className="whitespace-nowrap">
                {ok(emStraddle?.move) ? `±${index ? formatNumberIN(emStraddle.move, 0) : `₹${formatNumberIN(emStraddle.move, 1)}`}` : "—"}
              </span>
              <MethodTag>Straddle ×0.85</MethodTag>
            </span>
          </span>
        }
        hint="IV 1σ: one standard deviation to expiry from ATM IV (about 68% of outcomes inside). Straddle ×0.85: the market's typical move, roughly a 50% band. Both are model estimates, not forecasts."
      />
    </div>
  );

  const flip = gamma && gamma.flip !== null && ok(gamma.flip) ? gamma.flip : NaN;
  const moreTile = "w-[44%] shrink-0 snap-start sm:w-auto";
  const total = (c?: BuildupCounts) => (c ? c.LB + c.SB + c.SC + c.LU : 0);

  return (
    <section aria-label="Chain summary" className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <SourceBadge {...source} />
        <Badge variant="outline" title="Time left to the 15:30 IST expiry">
          {dte}
        </Badge>
        {model.anyDerived && (
          <Badge
            variant="info"
            title={
              model.allLocal
                ? "IV and Greeks are solved locally with Black-76 from each option's mid price on the chain's put-call parity forward, so calls and puts at one strike agree. The feed's own IVs are spot-based. Dotted underline marks strikes the feed sent no IV for."
                : "IV and Greeks the feed sent as 0 are solved locally with Black-76 on the chain forward. Dotted underline marks them."
            }
          >
            {model.allLocal ? "IV · Black-76" : "Derived IV / Greeks"}
          </Badge>
        )}
        <button
          type="button"
          aria-expanded={statsOpen}
          aria-controls={statsId}
          onClick={() =>
            setStatsOpen((v) => {
              writeStatsOpen(!v);
              return !v;
            })
          }
          className={cn(
            touchHitArea,
            "ml-auto inline-flex h-6 items-center gap-1 rounded-chip px-2 text-body-sm font-medium text-muted-foreground transition-colors duration-fast hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none",
          )}
        >
          <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
          {statsOpen ? "Hide stats" : "Show stats"}
        </button>
      </div>
      {statsOpen && (
        <div id={statsId} className="space-y-2">
          {priority}
          <div>
            <button
              type="button"
              aria-expanded={moreOpen}
              aria-controls={moreId}
              onClick={() => setMoreOpen((v) => !v)}
              className={cn(
                touchHitArea,
                "inline-flex h-6 items-center gap-1 rounded-chip pl-0.5 pr-1.5 text-body font-medium text-muted-foreground transition-colors duration-fast hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none",
              )}
            >
              <ChevronRight
                className={cn("h-3.5 w-3.5 transition-transform duration-base ease-spring", moreOpen && "rotate-90")}
                aria-hidden="true"
              />
              {moreOpen ? "Fewer stats" : "More stats"}
            </button>
            {moreOpen && (
              <div
                id={moreId}
                className={cn(
                  STAT_GRID,
                  "mt-1 flex snap-x snap-mandatory overflow-x-auto [scrollbar-width:thin] sm:grid sm:grid-cols-3 sm:overflow-hidden lg:grid-cols-6",
                )}
              >
                <Stat
                  className={moreTile}
                  label="Synthetic fut"
                  value={ok(model.synthFuture) ? n2(model.synthFuture) : "—"}
                  sub={ok(basis) ? `Basis ${basis >= 0 ? "+" : MINUS}${n2(Math.abs(basis))}` : undefined}
                  hint="ATM strike + CE − PE (put-call parity). Tracks the futures price without a separate feed."
                />
                <Stat
                  className={moreTile}
                  label="CE / PE OI"
                  value={
                    <span>
                      <span className="text-bearish">{formatNumberIN(model.totals.ceOi / 1e5, 1)}L</span> /{" "}
                      <span className="text-bullish">{formatNumberIN(model.totals.peOi / 1e5, 1)}L</span>
                    </span>
                  }
                  sub={ok(model.pcrVol) ? `Vol PCR ${model.pcrVol.toFixed(2)}` : undefined}
                  hint="Total open interest in contracts (lakh) on each side"
                />
                <Stat
                  className={moreTile}
                  label="Max OI"
                  value={
                    <span>
                      <span className="text-bearish">
                        {ok(model.maxOiStrike.ce) ? formatStrike(model.maxOiStrike.ce) : "—"}
                      </span>{" "}
                      /{" "}
                      <span className="text-bullish">
                        {ok(model.maxOiStrike.pe) ? formatStrike(model.maxOiStrike.pe) : "—"}
                      </span>
                    </span>
                  }
                  sub="CE resistance / PE support"
                  hint="Strikes with the highest call OI (often resistance) and put OI (often support)"
                />
                <Stat
                  className={moreTile}
                  label="Gamma levels"
                  metric="gex"
                  value={
                    gamma ? (
                      <span>
                        <span className="text-bearish">{formatStrike(gamma.callWall)}</span> /{" "}
                        <span className="text-bullish">{formatStrike(gamma.putWall)}</span>
                      </span>
                    ) : (
                      "—"
                    )
                  }
                  sub={gamma ? `Flip ${ok(flip) ? formatStrike(Math.round(flip)) : "none"}` : "GEX unavailable"}
                  hint="Call and put gamma walls from dealer gamma exposure (derived from OI and Greeks, assuming dealers are short calls and long puts). Flip is where net gamma changes sign."
                />
                <Stat
                  className={moreTile}
                  label="OI build-up"
                  metric="buildup"
                  value={
                    buildup && total(buildup.ce) + total(buildup.pe) > 0 ? (
                      <span className="flex flex-wrap gap-1 text-body-sm">
                        {(["LB", "SB", "SC", "LU"] as const).map((k) => (
                          <span key={k} className="inline-flex items-center gap-0.5">
                            <BuildupBadge kind={k} variant="compact" className="h-4 min-w-0 px-1 text-micro" />
                            <span className="tabular-nums">{buildup.ce[k] + buildup.pe[k]}</span>
                          </span>
                        ))}
                      </span>
                    ) : (
                      "—"
                    )
                  }
                  sub={buildup ? `CE ${total(buildup.ce)} · PE ${total(buildup.pe)} legs` : undefined}
                  hint="Count of legs by OI build-up (price change × OI change) across all strikes. Needs a price change from the feed."
                />
                <Stat
                  className={moreTile}
                  label="Lot size"
                  value={lotSize > 0 ? formatNumberIN(lotSize, 0) : "—"}
                  sub={lotEffectiveFrom ? `From ${formatDateIST(lotEffectiveFrom)}` : undefined}
                  hint="Contract lot size for this expiry. Check the latest NSE/BSE circular before trading."
                />
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

/** Inline text-shaped shimmer: the placeholder text sets the size (and wrapping) but stays invisible. */
function Ghost({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "skeleton-shimmer select-none rounded-chip text-transparent [box-decoration-break:clone]",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** One placeholder tile with the same padding, type sizes and line count as a loaded Stat. */
function GhostStat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0 bg-card px-4 py-3 max-sm:px-3 max-sm:py-2.5">
      <div className="flex min-w-0 items-center">
        <span className="text-label leading-tight text-muted-foreground [overflow-wrap:anywhere]">{label}</span>
      </div>
      <div className="mt-0.5">
        <div className="font-num text-[20px] font-[550] tabular-nums leading-[26px] tracking-[-0.005em] [overflow-wrap:anywhere] max-sm:text-[17px] max-sm:leading-[22px]">
          {value}
        </div>
        {sub ? <div className="text-body-sm tabular-nums [overflow-wrap:anywhere]">{sub}</div> : null}
      </div>
    </div>
  );
}

/**
 * Loading stand-in for ChainSummaryBar. It mirrors the loaded bar's rows, tiles and text sizes
 * with typical-width placeholder values, so the chain below does not jump when data arrives.
 */
export function ChainSummarySkeleton({ symbol }: { symbol: string }) {
  if (!readStatsOpen()) {
    return (
      <section aria-label="Chain summary loading" aria-busy="true">
        <div className="flex flex-wrap items-center gap-1.5" aria-hidden="true">
          <Skeleton className="h-5 w-[92px] rounded-chip" />
          <Skeleton className="h-5 w-[72px] rounded-chip" />
          <Skeleton className="ml-auto h-5 w-[88px] rounded-chip" />
        </div>
      </section>
    );
  }
  return (
    <section aria-label="Chain summary loading" aria-busy="true" className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5" aria-hidden="true">
        <Skeleton className="h-5 w-[92px] rounded-chip" />
        <Skeleton className="h-5 w-[72px] rounded-chip" />
      </div>
      <div className={cn(STAT_GRID, "grid-cols-3 sm:grid-cols-6")} aria-hidden="true">
        <GhostStat label={`${symbol} spot`} value={<Ghost>00,000.00</Ghost>} sub={<Ghost>Fut 00,000.00</Ghost>} />
        <GhostStat label="ATM IV" value={<Ghost>00.00%</Ghost>} sub={<Ghost>1-day ±000 pts</Ghost>} />
        <GhostStat label="PCR (OI)" value={<Ghost>0.00</Ghost>} sub={<Ghost>ΔOI 0.00</Ghost>} />
        <GhostStat label="Max pain" value={<Ghost>00,000</Ghost>} sub={<Ghost>+000 pts</Ghost>} />
        <GhostStat label="Straddle" value={<Ghost>₹000.00</Ghost>} sub={<Ghost>0.00% · 00,000</Ghost>} />
        <GhostStat
          label="Exp. move"
          value={
            <span className="flex flex-col">
              <span className="flex flex-wrap items-center gap-x-1">
                <Ghost className="whitespace-nowrap">±000</Ghost>
                <MethodTag>IV 1σ</MethodTag>
              </span>
              <span className="flex flex-wrap items-center gap-x-1 text-body-sm font-semibold">
                <Ghost className="whitespace-nowrap">±000</Ghost>
                <MethodTag>Straddle ×0.85</MethodTag>
              </span>
            </span>
          }
        />
      </div>
      <div aria-hidden="true">
        <span className="inline-flex h-6 items-center gap-1 pl-0.5 pr-1.5 text-body font-medium text-muted-foreground">
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          More stats
        </span>
      </div>
    </section>
  );
}
