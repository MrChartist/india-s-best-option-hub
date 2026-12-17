import { Link } from "react-router-dom";
import { Columns3, Layers, TriangleAlert } from "lucide-react";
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

function Metric({ label, value, tone, hint, wrap = false }: { label: string; value: string; tone?: "bullish" | "bearish"; hint?: string; wrap?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-label text-muted-foreground">{label}</dt>
      <dd className={`${wrap ? "break-words" : "truncate"} font-num text-headline tabular-nums ${tone === "bullish" ? "text-bullish" : tone === "bearish" ? "text-bearish" : "text-foreground"}`} title={hint}>
        {value}
      </dd>
    </div>
  );
}

/** One idea: why now, legs, payoff, the numbers that matter, what would make it wrong, and hand-offs. */
export function IdeaCard({ idea, symbol, spot, sample, onCompare }: IdeaCardProps) {
  const fam = FAMILIES[idea.family];
  const bes = idea.breakevens.length ? idea.breakevens.map((b) => formatStrike(Math.round(b))).join(" / ") : DASH;
  const headingId = `idea-${idea.rank}`;
  return (
    <article aria-labelledby={headingId} className="flex min-w-0 flex-col gap-4 rounded-tile border border-border bg-card p-4 sm:p-5" data-testid="idea-card">
      <header className="flex items-start gap-3">
        <span className="mt-0.5 inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-pill bg-muted px-1.5 font-num text-body-sm tabular-nums text-muted-foreground" aria-label={`Rank ${idea.rank}`}>
          {idea.rank}
        </span>
        <div className="min-w-0 flex-1">
          <h3 id={headingId} className="text-lead text-foreground">
            {idea.name}
          </h3>
          <p className="break-words font-num text-body-sm tabular-nums text-muted-foreground">
            {symbol} {formatDateIST(idea.expiry)} · {idea.label.slice(idea.name.length).trim()}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <Badge variant={idea.definedRisk ? "neutral" : "warning"}>{idea.definedRisk ? "Defined risk" : "Unlimited risk"}</Badge>
          <span className="text-micro uppercase text-muted-foreground">{fam.premium === "credit" ? "Credit" : "Debit"}</span>
        </div>
      </header>

      <p className="text-body text-foreground">
        <span className="font-medium">Why now: </span>
        {idea.why}
      </p>

      <PayoffSpark points={idea.payoff} spot={spot} label={idea.label} />

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
        <Metric label="Max profit" value={money(idea.maxProfit, idea.unlimitedProfit)} tone="bullish" hint={idea.maxIsEstimate ? "Read off the payoff at the near expiry (estimate)." : undefined} />
        <Metric label="Max loss" value={money(idea.maxLoss, idea.unlimitedLoss)} tone="bearish" hint={idea.maxIsEstimate ? "Read off the payoff at the near expiry (estimate)." : undefined} />
        <Metric label="POP" value={`${formatNumberIN(idea.pop * 100, 0)}%`} hint="Chance of any profit at expiry, lognormal with the chain's smile." />
        <Metric label="Breakevens" value={bes} wrap />
        <Metric label="Margin (approx.)" value={formatINR(idea.margin, { decimals: 0 })} hint="SPAN-style estimate of funds required, not your broker's figure." />
        <Metric label="Theta / day" value={formatINR(idea.thetaPerDay, { decimals: 0 })} tone={idea.thetaPerDay >= 0 ? "bullish" : "bearish"} />
      </dl>

      <div>
        <h4 className="mb-1.5 text-label text-muted-foreground">Legs · 1 lot each</h4>
        <ul className="space-y-1">
          {idea.legs.map((l) => (
            <li key={`${l.side}-${l.type}-${l.strike}-${l.expiry}`} className="flex items-baseline justify-between gap-2 font-num text-body-sm tabular-nums">
              <span className="min-w-0 truncate">
                <span className={l.side === "BUY" ? "text-bullish" : "text-bearish"}>{l.side === "BUY" ? "Buy" : "Sell"}</span> {l.lots > 1 ? `${l.lots} × ` : ""}
                {formatStrike(l.strike)} {l.type}
                {l.expiry !== idea.expiry ? <span className="text-muted-foreground"> · {formatDateIST(l.expiry)}</span> : null}
              </span>
              <span className="shrink-0 text-muted-foreground">{formatINR(l.premium)}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="rounded-[10px] bg-wash-warning px-3 py-2.5">
        <p className="flex items-start gap-2 text-body-sm text-foreground">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
          <span>
            <span className="font-medium">What would make this wrong: </span>
            {idea.wrong.replace(/^Wrong if /, "")}
          </span>
        </p>
      </div>

      {idea.notes.length > 0 ? (
        <ul className="space-y-1 text-body-sm text-muted-foreground">
          {idea.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}

      <p className="text-micro text-muted-foreground">
        Source: {sample ? "sample chain" : "chain"} mid prices · Black-76 POP and Greeks · SPAN-style margin estimate
      </p>

      <div className="mt-auto flex flex-wrap gap-2 [&>*]:w-full sm:[&>*]:w-auto">
        <Button asChild variant="secondary" className="h-11 sm:h-9">
          <Link to={builderUrl(idea.legs, idea.name)}>
            <Layers aria-hidden="true" /> Open in Strategy builder
          </Link>
        </Button>
        <Button type="button" variant="ghost" className="h-11 sm:h-9" onClick={() => onCompare(idea)}>
          <Columns3 aria-hidden="true" /> Add to compare
        </Button>
      </div>
    </article>
  );
}
