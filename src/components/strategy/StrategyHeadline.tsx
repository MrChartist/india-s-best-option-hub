/**
 * The strategy in four answers, at the top of the payoff card: the most it can make, the most it can
 * lose, how likely a profit is, and where it breaks even. Everything comes from analyseStrategy; a
 * figure the model cannot give shows a dash.
 */
import type { CSSProperties, ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import type { Tone } from "@/components/ui/icon-tile";
import { formatCompactIN, formatDateIST, formatINR, formatPct, formatStrike, marginFundsRequired } from "@/lib/options";
import { payoffTag } from "@/lib/optimizer/insights";
import { cn } from "@/lib/utils";
import { MetricTip } from "./MetricTip";
import type { StrategyAnalysis } from "./strategyAnalysis";

export interface StrategyHeadlineProps {
  a: StrategyAnalysis;
  name: string;
  /** Contract line under the name, e.g. "NIFTY 24,250 · 29 Dec · 4 legs". */
  subtitle: ReactNode;
  badge?: ReactNode;
  /** The main thing to do next; shown under the numbers on phones. */
  action?: ReactNode;
  symbol: string;
  spot: number;
  /** Opens the template library; the name is the button. Omitted while the strategy is read-only. */
  onPickTemplate?: () => void;
}

const inr = (v: number) => formatINR(v, { decimals: 0 });
const ink = (tone: Tone) => ({ color: `hsl(var(--tone-${tone}-ink))` }) as CSSProperties;
const LABEL = "flex items-center gap-1.5 text-[12px] font-medium leading-4";

/** A big figure; long rupee amounts step down a size on phones so they never wrap. */
function Big({ label, help, tone, text }: { label: string; help: string; tone: string; text: string }) {
  return (
    <div className="min-w-0">
      <p className={cn(LABEL, "text-muted-foreground")}>
        {label} <MetricTip label={label}>{help}</MetricTip>
      </p>
      <p className={cn("whitespace-nowrap font-num font-semibold tabular-nums tracking-[-0.03em] sm:text-[38px] sm:leading-[46px]", text.length > 9 ? "text-[23px] leading-9" : "text-[29px] leading-9 max-[359px]:text-[24px]", tone)}>{text}</p>
    </div>
  );
}

/** Full rupees, shortened to lakh or crore on phones when they would not fit the tile. */
const fit = (n: number) =>
  Math.abs(n) < 100_000 ? (
    inr(n)
  ) : (
    <>
      <span className="sm:hidden">{formatCompactIN(n, { symbol: true })}</span>
      <span className="max-sm:hidden">{inr(n)}</span>
    </>
  );

function Small({ tone, label, short, value, sub, help }: { tone: Tone; label: string; /** Fits a phone tile. */ short?: string; value: ReactNode; sub?: ReactNode; help: string }) {
  return (
    <div className="min-w-0 rounded-[14px] border border-border px-2.5 py-2 max-[359px]:px-2 sm:px-3.5 sm:py-2.5">
      <p className={LABEL} style={ink(tone)}>
        {short ? <span className="whitespace-nowrap sm:hidden">{short}</span> : null}
        <span className={cn("truncate", short && "max-sm:hidden")}>{label}</span>
        <span className="max-sm:hidden">
          <MetricTip label={label}>{help}</MetricTip>
        </span>
      </p>
      <p className="truncate font-num text-[14px] font-semibold leading-6 tabular-nums max-[359px]:text-[12px] sm:text-[18px] sm:leading-7">{value}</p>
      {sub ? <p className="truncate font-num text-[12px] leading-4 text-muted-foreground max-sm:hidden">{sub}</p> : null}
    </div>
  );
}

/** "You make money if NIFTY ends between 23,811 and 24,689 on 29 Dec." */
function outcomeSentence(a: StrategyAnalysis, symbol: string, spot: number): string {
  if (!a.profitZones.some((z) => z.to > z.from)) return "This trade does not make money at any price.";
  const on = a.frontExpiry ? formatDateIST(a.frontExpiry).replace(/ \d{4}$/, "") : undefined;
  return `${payoffTag(a.profitZones, { symbol, spot, target: spot, on })
    .text.replace(/^Profits/, "You make money")
    .replace(/ (stays|falls to|rises to|falls|rises|moves) (?=between|below|above)/, " ends ")}.`;
}

function Chance({ pop, multiExpiry }: { pop: number; multiExpiry: boolean }) {
  const ok = Number.isFinite(pop);
  const pct = ok ? Math.min(100, Math.max(0, pop * 100)) : 0;
  return (
    <div className="min-w-0 max-sm:col-span-2">
      <div className="flex items-baseline justify-between gap-2 sm:block">
        <p className={cn(LABEL, "text-muted-foreground")}>
          Chance of profit
          <MetricTip label="Chance of profit">{`Chance the position is in profit at ${multiExpiry ? "the front expiry" : "expiry"}, from a lognormal model on the forward using each strike's own IV (the smile). A model estimate, not a forecast.`}</MetricTip>
        </p>
        <p className="font-num text-[20px] font-semibold leading-7 tabular-nums tracking-[-0.02em] sm:text-[38px] sm:leading-[46px] sm:tracking-[-0.03em]">{ok ? formatPct(pct, { decimals: 1 }) : "—"}</p>
      </div>
      <div className="mt-1 flex h-2 gap-[3px] overflow-hidden rounded-full" aria-hidden="true">
        {ok ? (
          <>
            <span className="rounded-full bg-bullish" style={{ width: `${pct}%` }} />
            <span className="min-w-0 flex-1 rounded-full bg-bearish" />
          </>
        ) : (
          <span className="flex-1 rounded-full bg-foreground/10" />
        )}
      </div>
    </div>
  );
}

export function StrategyHeadline({ a, name, subtitle, badge, onPickTemplate, action, symbol, spot }: StrategyHeadlineProps) {
  const none = a.empty;
  const be = none ? [] : a.breakevens.map((b) => formatStrike(Math.round(b)));
  const beNet = none ? [] : a.breakevensNet.map((b) => formatStrike(Math.round(b)));
  const credit = a.net.type === "CREDIT";
  const title = <span className="min-w-0 truncate">{name || (none ? "Pick a strategy" : "Custom strategy")}</span>;
  return (
    <div className="space-y-3">
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="min-w-0 text-[17px] font-semibold leading-6 tracking-[-0.01em] sm:text-[19px]">
            {onPickTemplate ? (
              <button type="button" onClick={onPickTemplate} title="Change strategy" className="relative flex max-w-full items-center gap-1 rounded-chip text-left after:absolute after:-inset-x-2 after:-inset-y-2.5 after:content-[''] hover:text-primary-ink focus-visible:shadow-focus focus-visible:outline-none">
                {title}
                <span className="sr-only">: change strategy</span>
                <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </button>
            ) : (
              title
            )}
          </h2>
          {badge}
        </div>
        <p className="truncate font-num text-[12.5px] leading-5 text-muted-foreground tabular-nums">{subtitle}</p>
      </div>

      {/* Two lines are kept free on phones, so nothing below moves when the prices arrive. */}
      <p className="text-[16px] font-medium leading-[23px] tracking-[-0.01em] max-sm:min-h-[46px]">{none ? <span className="text-muted-foreground">Add a leg or pick a strategy to see when it makes money.</span> : outcomeSentence(a, symbol, spot)}</p>

      <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3 sm:gap-x-8">
        <Big
          label="Max profit"
          tone={none ? "text-muted-foreground" : "text-bullish"}
          text={none ? "—" : a.unlimitedProfit ? "Unlimited" : inr(a.maxProfit)}
          help={a.multiExpiry ? "Highest P&L at the front expiry, with later legs valued by the model." : "Highest P&L at expiry. Unlimited when net call or futures exposure is long."}
        />
        <Big
          label="Max loss"
          tone={none ? "text-muted-foreground" : "text-bearish"}
          text={none ? "—" : a.unlimitedLoss ? "Unlimited" : inr(a.maxLoss)}
          help="Worst P&L at expiry. Unlimited when you are net short calls or futures (or naked short puts down to zero)."
        />
        <Chance pop={none ? NaN : a.pop} multiExpiry={a.multiExpiry} />
      </div>

      {/* Phones: only what you need to decide. Breakevens and premium are one tap away under "More numbers". */}
      <p className="flex items-baseline justify-between border-t border-border pt-2.5 text-[14px] sm:hidden">
        <span className="text-muted-foreground">Money needed (estimate)</span>
        <span className="font-num text-[17px] font-semibold tabular-nums">{none ? "—" : inr(marginFundsRequired(a.margin))}</span>
      </p>
      {action}
      <div className="hidden sm:grid-cols-[1.35fr_1fr_1fr] gap-1.5 sm:gap-2.5">
        <Small
          tone="orange"
          label={be.length === 1 ? "Breakeven" : "Breakevens"}
          value={be.length ? be.join(" · ") : none ? "—" : "None"}
          sub={beNet.length ? `After costs ${beNet.join(" · ")}` : undefined}
          help="Underlying prices where expiry P&L is zero. 'After costs' subtracts round-trip brokerage, STT, exchange fees, stamp duty and GST."
        />
        <Small
          tone="teal"
          label={none ? "Net premium" : credit ? "Net credit" : "Net debit"}
          short={none ? "Premium" : credit ? "Credit" : "Debit"}
          value={none ? "—" : fit(Math.abs(a.net.net))}
          sub={none ? undefined : credit ? "You receive this to open" : "You pay this to open"}
          help="Premium received on the legs you sell minus premium paid on the legs you buy, before charges."
        />
        <Small
          tone="blue"
          label="Funds (est.)"
          short="Est. funds"
          value={none ? "—" : fit(marginFundsRequired(a.margin))}
          sub={none || a.returnOnMargin === null ? undefined : `${formatPct(a.returnOnMargin * 100, { decimals: 1 })} max return`}
          help="Estimated funds to put on the trade: a SPAN-style estimate plus exposure margin and the extra expiry-day ELM on short index options, plus the net premium paid. Your broker's figure will differ."
        />
      </div>
    </div>
  );
}
