/** The Options flow headline: net premium and how calls and puts were bought and sold. */
import type { ReactNode } from "react";
import { Hero, HeroStat, HeroStats } from "@/components/analytics/Hero";
import { formatNumberIN, formatPct } from "@/lib/options";
import type { premiumSummary } from "@/lib/flow";
import { fmtRs, signClass } from "./format";

type Summary = ReturnType<typeof premiumSummary>;

/** "10.7kCr" / "−937Cr" / "42L": short enough for four tiles in a row on a phone. */
function short(v: number, signed?: boolean): string {
  if (Math.abs(v) >= 1e10) return `${v < 0 ? "−" : signed ? "+" : ""}${(Math.abs(v) / 1e10).toFixed(1)}kCr`;
  const t = fmtRs(v, signed).replace("₹", "").replace(" ", "");
  return Math.abs(v) >= 1e9 ? t.replace(/\.\d+/, "") : t;
}
function Rs({ v, signed }: { v: number; signed?: boolean }) {
  return (
    <>
      <span className="max-sm:sr-only">{fmtRs(v, signed)}</span>
      <span className="sm:hidden" aria-hidden="true">
        {short(v, signed)}
      </span>
    </>
  );
}

/** One option type: premium bought (paid up at the ask) against sold (hit the bid). Green leans bullish, red bearish. */
function Split({ name, bought, sold, boughtBullish }: { name: string; bought: number; sold: number; boughtBullish: boolean }) {
  const total = bought + sold;
  const share = total > 0 ? (bought / total) * 100 : 50;
  const up = "bg-bullish";
  const down = "bg-bearish";
  return (
    <div role="img" aria-label={`${name}: bought ${fmtRs(bought)}, sold ${fmtRs(sold)}`}>
      <div className="flex items-baseline justify-between gap-3 text-[13px] leading-5">
        <span className="font-semibold">
          {name} <span className="font-medium text-muted-foreground">bought</span> <span className="font-num tabular-nums">{fmtRs(bought)}</span>
        </span>
        <span className="font-semibold">
          <span className="font-medium text-muted-foreground">sold</span> <span className="font-num tabular-nums">{fmtRs(sold)}</span>
        </span>
      </div>
      <div className="mt-1 flex h-2.5 gap-[3px]">
        {total > 0 ? (
          <>
            <span className={`h-full rounded-pill ${boughtBullish ? up : down}`} style={{ width: `${share}%` }} />
            <span className={`h-full flex-1 rounded-pill ${boughtBullish ? down : up}`} />
          </>
        ) : (
          <span className="h-full flex-1 rounded-pill bg-foreground/10" />
        )}
      </div>
    </div>
  );
}

export function FlowHero({ summary, scope, loading, action }: { summary: Summary; scope: string; loading: boolean; action?: ReactNode }) {
  const lean = summary.net > 0 ? "More buying of calls or selling of puts" : summary.net < 0 ? "More buying of puts or selling of calls" : "Balanced";
  return (
    <Hero
      name="Premium flow today"
      busy={loading}
      action={action}
      label={
        <>
          <span>Net premium</span>
          <span className="font-medium text-muted-foreground">{scope}</span>
        </>
      }
      value={loading ? "—" : fmtRs(summary.net, true)}
      valueClassName={loading ? undefined : signClass(summary.net)}
      asideBelow
      aside={<span className="text-[13px] font-medium text-muted-foreground">{loading ? "Loading…" : summary.prints === 0 ? "No prints yet" : lean}</span>}
      visual={
        <div className="space-y-2.5">
          <Split name="Calls" bought={summary.ceBought} sold={summary.ceSold} boughtBullish />
          <Split name="Puts" bought={summary.peBought} sold={summary.peSold} boughtBullish={false} />
        </div>
      }
    >
      <HeroStats>
        <HeroStat tone="blue" label="Traded" value={loading ? "—" : <Rs v={summary.total} />} sub={`${formatNumberIN(summary.prints)} prints`} hint={`Premium traded in every print, in rupees. ${loading ? "" : fmtRs(summary.total)}`} />
        <HeroStat tone="purple" label="Calls net" value={loading ? "—" : <Rs v={summary.netCe} signed />} valueClassName={signClass(summary.netCe)} sub="Bought minus sold" hint="Call premium bought at the ask minus call premium sold at the bid. Positive leans bullish." />
        <HeroStat tone="orange" label="Puts net" value={loading ? "—" : <Rs v={summary.netPe} signed />} valueClassName={signClass(-summary.netPe)} sub="Bought minus sold" hint="Put premium bought at the ask minus put premium sold at the bid. Positive leans bearish." />
        <HeroStat
          tone="teal"
          label="At the ask"
          value={Number.isFinite(summary.askShare) ? formatPct(summary.askShare * 100, { decimals: 0 }) : "—"}
          sub={loading ? "—" : `${fmtRs(summary.mid)} mid, left out`}
          hint="Share of the premium that was bought at the ask. Prints in the middle of the spread are unclear, so they are left out of the net."
        />
      </HeroStats>
    </Hero>
  );
}
