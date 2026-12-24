import { Link } from "react-router-dom";
import { Columns3, Layers, TriangleAlert } from "lucide-react";
import { Reveal } from "@/components/ui/reveal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DASH, formatDateIST, formatINR, formatNumberIN, formatStrike } from "@/lib/options";
import { builderUrl, FAMILIES, type RankedIdea } from "@/lib/ideas";
import { PayoffSpark } from "./PayoffSpark";

export interface IdeaCardProps {
  idea: RankedIdea;
  symbol: string;
  spot: number;
  /** Prices come from the labelled sample chain. */
  sample: boolean;
  onCompare: (idea: RankedIdea) => void;
}

const money = (v: number, unlimited: boolean) => (unlimited ? "Unlimited" : Number.isFinite(v) ? formatINR(v, { decimals: 0 }) : DASH);

function Metric({ label, value, tone, hint }: { label: string; value: string; tone: string; hint?: string }) {
  return (
    <div className="min-w-0 rounded-[12px] border border-border px-2.5 py-2">
      <dt className="text-[12px] font-medium leading-4" style={{ color: `hsl(var(--tone-${tone}-ink))` }}>
        {label}
      </dt>
      <dd className="break-words font-num text-[14px] font-semibold leading-6 tabular-nums" title={hint}>
        {value}
      </dd>
    </div>
  );
}

function Outcome({ label, value, tone, hint, right }: { label: string; value: string; tone: "bullish" | "bearish"; hint?: string; right?: boolean }) {
  return (
    <div className={`min-w-0 ${right ? "text-right" : ""}`}>
      <dt className="text-[12px] font-medium leading-4 text-muted-foreground">{label}</dt>
      <dd className={`truncate font-num text-[24px] font-semibold leading-8 tracking-[-0.025em] tabular-nums ${tone === "bullish" ? "text-bullish" : "text-bearish"}`} title={hint}>
        {value}
      </dd>
    </div>
  );
}

