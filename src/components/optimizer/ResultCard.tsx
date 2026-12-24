import { memo, type ReactNode } from "react";
import { AlertTriangle, Info, Layers, NotebookPen, ShoppingBasket, Target } from "lucide-react";
import { Reveal } from "@/components/ui/reveal";
import { Badge } from "@/components/ui/badge";
import { badgeVariants } from "@/components/ui/badge-variants";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { touchHitArea } from "@/components/ui/touch-target";
import { formatCompactIN, formatDateIST, formatINR, formatPct, formatStrike } from "@/lib/options";
import type { RankedCandidate } from "@/lib/optimizer";
import { cn } from "@/lib/utils";
import { MiniPayoff } from "./MiniPayoff";
import {
  ELM_HINT,
  FUNDS_HINT,
  brokerFundsHint,
  RETURN_HINT,
  TONE_VARIANT,
  VIEW_HINT_DIRECTIONAL,
  VIEW_HINT_NEUTRAL,
  money,
  sizeLabel,
  tagFor,
  type PayoffView,
  type ResultActions,
} from "./resultHelpers";

export type { PayoffView } from "./resultHelpers";

export interface ResultCardProps extends ResultActions {
  candidate: RankedCandidate;
  view: PayoffView;
  /** The top card gets the filled "Open in Builder" button; the rest are outline. */
  primary?: boolean;
  /** Neutral view: explain why "matches your view" was given. */
  neutralView?: boolean;
}

/** Small chip with a tooltip explaining it (a real button so keyboard users can reach the hint). */
export function HintChip({ label, hint, variant, icon }: { label: string; hint: string; variant: "bullish" | "bearish" | "neutral" | "info" | "warning" | "default"; icon?: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild openOnTap>
        <button type="button" className={cn(badgeVariants({ variant }), "cursor-help", touchHitArea)} aria-label={`${label}: ${hint}`}>
          {icon}
          {label}
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-[260px] text-body-sm">{hint}</TooltipContent>
    </Tooltip>
  );
}

function Metric({ label, value, tone, hint }: { label: string; value: string; tone: string; hint?: string }) {
  return (
    <div className="min-w-0 rounded-[12px] border border-border px-2.5 py-2">
      <dt className="flex items-center gap-1 text-[12px] font-medium leading-4" style={{ color: tone === "red" ? "hsl(var(--bearish))" : `hsl(var(--tone-${tone}-ink))` }}>
        <span className="truncate">{label}</span>
        {hint && (
          <Tooltip>
            <TooltipTrigger asChild openOnTap>
              <button type="button" className={cn("shrink-0 rounded-full text-muted-foreground hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none", touchHitArea)} aria-label={`About ${label}`}>
                <Info className="h-3 w-3" aria-hidden="true" />
              </button>
            </TooltipTrigger>
            <TooltipContent className="max-w-[240px] text-body-sm">{hint}</TooltipContent>
          </Tooltip>
        )}
      </dt>
      <dd className="truncate font-num text-[15px] font-semibold leading-6 tabular-nums">{value}</dd>
    </div>
  );
}

const GRID_HINT = "Read off a price grid at the front expiry (mixed expiries). An estimate.";

