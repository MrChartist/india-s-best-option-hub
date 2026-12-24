import { useMemo } from "react";
import { monthlyReturns, type Trade } from "@/lib/backtest";
import { DASH } from "@/lib/options";
import { cn } from "@/lib/utils";
import { heatWash, pct, signedINR } from "./format";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Net return per calendar month (by exit date) as % of capital, one row of months per year. */
export function MonthlyHeatmap({ trades, capital }: { trades: Trade[]; capital: number }) {
  const cells = useMemo(() => monthlyReturns(trades, capital), [trades, capital]);
  const years = useMemo(() => [...new Set(cells.map((c) => c.year))], [cells]);
  if (!cells.length) return <p className="px-1 py-6 text-center text-body-sm text-muted-foreground">No closed trades to group by month.</p>;
  const maxAbs = Math.max(...cells.map((c) => Math.abs(c.pct)).filter(Number.isFinite), 0);
  return (
    <div className="space-y-4">
      {years.map((y) => {
        const row = cells.filter((c) => c.year === y);
        const total = row.reduce((a, c) => a + c.net, 0);
        const totalPct = capital > 0 ? (total / capital) * 100 : NaN;
        return (
          <section key={y} aria-label={`Monthly returns ${y}`} className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2 px-1">
              <h3 className="font-num text-body-sm font-semibold text-foreground">{y}</h3>
              <p className="font-num text-body-sm tabular-nums text-muted-foreground">
                Year <span className={cn("font-semibold", total > 0 ? "text-bullish" : total < 0 ? "text-bearish" : "text-foreground")}>{pct(totalPct, 1, true)}</span> · {signedINR(total)}
              </p>
            </div>
            <ol className="grid grid-cols-4 gap-1 sm:grid-cols-6 xl:grid-cols-12">
              {MONTHS.map((name, i) => {
                const c = row.find((x) => x.m === i + 1);
                const has = !!c && c.trades > 0;
                const label = has ? `${name} ${y}: ${pct(c.pct, 1, true)}, ${signedINR(c.net)} over ${c.trades} trade${c.trades === 1 ? "" : "s"}` : `${name} ${y}: no closed trades`;
                return (
                  <li
                    key={name}
                    aria-label={label}
                    title={label}
                    className={cn("min-w-0 rounded-[12px] px-1.5 py-1.5 text-center", has ? "text-foreground" : "border border-border text-muted-foreground")}
                    style={has ? { background: heatWash(c.pct, maxAbs) } : undefined}
                  >
                    <span className="block text-[12.5px] font-medium text-muted-foreground">{name}</span>
                    <span className="block truncate font-num text-body-sm font-semibold tabular-nums">{has ? pct(c.pct, 1, true) : DASH}</span>
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}
      <p className="px-1 text-body-sm text-muted-foreground">Net of charges, as a % of starting capital, by the month each trade closed. Stronger shading means a bigger month.</p>
    </div>
  );
}
