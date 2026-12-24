import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowDownUp, Layers } from "lucide-react";
import { ScrollRegion } from "@/components/ScrollRegion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { strategyBuilderUrl } from "@/components/option-chain/basket";
import { EXIT_REASON_LABEL, WEEKDAY_SHORT, legsSummary, tradeToBasketLegs, type ExitReason, type Trade } from "@/lib/backtest";
import { formatDateIST, formatINR, formatNumberIN } from "@/lib/options";
import { cn } from "@/lib/utils";
import { dayMonth, signedINR, tone } from "./format";

const PAGE = 25;

const REASON_VARIANT: Record<ExitReason, "bullish" | "bearish" | "info" | "neutral" | "warning"> = {
  target: "bullish",
  stop: "bearish",
  time: "info",
  dte: "info",
  expiry: "neutral",
  end: "warning",
};

type SortKey = "id" | "net";

/** Short badge text so the table fits beside the form on a laptop. */
const REASON_SHORT: Record<ExitReason, string> = { target: "Target", stop: "Stop", time: "Time", dte: "DTE exit", expiry: "Expiry", end: "Data end" };

/** Per-leg exit of an intraday per-leg-stop trade, e.g. "Stop 11:00". */
function LegExit({ l }: { l: Trade["legs"][number] }) {
  if (!l.exitTime) return null;
  const reason = l.exitReason ?? "time";
  return (
    <span className={cn("ml-1", reason === "stop" ? "text-bearish" : reason === "target" ? "text-bullish" : "text-muted-foreground")} title={`${EXIT_REASON_LABEL[reason]} at ${l.exitTime}`}>
      · {reason === "time" ? "Exit" : REASON_SHORT[reason]} {l.exitTime}
    </span>
  );
}

/** "→ 9 Oct · 2 sessions" for EOD trades, "09:20 → 11:00" (plus re-entry) for intraday ones. */
function timing(t: Trade): string {
  if (t.entryTime) return `${t.entryTime} → ${t.exitTime ?? ""}${t.reentry ? ` · re-entry ${t.reentry}` : ""}`;
  return `→ ${dayMonth(t.exitDate)} · ${t.daysHeld} session${t.daysHeld === 1 ? "" : "s"}`;
}

