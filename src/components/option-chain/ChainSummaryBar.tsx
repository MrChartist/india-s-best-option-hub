import { useId, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { BuildupBadge } from "@/components/ui/buildup-badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import MetricHelp from "@/components/learn/MetricHelp";
import { cn } from "@/lib/utils";
import {
  formatDateIST,
  formatNumberIN,
  formatStrike,
  MINUS,
} from "@/lib/options";
import type { BuildupCounts, ChainModel } from "./chainModel";
import type { GammaLevels } from "./gammaLevels";
import { ChainHero, HeroShell, type DayChange } from "./ChainHero";
import { SourceBadge, type SourceBadgeProps } from "./SourceBadge";
import { usePhone } from "@/components/strategy/usePhone";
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
  /** The underlying's move since the previous close, when known. */
  change?: DayChange | null;
}

type Tone = "bullish" | "bearish" | "warning" | "primary";

/**
 * One grouped box with hairline dividers between the stats (macOS inspector / Stocks style),
 * instead of a row of separately shadowed tiles. The 1px gaps show the separator colour.
 */
const STAT_GRID = "grid gap-px overflow-hidden rounded-[14px] border border-border bg-border";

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

const n2 = (v: number) => formatNumberIN(v, 2, { minDecimals: 2 });
const ok = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);
export function ChainSummaryBar({
  symbol,
  model,
  lotSize,
  lotEffectiveFrom,
  dte,
  source,
  gamma,
  buildup,
  change,
}: ChainSummaryBarProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(readStatsOpen);
  const moreId = useId();
  const phone = usePhone();
  const basis = ok(model.synthFuture) && ok(model.spot) ? model.synthFuture - model.spot : NaN;

  const flip = gamma && gamma.flip !== null && ok(gamma.flip) ? gamma.flip : NaN;
  const moreTile = "w-[44%] shrink-0 snap-start sm:w-auto";
  const total = (c?: BuildupCounts) => (c ? c.LB + c.SB + c.SC + c.LU : 0);

  const badges = (
    <>
      <Badge variant="outline" className="border-foreground/20" title="Time left to the 15:30 IST expiry">
        {dte}
      </Badge>
      <SourceBadge {...source} />
      {model.anyDerived && (
        <Badge
          variant="info"
          className="max-sm:hidden"
          title={
            model.allLocal
              ? "IV and Greeks are solved locally with Black-76 from each option's mid price on the chain's put-call parity forward, so calls and puts at one strike agree. The feed's own IVs are spot-based. Dotted underline marks strikes the feed sent no IV for."
              : "IV and Greeks the feed sent as 0 are solved locally with Black-76 on the chain forward. Dotted underline marks them."
          }
        >
          {model.allLocal ? "IV · Black-76" : "Derived IV / Greeks"}
        </Badge>
      )}
    </>
  );
  const linkBtn = cn(
    touchHitArea,
    "inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-pill px-2.5 max-sm:px-2 text-[12px] font-medium text-foreground/75 transition-colors duration-fast hover:bg-foreground/10 hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none",
  );
  const actions = phone ? (
    <button type="button" aria-expanded={moreOpen} aria-controls={moreId} onClick={() => setMoreOpen((v) => !v)} className={cn(linkBtn, "-mr-2")}>
      {moreOpen ? "Less" : "More numbers"}
      <ChevronRight className={cn("h-3.5 w-3.5 transition-transform duration-base ease-spring", moreOpen && "rotate-90")} aria-hidden="true" />
    </button>
  ) : (
    <span className="-mr-2 inline-flex shrink-0 items-center max-sm:-ml-1 sm:gap-1">
      {statsOpen ? (
            <button type="button" aria-expanded={moreOpen} aria-controls={moreId} onClick={() => setMoreOpen((v) => !v)} className={linkBtn}>
              <ChevronRight className={cn("h-3.5 w-3.5 transition-transform duration-base ease-spring", moreOpen && "rotate-90")} aria-hidden="true" />
              {moreOpen ? "Fewer" : "More"}
              <span className="max-sm:sr-only"> stats</span>
            </button>
      ) : null}
    <button
      type="button"
      aria-expanded={statsOpen}
      onClick={() =>
        setStatsOpen((v) => {
          writeStatsOpen(!v);
          return !v;
        })
      }
      className={linkBtn}
    >
      {statsOpen ? "Hide" : "Show stats"}
      {statsOpen ? <span className="sr-only"> stats</span> : null}
    </button>
    </span>
  );

  return (
    <ChainHero symbol={symbol} model={model} change={change} open={phone || statsOpen} simple={phone && !moreOpen} badges={badges} action={actions}>
      {(phone || statsOpen) && moreOpen && (
              <div
                id={moreId}
                className={cn(
                  STAT_GRID,
                  "mt-2.5 flex snap-x snap-mandatory overflow-x-auto [scrollbar-width:thin] sm:grid sm:grid-cols-3 sm:overflow-hidden lg:grid-cols-6",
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
    </ChainHero>
  );
}

/** Loading stand-in with the loaded panel's height, so the chain below does not jump when data arrives. */
export function ChainSummarySkeleton({ symbol }: { symbol: string }) {
  const open = readStatsOpen();
  const phone = usePhone();
  return (
    <HeroShell aria-label="Chain summary loading" aria-busy="true">
      <div className={cn("relative p-3.5 sm:px-5 sm:py-4", open || phone ? "h-[186px] sm:h-[272px] lg:h-[232px]" : "h-[92px] sm:h-[74px]")}>
        <p className="text-[13px] font-semibold text-foreground/85">{symbol}</p>
        <Skeleton className="mt-2 h-9 w-44 rounded-[10px]" />
        {open ? <Skeleton className="mt-6 h-2 w-full rounded-pill" /> : null}
      </div>
    </HeroShell>
  );
}