/** One idea: the outcome first (payoff, best, worst, chance), then why, the legs, what would break it, and hand-offs. */
export function IdeaCard({ idea, symbol, spot, sample, onCompare }: IdeaCardProps) {
  const fam = FAMILIES[idea.family];
  const bes = idea.breakevens.length ? idea.breakevens.map((b) => formatStrike(Math.round(b))).join(" / ") : DASH;
  const headingId = `idea-${idea.rank}`;
  const estimate = idea.maxIsEstimate ? "Read off the payoff at the near expiry (estimate)." : undefined;
  const hasPop = Number.isFinite(idea.pop);
  const chance = hasPop ? Math.min(100, Math.max(0, idea.pop * 100)) : 0;
  return (
    <article aria-labelledby={headingId} className="flex min-w-0 flex-col gap-3.5 rounded-[20px] border border-border bg-card p-3.5 sm:p-5" data-testid="idea-card">
      <header className="flex items-start gap-3">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary font-num text-[14px] font-semibold tabular-nums text-primary-foreground" aria-label={`Rank ${idea.rank}`}>
          {idea.rank}
        </span>
        <div className="min-w-0 flex-1">
          <h3 id={headingId} className="text-[18px] font-semibold leading-6 tracking-[-0.01em]">
            {idea.name}
          </h3>
          <p className="break-words font-num text-[12.5px] leading-[18px] tabular-nums text-muted-foreground">
            {symbol} {formatDateIST(idea.expiry).replace(/ \d{4}$/, "")} · {idea.label.slice(idea.name.length).trim()} · {fam.premium === "credit" ? "Credit" : "Debit"}
          </p>
        </div>
        <Badge variant={idea.definedRisk ? "neutral" : "warning"} className="shrink-0">
          {idea.definedRisk ? "Defined risk" : "Unlimited risk"}
        </Badge>
      </header>

      <div>
        <dl className="mb-1 flex items-start justify-between gap-3">
          <Outcome label="Max profit" value={money(idea.maxProfit, idea.unlimitedProfit)} tone="bullish" hint={estimate} />
          <Outcome label="Max loss" value={money(idea.maxLoss, idea.unlimitedLoss)} tone="bearish" hint={estimate} right />
        </dl>
        <PayoffSpark points={idea.payoff} spot={spot} label={idea.label} height={88} />
      </div>

      <div>
        <p className="flex items-baseline justify-between text-[12px] font-medium text-muted-foreground">
          Chance of profit
          <span className="font-num text-[17px] font-semibold tabular-nums text-foreground" title="Chance of any profit at expiry, lognormal with the chain's smile. A model estimate, not a forecast.">
            {hasPop ? `${formatNumberIN(chance, 0)}%` : DASH}
          </span>
        </p>
        <div className="mt-1 flex h-1.5 gap-[3px]" aria-hidden="true">
          {hasPop ? (
            <>
              <span className="rounded-full bg-bullish" style={{ width: `${chance}%` }} />
              <span className="flex-1 rounded-full bg-bearish" />
            </>
          ) : (
            <span className="flex-1 rounded-full bg-foreground/10" />
          )}
        </div>
      </div>

      <Reveal look="line" label="See the legs and why">
      <div className="flex flex-col gap-3.5">
      <dl className="grid grid-cols-[1fr_1.3fr_1fr] gap-1.5">
        <Metric tone="orange" label="Breakevens" value={bes} />
        <Metric tone="blue" label="Margin (approx.)" value={formatINR(idea.margin, { decimals: 0 })} hint="SPAN-style estimate of funds required, not your broker's figure." />
        <Metric tone="teal" label="Theta / day" value={formatINR(idea.thetaPerDay, { decimals: 0 })} hint="What time decay adds or takes each day, other things equal." />
      </dl>

      <p className="text-[14px] leading-5">
        <span className="font-semibold">Why now: </span>
        {idea.why}
      </p>

      <div>
        <h4 className="sr-only">Legs, 1 lot each</h4>
        <ul className="divide-y divide-border border-y border-border">
          {idea.legs.map((l) => (
            <li key={`${l.side}-${l.type}-${l.strike}-${l.expiry}`} className="flex min-h-9 items-center justify-between gap-2 font-num text-[13.5px] tabular-nums">
              <span className="min-w-0 truncate">
                <span className={`inline-block w-9 font-semibold ${l.side === "BUY" ? "text-bullish" : "text-bearish"}`}>{l.side === "BUY" ? "Buy" : "Sell"}</span> {l.lots} × {formatStrike(l.strike)} {l.type}
                {l.expiry !== idea.expiry ? <span className="text-muted-foreground"> · {formatDateIST(l.expiry)}</span> : null}
              </span>
              <span className="shrink-0 font-medium">{formatINR(l.premium)}</span>
            </li>
          ))}
        </ul>
      </div>

      <p className="flex items-start gap-2 text-[13px] leading-[19px]">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
        <span>
          <span className="font-semibold text-warning">What would make this wrong: </span>
          {idea.wrong.replace(/^Wrong if /, "")}
        </span>
      </p>

      {idea.notes.length > 0 ? (
        <ul className="space-y-1 text-body-sm text-muted-foreground">
          {idea.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}

      <p className="text-[12px] leading-4 text-muted-foreground">
        Source: {sample ? "sample chain" : "chain"} mid prices · Black-76 POP and Greeks · SPAN-style margin estimate
      </p>
      </div>
      </Reveal>

      <div className="mt-auto flex flex-wrap gap-2">
        <Button asChild className="h-11 grow px-3 sm:h-9">
          <Link to={builderUrl(idea.legs, idea.name)}>
            <Layers aria-hidden="true" /> Open in Strategy builder
          </Link>
        </Button>
        <Button type="button" variant="outline" className="h-11 grow px-3.5 sm:h-9 sm:grow-0" onClick={() => onCompare(idea)} aria-label="Add to compare">
          <Columns3 aria-hidden="true" /> Compare
        </Button>
      </div>
    </article>
  );
}
