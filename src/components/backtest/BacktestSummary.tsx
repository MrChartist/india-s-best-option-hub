import type { ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { BacktestStats } from "@/lib/backtest";
import { DASH, formatCompactIN, formatNumberIN } from "@/lib/options";
import { cn } from "@/lib/utils";
import { pct, ratio, signedCompact, tone } from "./format";

interface Tile {
  id: string;
  label: string;
  value: string;
  sub?: ReactNode;
  tone?: string;
  help: string;
}

/** Headline statistics for a backtest run as a grid of tiles. */
export function BacktestSummary({ stats, capital, intraday = false }: { stats: BacktestStats; capital: number; intraday?: boolean }) {
  const s = stats;
  const tiles: Tile[] = [
    {
      id: "net",
      label: "Net P&L",
      value: signedCompact(s.netPnl),
      tone: tone(s.netPnl),
      sub: <>{pct(s.returnPct, 1, true)} on {formatCompactIN(capital, { symbol: true })}</>,
      help: "Total profit after every charge and slippage, and the return on the starting capital.",
    },
    {
      id: "win",
      label: "Win rate",
      value: pct(s.winRate, 1),
      sub: `${s.wins} won · ${s.losses} lost`,
      help: "Share of trades that closed with a net profit. Break-even trades count as losses.",
    },
    {
      id: "exp",
      label: "Expectancy",
      value: signedCompact(s.expectancy),
      tone: tone(s.expectancy),
      sub: `per trade · ${s.trades} trades`,
      help: "Average net P&L per trade: what each new trade has made on average.",
    },
    {
      id: "pf",
      label: "Profit factor",
      value: ratio(s.profitFactor),
      tone: Number.isFinite(s.profitFactor) || s.profitFactor === Infinity ? (s.profitFactor >= 1 ? "text-bullish" : "text-bearish") : undefined,
      sub: Number.isFinite(s.payoffRatio) ? `Avg win ÷ loss ${ratio(s.payoffRatio)}` : DASH,
      help: "Money won on winners divided by money lost on losers. Above 1 is profitable.",
    },
    {
      id: "dd",
      label: "Max drawdown",
      value: s.maxDrawdown > 0 ? `−${formatCompactIN(s.maxDrawdown, { symbol: true })}` : "₹0",
      tone: s.maxDrawdown > 0 ? "text-bearish" : undefined,
      sub: s.maxDrawdown > 0 ? `${pct(-s.maxDrawdownPct, 1)} from peak` : "No drawdown",
      help: "Largest fall of the daily equity curve (including open positions marked at the close) from its previous high.",
    },
    {
      id: "avg",
      label: "Avg win / loss",
      value: `${signedCompact(s.avgWin)} / ${signedCompact(s.avgLoss)}`,
      sub: `Streaks: ${s.maxConsecLosses} losses · ${s.maxConsecWins} wins`,
      help: "Average net P&L of winning trades and of losing trades, and the most losing (and winning) trades in a row.",
    },
    {
      id: "sharpe",
      label: "Sharpe-like",
      value: ratio(s.sharpe),
      sub: Number.isFinite(s.cagrPct) ? `CAGR ${pct(s.cagrPct, 1, true)}` : `Recovery ${ratio(s.recoveryFactor)}`,
      help: intraday
        ? "Mean ÷ standard deviation of the equity change between tested days, × √252 (risk-free rate 0). Tested days are not consecutive sessions, so read it as a rough ratio. Needs 20 days."
        : "Mean ÷ standard deviation of daily equity changes, × √252 (risk-free rate 0). CAGR annualises the return.",
    },
    {
      id: "costs",
      label: "Charges paid",
      value: formatCompactIN(s.charges, { symbol: true }),
      sub: intraday ? `${formatCompactIN(s.trades ? s.charges / s.trades : NaN, { symbol: true })} per trade` : `Avg hold ${Number.isFinite(s.avgDaysHeld) ? formatNumberIN(s.avgDaysHeld, 1) : DASH} sessions`,
      help: "Brokerage, STT (including exercise STT at expiry), exchange, SEBI, stamp duty and GST across all trades.",
    },
  ];
  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-tile border border-separator bg-separator shadow-card sm:grid-cols-4" role="list" aria-label="Backtest summary">
      {tiles.map((t) => (
        <div key={t.id} role="listitem" className="min-w-0 bg-card px-3 py-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" className="max-w-full truncate rounded-chip text-left text-label text-muted-foreground underline decoration-dotted decoration-muted-foreground/50 underline-offset-2 focus-visible:shadow-focus focus-visible:outline-none">
                {t.label}
              </button>
            </TooltipTrigger>
            <TooltipContent className="max-w-[260px] text-body-sm">{t.help}</TooltipContent>
          </Tooltip>
          <div className={cn("truncate font-num text-lead font-semibold tabular-nums", t.tone)}>{t.value}</div>
          {t.sub ? <div className="truncate text-body-sm text-muted-foreground">{t.sub}</div> : null}
        </div>
      ))}
    </div>
  );
}
