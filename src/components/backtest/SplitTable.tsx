import { ScrollRegion } from "@/components/ScrollRegion";
import type { SplitRow } from "@/lib/backtest";
import { cn } from "@/lib/utils";
import { pct, ratio, signedINR, tone } from "./format";

/** Trades grouped by a key (VIX regime, weekday, exit reason) with a bar for each group's net P&L. */
export function SplitTable({ rows, caption, groupLabel, empty }: { rows: SplitRow[]; caption: string; groupLabel: string; empty: string }) {
  if (rows.length === 0) return <p className="px-1 py-6 text-center text-body-sm text-muted-foreground">{empty}</p>;
  const maxAbs = Math.max(1, ...rows.map((r) => Math.abs(r.net)));
  return (
    <>
    <ul className="divide-y divide-border sm:hidden" aria-label={caption}>
      {rows.map((r) => (
        <li key={r.key} className="py-3">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-body-sm font-semibold text-foreground">{r.label}</span>
            <span className={cn("font-num text-lead font-semibold tabular-nums", tone(r.net))}>{signedINR(r.net)}</span>
          </div>
          <p className="mt-0.5 font-num text-body-sm tabular-nums text-muted-foreground">
            {r.trades} trade{r.trades === 1 ? "" : "s"} · win {pct(r.winRate, 0)} · exp {signedINR(r.expectancy)} · PF {ratio(r.profitFactor)}
          </p>
          <div className="relative mt-2 h-1.5" aria-hidden="true">
            <span className="absolute inset-y-0 left-1/2 w-px bg-border" />
            <span className={cn("absolute inset-y-0 rounded-full", r.net >= 0 ? "left-1/2 bg-bullish" : "right-1/2 bg-bearish")} style={{ width: `${(Math.abs(r.net) / maxAbs) * 50}%` }} />
          </div>
        </li>
      ))}
    </ul>
    <ScrollRegion label={caption} className="hidden sm:block">
      <table className="w-full min-w-[560px] text-body-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="[&_th]:shadow-[inset_0_calc(-1*var(--hairline))_0_hsl(var(--separator-strong))]">
          <tr className="text-left">
            <th scope="col" className="px-2 py-2.5">{groupLabel}</th>
            <th scope="col" className="px-2 py-2.5 text-right">Trades</th>
            <th scope="col" className="px-2 py-2.5 text-right">Win rate</th>
            <th scope="col" className="px-2 py-2.5 text-right">Expectancy</th>
            <th scope="col" className="px-2 py-2.5 text-right">Profit factor</th>
            <th scope="col" className="px-2 py-2.5 text-right">Net P&amp;L</th>
            <th scope="col" className="w-[28%] px-2 py-2.5"><span className="sr-only">Share of P&amp;L</span></th>
          </tr>
        </thead>
        <tbody className="[&_tr]:border-t [&_tr]:border-border font-num tabular-nums">
          {rows.map((r) => {
            const w = (Math.abs(r.net) / maxAbs) * 50;
            return (
              <tr key={r.key}>
                <th scope="row" className="px-2 py-2.5 text-left font-sans font-semibold text-foreground">
                  {r.label}
                  {r.hint ? <span className="block text-body-sm font-normal text-muted-foreground">{r.hint}</span> : null}
                </th>
                <td className="px-2 py-2.5 text-right">{r.trades}</td>
                <td className="px-2 py-2.5 text-right">{pct(r.winRate, 0)}</td>
                <td className={cn("px-2 py-2.5 text-right", tone(r.expectancy))}>{signedINR(r.expectancy)}</td>
                <td className="px-2 py-2.5 text-right">{ratio(r.profitFactor)}</td>
                <td className={cn("px-2 py-2.5 text-right font-semibold", tone(r.net))}>{signedINR(r.net)}</td>
                <td className="px-2 py-2.5" aria-hidden="true">
                  <div className="relative h-2 rounded-pill">
                    <div className="absolute inset-y-0 left-1/2 w-px bg-separator-strong" />
                    <div
                      className={cn("absolute inset-y-0 rounded-pill", r.net >= 0 ? "left-1/2 bg-bullish" : "right-1/2 bg-bearish")}
                      style={{ width: `${w}%` }}
                    />
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </ScrollRegion>
    </>
  );
}
