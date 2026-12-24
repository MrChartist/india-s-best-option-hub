import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { formatCompactIN, formatNumberIN, MINUS, type OptionType, type Side } from "@/lib/options";
import type { LegView } from "./chainModel";
import type { CellContext } from "./columns";

const DASH = "—";
const fin = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

function num(v: number, dp = 2): string {
  return fin(v) ? formatNumberIN(v, dp, { minDecimals: dp }) : DASH;
}

/** Two-line chain cells: value on line 1, change on line 2 (Groww-style list cells). */
const CELL_VALUE_SIZE = "text-[length:var(--chain-fs)] font-[450] leading-[var(--chain-lh)]";
export const CELL_VALUE = `${CELL_VALUE_SIZE} text-foreground`;
export const CELL_SUB =
  "text-[length:var(--chain-sub-fs)] font-medium leading-[var(--chain-sub-lh)] [letter-spacing:var(--chain-sub-ls)]";

function signTone(x: number): string {
  return x > 0 ? "text-bullish" : x < 0 ? "text-bearish" : "text-muted-foreground";
}

function signed(x: number, body: string): string {
  return `${x > 0 ? "+" : x < 0 ? MINUS : ""}${body}`;
}

function pctBody(pct: number, dp = 2): string {
  const a = Math.abs(pct);
  return a >= 1000 ? ">999" : a.toFixed(dp);
}

/** Signed change in gain / loss colour ("+1.2L (+4.5%)"). No arrows: the colour and sign carry it. */
export function ChangeText({
  value,
  pct,
  compact = false,
  stacked = false,
  className,
}: {
  value: number | null;
  pct?: number | null;
  compact?: boolean;
  /** Put the % on a second line (keeps chain columns narrow). */
  stacked?: boolean;
  className?: string;
}) {
  if (value === null || !fin(value)) {
    if (pct !== null && pct !== undefined && fin(pct)) return <ChangePct pct={pct} className={className} />;
    return <span className={cn("text-muted-foreground", className)}>{DASH}</span>;
  }
  const body = compact ? formatCompactIN(Math.abs(value)) : formatNumberIN(Math.abs(value), 2, { minDecimals: 2 });
  const hasPct = pct !== undefined && pct !== null && fin(pct);
  return (
    <span className={cn("whitespace-nowrap", stacked && "inline-flex flex-col items-end [[data-side=PE]_&]:items-start", signTone(value), className)}>
      <span className={cn(stacked && CELL_VALUE_SIZE)}>{signed(value, body)}</span>
      {hasPct && (
        <span className={cn(stacked ? CELL_SUB : "ml-1 text-[0.85em]")}>
          {stacked ? signed(pct, `${pctBody(pct, 1)}%`) : `(${signed(pct, `${pctBody(pct, 1)}%`)})`}
        </span>
      )}
    </span>
  );
}

export function ChangePct({ pct, className, dp = 1 }: { pct: number; className?: string; dp?: number }) {
  return <span className={cn("whitespace-nowrap", signTone(pct), className)}>{signed(pct, `${pctBody(pct, dp)}%`)}</span>;
}

export function DerivedMark({ on, children }: { on: boolean; children: ReactNode }) {
  if (!on) return <>{children}</>;
  return (
    <span title="Solved locally with Black-76 from the option price (the feed sent no IV)" className="underline decoration-muted-foreground/50 decoration-dotted underline-offset-2">
      {children}
    </span>
  );
}

/** CSS variable on the chain table holding the largest single-leg OI (see ChainTable). */
export const MAX_OI_VAR = "--chain-max-oi";

/**
 * OI bars under the strike: call OI grows left from the centre, put OI grows right, both scaled to the
 * largest single-leg OI on the chain (64px max each side). The "wall" reads at a glance.
 * Scaled with transform (compositor only), not width, so a tick never relayouts the row. The scale
 * reads the table's MAX_OI_VAR, so a new chain maximum restyles the bars without re-rendering every
 * row; pass `maxOi` to scale in JS instead (a bar shown outside the table).
 */