/** One ranked strategy: return and chance first, then the payoff, what it risks, the legs and hand-offs. */
function ResultCardImpl({ candidate: c, view, onOpen, onAddToBasket, onPaperTrade, primary = false, neutralView = false }: ResultCardProps) {
  const credit = c.netPremium > 0;
  const tag = tagFor(c, view);
  const chance = Math.min(100, Math.max(0, c.pop * 100));
  return (
    <article className="flex h-full min-w-0 flex-col gap-3.5 rounded-[20px] border border-border bg-card p-3.5 sm:p-5" aria-label={`${c.label}, rank ${c.rank}`}>
      <header className="flex items-start gap-3">
        <span
          className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-full font-num text-[14px] font-semibold tabular-nums", primary ? "bg-primary text-primary-foreground" : "border border-border")}
          aria-label={`Rank ${c.rank}`}
        >
          {c.rank}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-[17px] font-semibold leading-6 tracking-[-0.01em]">{c.label}</h3>
          <p className="text-[13px] font-medium leading-[18px] text-muted-foreground">{tag.text}</p>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant={TONE_VARIANT[tag.tone]} className="capitalize">
          {tag.tone === "volatile" ? "Big move" : tag.tone}
        </Badge>
        {c.definedRisk ? <Badge variant="neutral">Defined risk</Badge> : <Badge variant="warning">Undefined risk</Badge>}
        {c.matchesView && <HintChip label="Matches your view" hint={neutralView ? VIEW_HINT_NEUTRAL : VIEW_HINT_DIRECTIONAL} variant="info" icon={<Target aria-hidden="true" />} />}
      </div>

      <div>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[12px] font-medium leading-4 text-muted-foreground">Return on funds</div>
            <div className={cn("truncate font-num text-[28px] font-semibold leading-9 tracking-[-0.03em] tabular-nums", c.roi >= 0 ? "text-bullish" : "text-bearish")}>
              {formatPct(c.roi * 100, { decimals: 1, signed: true })}
            </div>
          </div>
          <div className="min-w-0 text-right">
            <div className="text-[12px] font-medium leading-4 text-muted-foreground">Chance of profit</div>
            <div className="truncate font-num text-[28px] font-semibold leading-9 tracking-[-0.03em] tabular-nums">{formatPct(c.pop * 100, { decimals: 1 })}</div>
          </div>
        </div>
        <div className="mt-1.5 flex h-1.5 gap-[3px]" aria-hidden="true">
          <span className="rounded-full bg-bullish" style={{ width: `${chance}%` }} />
          <span className="flex-1 rounded-full bg-bearish" />
        </div>
      </div>

      <MiniPayoff candidate={c} {...view} />

      <Reveal look="line" label="See the legs and costs">
      <div className="flex flex-col gap-3.5">
      <dl className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 md:grid-cols-2 xl:grid-cols-3">
        <Metric tone="teal" label="Net profit" value={formatINR(c.netProfit, { decimals: 0 })} hint={RETURN_HINT} />
        <Metric tone="red" label="Max loss" value={money(c.maxLoss, c.unlimitedLoss)} hint={c.maxIsEstimate ? GRID_HINT : "Worst case at expiry, before charges."} />
        <Metric tone="green" label="Max profit" value={money(c.maxProfit, c.unlimitedProfit)} hint={c.maxIsEstimate ? GRID_HINT : "Best case at expiry, before charges."} />
        <Metric
          tone="blue"
          label={c.brokerMargin ? "Funds (Dhan)" : "Funds (est.)"}
          value={formatINR(c.fundsRequired, { decimals: 0 })}
          hint={c.brokerMargin ? brokerFundsHint(c.brokerMargin, (n) => formatINR(n, { decimals: 0 })) : FUNDS_HINT}
        />
        <Metric tone="purple" label={credit ? "Credit" : "Debit"} value={formatINR(Math.abs(c.netPremium), { decimals: 0 })} />
        <Metric tone="orange" label="Charges" value={formatINR(c.charges, { decimals: 0 })} />
      </dl>

      <ul className="divide-y divide-border border-y border-border" aria-label={`Legs, ${sizeLabel(c)}`}>
        {c.legs.map((l) => (
          <li key={`${l.side}-${l.type}-${l.strike}-${l.expiry}`} className="flex min-h-9 items-center justify-between gap-2 font-num text-[13.5px] tabular-nums">
            <span className="min-w-0 truncate">
              <span className={cn("inline-block w-9 font-semibold", l.side === "BUY" ? "text-bullish" : "text-bearish")}>{l.side === "BUY" ? "Buy" : "Sell"}</span> {l.ratio * c.lots} × {formatStrike(l.strike)} {l.type}
              <span className="text-muted-foreground"> · {formatDateIST(l.expiry).replace(/ \d{4}$/, "")}</span>
            </span>
            <span className="shrink-0 font-medium">
              {formatINR(l.premium, { decimals: 2 })}
              {l.noQuote && (
                <span className="ml-1 text-warning" title="No two-sided quote: last traded price used">
                  *
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-num text-[12.5px] tabular-nums text-muted-foreground">
        <span>{sizeLabel(c)}</span>
        {c.breakevens.length > 0 && <span>Breakeven {c.breakevens.map((b) => formatStrike(Math.round(b))).join(" · ")}</span>}
        {c.hedgeBenefit > 0 && <span>Hedge benefit {formatCompactIN(c.hedgeBenefit, { symbol: true })}</span>}
        {c.elm > 0 && <HintChip label="incl. expiry-day ELM" hint={`${ELM_HINT} ELM here: ${formatINR(c.elm, { decimals: 0 })}.`} variant="warning" />}
        {c.quoteWarning && (
          <span className="inline-flex items-center gap-1 text-warning">
            <AlertTriangle className="h-3 w-3" aria-hidden="true" /> LTP used where no bid/ask
          </span>
        )}
      </div>
      </div>
      </Reveal>

      <div className="mt-auto flex gap-2">
        <Button variant={primary ? "default" : "outline"} className="h-11 min-w-0 flex-1 px-3 sm:h-9" onClick={() => onOpen(c)}>
          <Layers aria-hidden="true" />
          Open in Builder
        </Button>
        <Button variant="outline" className="h-11 px-3 sm:h-9" onClick={() => onPaperTrade(c)} aria-label={`Paper trade ${c.label}`}>
          <NotebookPen aria-hidden="true" /> Paper
        </Button>
        <Button variant="outline" size="icon" className="h-11 w-11 shrink-0 rounded-full sm:h-9 sm:w-9" onClick={() => onAddToBasket(c)} aria-label={`Add ${c.label} to basket`} title="Add to basket">
          <ShoppingBasket aria-hidden="true" />
        </Button>
      </div>
    </article>
  );
}

export const ResultCard = memo(ResultCardImpl);