/** Phone layout: one card per trade with the hero P&L, legs and the builder link. */
function TradeCard({ t, cum, symbol, sample }: { t: Trade; cum: number; symbol: string; sample: boolean }) {
  const { legs } = tradeToBasketLegs(t, symbol);
  return (
    <li className="py-3.5 first:pt-1">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-body-sm font-semibold text-foreground">
            <span className="text-muted-foreground">#{t.id}</span> {dayMonth(t.entryDate)} {WEEKDAY_SHORT[t.weekday]}
          </p>
          <p className="text-body-sm text-muted-foreground">{timing(t)}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className={cn("font-num text-[19px] font-semibold leading-6 tracking-[-0.02em] tabular-nums", tone(t.net))}>{signedINR(t.net)}</p>
          <Badge variant={REASON_VARIANT[t.reason]}>{REASON_SHORT[t.reason]}</Badge>
        </div>
      </div>
      <ul className="mt-2 space-y-0.5 font-num text-body-sm tabular-nums">
        {t.legs.map((l) => (
          <li key={`${l.side}-${l.type}-${l.strike}-${l.expiry}`} className="flex justify-between gap-2">
            <span>
              <span className={cn("font-semibold", l.side === "BUY" ? "text-bullish" : "text-bearish")}>{l.side === "BUY" ? "B" : "S"}</span> {l.lots}× {l.type === "FUT" ? "FUT" : `${formatNumberIN(l.strike)} ${l.type}`}
            </span>
            <span className="text-muted-foreground">
              {formatNumberIN(l.entry, 2)} → {formatNumberIN(l.exit, 2)}
              <LegExit l={l} />
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex items-center justify-between gap-2 text-body-sm text-muted-foreground">
        <span>
          Exp {dayMonth(t.expiry)} · {formatINR(t.charges, { decimals: 0 })} costs · total {signedINR(cum)}
        </span>
        {legs.length > 0 ? (
          <Button asChild size="icon" variant="outline" className="h-11 w-11 shrink-0 rounded-full">
            <Link to={strategyBuilderUrl(legs)} aria-label={`Open trade ${t.id} in the Strategy Builder${sample ? " (sample prices)" : ""}`}>
              <Layers aria-hidden="true" />
            </Link>
          </Button>
        ) : null}
      </div>
    </li>
  );
}

/** Per-trade results with an "Open in builder" link for each row (cards on phones). */
export function TradesTable({ trades, symbol, sample }: { trades: Trade[]; symbol: string; sample: boolean }) {
  const [shown, setShown] = useState(PAGE);
  const [sort, setSort] = useState<SortKey>("id");
  const rows = useMemo(() => {
    let cum = 0;
    const withCum = trades.map((t) => ({ t, cum: (cum += t.net) }));
    return sort === "net" ? [...withCum].sort((a, b) => a.t.net - b.t.net) : withCum;
  }, [trades, sort]);
  if (trades.length === 0) return null;
  const visible = rows.slice(0, shown);
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <p className="text-body-sm text-muted-foreground">
          Showing {visible.length} of {trades.length} trades{sort === "net" ? ", worst first" : ""}. Prices are per unit; P&amp;L is for the whole position.
        </p>
        <Button size="pill" variant="outline" className="shrink-0 max-sm:h-11" onClick={() => setSort((s) => (s === "id" ? "net" : "id"))} aria-pressed={sort === "net"}>
          <ArrowDownUp aria-hidden="true" /> {sort === "net" ? "Sort by date" : "Worst first"}
        </Button>
      </div>
      <ol className="divide-y divide-border sm:hidden" aria-label={`Backtest trades for ${symbol}`}>
        {visible.map(({ t, cum }) => (
          <TradeCard key={t.id} t={t} cum={cum} symbol={symbol} sample={sample} />
        ))}
      </ol>
      <ScrollRegion label="Backtest trades" className="hidden sm:block">
        <table className="w-full min-w-[680px] text-body-sm">
          <caption className="sr-only">Backtest trades for {symbol}{sample ? " on the sample dataset" : ""}</caption>
          <thead className="[&_th]:shadow-[inset_0_calc(-1*var(--hairline))_0_hsl(var(--separator-strong))]">
            <tr className="text-left">
              <th scope="col" className="py-2.5 pl-1 pr-1">#</th>
              <th scope="col" className="px-1.5 py-2.5">Entry → exit</th>
              <th scope="col" className="px-1.5 py-2.5">Expiry</th>
              <th scope="col" className="px-1.5 py-2.5">Legs (entry → exit)</th>
              <th scope="col" className="px-1.5 py-2.5 text-right">Spot</th>
              <th scope="col" className="px-1.5 py-2.5 text-right">Premium</th>
              <th scope="col" className="px-1.5 py-2.5 text-right">Net P&amp;L</th>
              <th scope="col" className="px-1.5 py-2.5"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody className="[&_tr]:border-t [&_tr]:border-border font-num tabular-nums">
            {visible.map(({ t, cum }) => {
              const { legs, droppedFutures } = tradeToBasketLegs(t, symbol);
              return (
                <tr key={t.id} className="align-top transition-colors duration-fast hover:bg-foreground/[0.03]">
                  <td className="py-2.5 pl-1 pr-1 text-muted-foreground">{t.id}</td>
                  <td className="whitespace-nowrap px-1.5 py-2.5">
                    <span className="font-semibold text-foreground">{dayMonth(t.entryDate)}</span>
                    <span className="text-muted-foreground"> {WEEKDAY_SHORT[t.weekday]}</span>
                    <span className="block text-body-sm text-muted-foreground">{timing(t)}</span>
                  </td>
                  <td className="whitespace-nowrap px-1.5 py-2.5">
                    {formatDateIST(t.expiry)}
                    <span className="block text-body-sm text-muted-foreground">DTE {t.entryDte}{t.vix ? ` · VIX ${formatNumberIN(t.vix, 1)}` : ""}</span>
                  </td>
                  <td className="px-1.5 py-2.5">
                    <ul className="space-y-0.5">
                      {t.legs.map((l) => (
                        <li key={`${l.side}-${l.type}-${l.strike}-${l.expiry}`} className="whitespace-nowrap text-body-sm">
                          <span className={cn("font-semibold", l.side === "BUY" ? "text-bullish" : "text-bearish")}>{l.side === "BUY" ? "B" : "S"}</span>{" "}
                          {l.lots}× {l.type === "FUT" ? "FUT" : `${formatNumberIN(l.strike)} ${l.type}`}
                          {l.expiry !== t.expiry ? <span className="text-muted-foreground"> · {dayMonth(l.expiry)}</span> : null}
                          <span className="text-muted-foreground">
                            {" "}
                            {formatNumberIN(l.entry, 2)} → {formatNumberIN(l.exit, 2)}
                          </span>
                          <LegExit l={l} />
                          {l.modelEntry || l.modelExit ? (
                            <span className="ml-1 text-warning" title="Priced with Black-76: the strike had no close that day">
                              *
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                    <span className="sr-only">{legsSummary(t)}</span>
                  </td>
                  <td className="whitespace-nowrap px-1.5 py-2.5 text-right">
                    {formatNumberIN(t.entrySpot, 0)}
                    <span className="block text-body-sm text-muted-foreground">→ {formatNumberIN(t.exitSpot, 0)}</span>
                  </td>
                  <td className="whitespace-nowrap px-1.5 py-2.5 text-right">
                    <span className={t.netPremium >= 0 ? "text-bullish" : "text-foreground"} title={t.netPremium >= 0 ? "Net credit received" : "Net debit paid"}>
                      {signedINR(t.netPremium)}
                    </span>
                    <span className="block text-body-sm text-muted-foreground">
                      {formatINR(t.charges, { decimals: 0 })} costs
                    </span>
                  </td>
                  <td className={cn("whitespace-nowrap px-1.5 py-2.5 text-right font-semibold", tone(t.net))}>
                    <span title={`Running total ${signedINR(cum)}`}>{signedINR(t.net)}</span>
                    <span className="mt-0.5 flex justify-end">
                      <Badge variant={REASON_VARIANT[t.reason]} title={EXIT_REASON_LABEL[t.reason]}>
                        {REASON_SHORT[t.reason]}
                      </Badge>
                    </span>
                  </td>
                  <td className="px-1.5 py-2.5">
                    {legs.length > 0 ? (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button asChild size="icon" variant="outline" className="h-8 w-8 rounded-full">
                            <Link to={strategyBuilderUrl(legs)} aria-label={`Open trade ${t.id} in the Strategy Builder`}>
                              <Layers aria-hidden="true" />
                            </Link>
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent className="max-w-[240px] text-body-sm">
                          Open in the Strategy Builder. Loads the entry legs at their {sample ? "sample " : ""}entry prices for {formatDateIST(t.entryDate)}.
                          {droppedFutures ? " Futures legs are not carried over." : ""}
                        </TooltipContent>
                      </Tooltip>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-body-sm text-muted-foreground" title="The builder basket carries options only">
                        <AlertTriangle className="h-3 w-3" aria-hidden="true" /> Futures
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </ScrollRegion>
      {shown < rows.length ? (
        <div className="flex justify-center">
          <Button variant="outline" className="max-sm:h-11 max-sm:w-full" onClick={() => setShown((n) => n + PAGE * 2)}>
            Show {Math.min(PAGE * 2, rows.length - shown)} more
          </Button>
        </div>
      ) : null}
    </div>
  );
}