export function StrikeOIBars({ ceOi, peOi, maxOi }: { ceOi: number; peOi: number; maxOi?: number }) {
  const scale = (oi: number): string => {
    if (!(oi > 0)) return "scaleX(0)";
    if (maxOi !== undefined) return `scaleX(${Math.max(0.04, Math.min(1, oi / (maxOi > 0 ? maxOi : 1)))})`;
    return `scaleX(clamp(0.04, calc(${oi} / var(${MAX_OI_VAR}, ${oi})), 1))`;
  };
  return (
    <span
      className="mx-auto flex h-[3px] w-[128px] [.chain-wide_&]:w-[100px] items-center justify-center gap-[3px] [.chain-phone_&]:w-[80px]"
      title={`OI: calls ${formatCompactIN(ceOi)} · puts ${formatCompactIN(peOi)} (bars scaled to the largest strike)`}
      aria-hidden="true"
    >
      <span className="flex h-full flex-1 justify-end">
        <span className="h-full w-full origin-right rounded-pill bg-chart-call/80 transition-transform duration-settle ease-expo" style={{ transform: scale(ceOi) }} />
      </span>
      <span className="flex h-full flex-1 justify-start">
        <span className="h-full w-full origin-left rounded-pill bg-chart-put/80 transition-transform duration-settle ease-expo" style={{ transform: scale(peOi) }} />
      </span>
    </span>
  );
}

/**
 * Depth bar behind an OI number: the longer the bar, the more contracts sit at that strike, so the
 * walls stand out while you scroll. Calls grow away from the strike to the left, puts to the right.
 * Same compositor-only scaling against the table's MAX_OI_VAR as the bars under the strike.
 */
export function OiDepth({ oi, side }: { oi: number; side: OptionType }) {
  if (!(oi > 0)) return null;
  const ce = side === "CE";
  return (
    <span
      aria-hidden="true"
      data-oi-depth=""
      className={cn(
        "pointer-events-none absolute inset-x-0 inset-y-[3px] transition-transform duration-settle ease-expo",
        ce ? "origin-right rounded-l-[4px] bg-chart-call/[0.15] dark:bg-chart-call/[0.13]" : "origin-left rounded-r-[4px] bg-chart-put/[0.15] dark:bg-chart-put/[0.08]",
      )}
      style={{ transform: `scaleX(clamp(0.02, calc(${oi} / var(${MAX_OI_VAR}, ${oi})), 1))` }}
    />
  );
}

/** Open interest with its change % underneath. The side's largest OI gets a small "Max" tag. */
export function OiCell({ lv, ctx }: { lv: LegView; ctx: CellContext }) {
  const isCE = ctx.side === "CE";
  const isMax = ctx.model.maxOiStrike[isCE ? "ce" : "pe"] === ctx.row.strike;
  const chgPct = lv.oiChgPct;
  const chg = lv.leg.oiChange;
  return (
    <div className={cn("flex flex-col", isCE ? "items-end" : "items-start")}>
      <span className={cn("inline-flex items-center gap-1", !isCE && "flex-row-reverse")}>
        {isMax && (
          <span
            className={cn(
              "rounded-pill border px-1 text-[10px] font-semibold uppercase leading-[12px] tracking-[0.04em] [display:var(--chain-max-tag)]",
              isCE ? "border-chart-call/40 text-chart-call" : "border-chart-put/40 text-chart-put",
            )}
            title={`Highest ${ctx.side} OI on this chain`}
          >
            Max
          </span>
        )}
        <span className={cn(CELL_VALUE, isMax && "font-semibold")}>{lv.leg.oi > 0 ? formatCompactIN(lv.leg.oi) : DASH}</span>
      </span>
      {fin(chgPct) ? (
        <ChangePct pct={chgPct} dp={2} className={CELL_SUB} />
      ) : fin(chg) && chg !== 0 ? (
        <span className={cn(CELL_SUB, signTone(chg))}>{signed(chg, formatCompactIN(Math.abs(chg)))}</span>
      ) : null}
    </div>
  );
}

