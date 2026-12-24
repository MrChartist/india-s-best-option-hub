import type { ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { touchHitArea } from "@/components/ui/touch-target";
import type { BacktestStats } from "@/lib/backtest";
import { DASH, formatCompactIN, formatNumberIN } from "@/lib/options";
import { cn } from "@/lib/utils";
import { pct, ratio, signedCompact, tone } from "./format";

interface Tile {
  id: string;
  /** Label tone. */
  ink: string;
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
      ink: "green",
      label: "Net P&L",
      value: signedCompact(s.netPnl),
      tone: tone(s.netPnl),
      sub: <>{pct(s.returnPct, 1, true)} on {formatCompactIN(capital, { symbol: true })}</>,
      help: "Total profit after every charge and slippage, and the return on the starting capital.",
    },
    {
      id: "win",
      ink: "blue",
      label: "Win rate",
      value: pct(s.winRate, 1),
      sub: `${s.wins} won · ${s.losses} lost`,
      help: "Share of trades that closed with a net profit. Break-even trades count as losses.",
    },
    {
      id: "exp",
      ink: "teal",
      label: "Expectancy",
      value: signedCompact(s.expectancy),
      tone: tone(s.expectancy),
      sub: `per trade · ${s.trades} trades`,
      help: "Average net P&L per trade: what each new trade has made on average.",
    },
    {
      id: "pf",
      ink: "purple",
      label: "Profit factor",
      value: ratio(s.profitFactor),
      tone: Number.isFinite(s.profitFactor) || s.profitFactor === Infinity ? (s.profitFactor >= 1 ? "text-bullish" : "text-bearish") : undefined,
      sub: Number.isFinite(s.payoffRatio) ? `Avg win ÷ loss ${ratio(s.payoffRatio)}` : DASH,
      help: "Money won on winners divided by money lost on losers. Above 1 is profitable.",
    },
    {
      id: "dd",
      ink: "orange",
      label: "Max drawdown",
      value: s.maxDrawdown > 0 ? `−${formatCompactIN(s.maxDrawdown, { symbol: true })}` : "₹0",
      tone: s.maxDrawdown > 0 ? "text-bearish" : undefined,
      sub: s.maxDrawdown > 0 ? `${pct(-s.maxDrawdownPct, 1)} from peak` : "No drawdown",
      help: "Largest fall of the daily equity curve (including open positions marked at the close) from its previous high.",
    },
    {
      id: "avg",
      ink: "indigo",
      label: "Avg win / loss",
      value: `${signedCompact(s.avgWin)} / ${signedCompact(s.avgLoss)}`,
      sub: `Streaks: ${s.maxConsecLosses} losses · ${s.maxConsecWins} wins`,
      help: "Average net P&L of winning trades and of losing trades, and the most losing (and winning) trades in a row.",
    },
    {
      id: "sharpe",
      ink: "pink",
      label: "Sharpe-like",
      value: ratio(s.sharpe),
      sub: Number.isFinite(s.cagrPct) ? `CAGR ${pct(s.cagrPct, 1, true)}` : `Recovery ${ratio(s.recoveryFactor)}`,
      help: intraday
        ? "Mean ÷ standard deviation of the equity change between tested days, × √252 (risk-free rate 0). Tested days are not consecutive sessions, so read it as a rough ratio. Needs 20 days."
        : "Mean ÷ standard deviation of daily equity changes, × √252 (risk-free rate 0). CAGR annualises the return.",
    },
    {
      id: "costs",
      ink: "slate",
      label: "Charges paid",
      value: formatCompactIN(s.charges, { symbol: true }),
      sub: intraday ? `${formatCompactIN(s.trades ? s.charges / s.trades : NaN, { symbol: true })} per trade` : `Avg hold ${Number.isFinite(s.avgDaysHeld) ? formatNumberIN(s.avgDaysHeld, 1) : DASH} sessions`,
      help: "Brokerage, STT (including exercise STT at expiry), exchange, SEBI, stamp duty and GST across all trades.",
    },
  ];
  const [net, win, ...rest] = tiles;
  const winPct = Number.isFinite(s.winRate) ? Math.min(100, Math.max(0, s.winRate)) : null;
  const label = (t: Tile, ink?: string) => (
    <Tooltip>
      <TooltipTrigger asChild openOnTap>
        <button
          type="button"
          className={cn(touchHitArea, "max-w-full truncate rounded-chip text-left text-[12.5px] font-medium leading-4 underline decoration-dotted decoration-current/40 underline-offset-[3px] focus-visible:shadow-focus focus-visible:outline-none", !ink && "text-muted-foreground")}
          style={ink ? { color: `hsl(var(--tone-${ink}-ink))` } : undefined}
        >
          {t.label}
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-[260px] text-body-sm">{t.help}</TooltipContent>
    </Tooltip>
  );
  return (
    <div className="rounded-[20px] border border-border bg-card p-3.5 sm:p-5" role="list" aria-label="Backtest summary">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div role="listitem" className="min-w-0">
          {label(net)}
          <div className={cn("font-num text-[44px] font-semibold leading-[50px] tracking-[-0.04em] tabular-nums sm:text-[56px] sm:leading-[62px]", net.tone)}>{net.value}</div>
          <div className="text-[13px] text-muted-foreground">{net.sub}</div>
        </div>
        <div role="listitem" className="w-full min-w-0 sm:w-[260px]">
          <div className="flex items-baseline justify-between gap-2">
            {label(win)}
            <span className="font-num text-[20px] font-semibold leading-6 tracking-[-0.02em] tabular-nums">{win.value}</span>
          </div>
          <div className="mt-1.5 flex h-2 gap-[3px]" aria-hidden="true">
            {winPct === null ? (
              <span className="flex-1 rounded-full bg-foreground/10" />
            ) : (
              <>
                <span className="rounded-full bg-bullish" style={{ width: `${winPct}%` }} />
                <span className="flex-1 rounded-full bg-bearish" />
              </>
            )}
          </div>
          <div className="mt-1 text-[13px] text-muted-foreground">{win.sub}</div>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {rest.map((t) => (
          <div key={t.id} role="listitem" className="min-w-0 rounded-[14px] border border-border px-3 py-2.5">
            {label(t, t.ink)}
            <div className={cn("font-num font-semibold leading-7 tracking-[-0.02em] tabular-nums", t.id === "avg" ? "whitespace-nowrap text-[14px] sm:text-[17px]" : "text-[17px] sm:text-[19px]", t.tone)}>{t.value}</div>
            {t.sub ? <div className="text-[12px] leading-4 text-muted-foreground">{t.sub}</div> : null}
          </div>
        ))}
      </div>
    </div>
  );
}