export function LtpCell({ lv, ctx }: { lv: LegView; ctx: CellContext }) {
  const pct = lv.ltpChgPct;
  const abs = lv.ltpChg;
  return (
    <div className={cn("flex flex-col", ctx.side === "CE" ? "items-end" : "items-start")}>
      <span className={CELL_VALUE}>{lv.leg.ltp > 0 ? num(lv.leg.ltp) : DASH}</span>
      {pct !== null && fin(pct) ? (
        <span className={cn(CELL_SUB, "whitespace-nowrap", signTone(pct))}>
          {/* Phones have room for the rupee change too: "−29.50 (−11.13%)". Both carry their sign:
              colour alone does not tell a colour-blind reader (or a screenshot) which way it went. */}
          {abs !== null && fin(abs) ? (
            <span className="hidden [.chain-phone_&]:inline">
              {signed(abs, formatNumberIN(Math.abs(abs), 2, { minDecimals: 2 }))} ({signed(pct, `${pctBody(pct)}%`)})
            </span>
          ) : null}
          <span className={cn(abs !== null && fin(abs) && "[.chain-phone_&]:hidden")}>{signed(pct, `${pctBody(pct)}%`)}</span>
        </span>
      ) : null}
    </div>
  );
}

export interface TradeButtonsProps {
  strike: number;
  side: OptionType;
  onTrade: (strike: number, type: OptionType, side: Side) => void;
  /** Within ±3 strikes of ATM: buttons stay faintly visible even without hover. */
  near: boolean;
}

/**
 * Buy / sell buttons in their own narrow column next to the strike, so they never cover the LTP.
 * Small round outline capsules that fill on hover. Hidden until row hover or focus on mouse devices
 * (faint on ATM±3), always shown on touch screens, stacked on phones so the prices keep their room.
 */
export function TradeButtons({ strike, side, onTrade, near }: TradeButtonsProps) {
  const label = `${strike} ${side}`;
  const btn =
    // chain-trade-btn: an invisible, wider tap area on touch screens (chain.css); data-trade picks its side.
    "chain-trade-btn grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full border border-border bg-card text-[11px] font-semibold leading-none transition-[background-color,border-color,color,transform] duration-fast active:scale-[0.94] focus-visible:shadow-focus focus-visible:outline-none [@media(pointer:coarse)]:h-7 [@media(pointer:coarse)]:w-7 [@media(pointer:coarse)]:text-[12px]";
  return (
    <div
      className={cn(
        "flex items-center justify-center gap-1 transition-opacity duration-fast max-sm:flex-col max-sm:gap-1",
        near ? "opacity-40" : "opacity-0",
        "focus-within:opacity-100 group-hover/row:opacity-100 group-aria-selected/row:opacity-100 [@media(hover:none)]:opacity-100",
      )}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onTrade(strike, side, "BUY");
        }}
        data-trade="BUY"
        className={cn(btn, "text-bullish hover:border-bullish hover:bg-bullish hover:text-bullish-foreground")}
        aria-label={`Buy ${label}: add to basket`}
        title={`Buy ${label}`}
      >
        B
      </button>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onTrade(strike, side, "SELL");
        }}
        data-trade="SELL"
        className={cn(btn, "text-bearish hover:border-bearish hover:bg-bearish hover:text-bearish-foreground")}
        aria-label={`Sell ${label}: add to basket`}
        title={`Sell ${label}`}
      >
        S
      </button>
    </div>
  );
}

export function LiquidityDots({ score }: { score: number }) {
  if (!score) return <span className="text-muted-foreground">{DASH}</span>;
  return (
    <span className="inline-flex items-center gap-[3px]" role="img" aria-label={`Liquidity ${score} of 5`} title={`Liquidity ${score}/5 (spread and volume rank)`}>
      {[1, 2, 3, 4, 5].map((level) => (
        <span key={level} className={cn("h-1.5 w-1.5 rounded-full", level <= score ? (score >= 4 ? "bg-bullish" : score >= 3 ? "bg-warning" : "bg-bearish") : "bg-control-track")} />
      ))}
    </span>
  );
}
