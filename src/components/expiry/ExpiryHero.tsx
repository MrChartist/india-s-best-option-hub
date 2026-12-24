/**
 * Expiry day headline: how long is left and what the ATM straddle costs now, then two bars on the
 * same scale that answer the page's question: how much of the session has gone, and how much of the
 * premium has gone with it (with a mark where time decay alone would put it).
 */
import { memo, type ReactNode } from "react";
import { AlarmClock } from "lucide-react";
import { Hero, HERO_LABEL, HERO_NUMBER } from "@/components/oi/kit";
import { toneInk } from "@/components/oi/toneInk";
import { Badge } from "@/components/ui/badge";
import { HelpTip } from "@/components/ui/help-tip";
import { dteLabel, formatDateIST, formatPct, getContractSpec, getMarketSession, istDateString, toISTDate, type MarketSession } from "@/lib/options";
import { cn } from "@/lib/utils";
import { expiryWeekday, hhmmIST, settlementWindowState, shiftedFromDate } from "./expiryMath";
import { useNow } from "./useExpirySession";

const SESSION_TEXT: Record<MarketSession, string> = {
  "pre-open": "Pre-open",
  open: "Market open",
  closing: "Closing session",
  closed: "Market closed",
  holiday: "Exchange holiday",
  weekend: "Weekend",
};

function hms(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(Math.floor(s / 3600))}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
}

/** The only part that ticks every second. */
const Countdown = memo(function Countdown({ symbol, expiry }: { symbol: string; expiry: string }) {
  const now = useNow(1000);
  const today = istDateString(now) === expiry;
  const left = toISTDate(expiry, "15:30").getTime() - now.getTime();
  const settle = settlementWindowState(now, expiry);
  return (
    <div className="min-w-0">
      <p className={HERO_LABEL} style={toneInk("orange")}>
        {today ? "Time to 15:30" : "Time to expiry"}
      </p>
      <p role="timer" aria-live="off" aria-label={`Time to expiry ${dteLabel(expiry, now)}`} className={cn(HERO_NUMBER, "whitespace-nowrap max-[359px]:text-[28px]")}>
        {left <= 0 ? "Settled" : today ? hms(left) : dteLabel(expiry, now)}
      </p>
      <p className="text-[13px] leading-5 text-muted-foreground">
        <span className="font-semibold text-foreground">{symbol}</span> {expiryWeekday(expiry).slice(0, 3)}, {formatDateIST(expiry).replace(/ \d{4}$/, "")}
      </p>
      {today && left > 0 ? (
        <p className={cn("text-[12px] leading-4", settle === "averaging" ? "font-semibold text-warning" : "text-muted-foreground")}>{settle === "averaging" ? "Settlement averaging is running now" : "Settles on the last 30 min average"}</p>
      ) : null}
    </div>
  );
});

function Track({ label, help, share, mark, markLabel, tone, zone, name }: { label: string; help: string; share: number; mark?: number; markLabel?: string; tone: string; zone?: number; name: string }) {
  const ok = Number.isFinite(share);
  const pct = Math.min(100, Math.max(0, (ok ? share : 0) * 100));
  const at = mark !== undefined && Number.isFinite(mark) ? Math.min(100, Math.max(0, mark * 100)) : null;
  return (
    <div>
      <div className="flex items-center justify-between gap-2 text-[13px]">
        <span className="flex items-center gap-1 font-medium">
          {label} <HelpTip text={help} label={`About ${label}`} />
        </span>
        <span className="font-num font-semibold tabular-nums">
          {ok ? formatPct(share * 100, { decimals: share > 0 && share < 0.1 ? 1 : 0 }) : "—"}
          {at !== null && markLabel ? <span className="ml-2 font-normal text-muted-foreground">{markLabel}</span> : null}
        </span>
      </div>
      <div className="relative mt-1 h-3 rounded-pill border border-border" role="progressbar" aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
        <div className={cn("absolute inset-y-[-1px] left-[-1px] rounded-pill", tone)} style={{ width: `calc(${pct}% + ${pct > 0 ? 2 : 0}px)` }} />
        {zone !== undefined ? <span className="absolute inset-y-[-1px] right-[-1px] rounded-r-pill border border-warning" style={{ left: `${zone * 100}%` }} /> : null}
        {at !== null ? <span className="absolute -inset-y-1 w-[3px] -translate-x-1/2 rounded-pill bg-foreground shadow-[0_0_0_2px_hsl(var(--card))]" style={{ left: `${at}%` }} /> : null}
      </div>
    </div>
  );
}

export function ExpiryHero({
  symbol,
  expiry,
  type,
  at,
  decayPct,
  theoryDecayPct,
  premium,
  premiumSub,
  badges,
  controls,
  children,
}: {
  symbol: string;
  expiry: string;
  type?: "weekly" | "monthly";
  /** Time of the last snapshot, so both bars describe the same moment. */
  at?: number;
  /** Share of the opening straddle gone (0..1, negative when it gained). */
  decayPct: number;
  theoryDecayPct: number;
  premium: ReactNode;
  premiumSub: ReactNode;
  badges?: ReactNode;
  controls?: ReactNode;
  children?: ReactNode;
}) {
  const now = useNow(30_000);
  if (!expiry) {
    return (
      <Hero label="Expiry countdown">
        <p className="text-body-sm text-muted-foreground">No upcoming expiry found for {symbol}.</p>
      </Hero>
    );
  }
  const session = getMarketSession(now, getContractSpec(symbol)?.exchange ?? "NSE");
  const today = istDateString(now) === expiry;
  const ref = at && at > 0 ? at : now.getTime();
  const day = istDateString(new Date(ref));
  const open = toISTDate(day, "09:15").getTime();
  const close = toISTDate(day, "15:30").getTime();
  const progress = Math.min(1, Math.max(0, (ref - open) / (close - open)));
  const settleStart = (toISTDate(day, "15:00").getTime() - open) / (close - open);
  const movedFrom = shiftedFromDate(symbol, expiry);
  const grew = decayPct < 0;

  return (
    <Hero label="Expiry countdown">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {today ? (
            <Badge variant="warning">
              <AlarmClock aria-hidden="true" /> Expiry today
            </Badge>
          ) : (
            <Badge variant="info">{type === "monthly" ? "Monthly" : "Weekly"} expiry</Badge>
          )}
          <Badge variant={session === "open" ? "bullish" : "neutral"}>{SESSION_TEXT[session]}</Badge>
          {movedFrom ? (
            <Badge variant="warning" title={`The regular ${expiryWeekday(movedFrom)} expiry falls on an exchange holiday, so the contract expires on the previous trading day.`}>
              Moved from {expiryWeekday(movedFrom).slice(0, 3)} {formatDateIST(movedFrom).replace(/ \d{4}$/, "")} (holiday)
            </Badge>
          ) : null}
          {badges}
        </div>
        {controls}
      </div>

      <div className="mt-2 grid gap-x-10 gap-y-3 lg:grid-cols-[auto_minmax(0,1fr)] lg:items-center">
        <div className="grid grid-cols-2 gap-3 lg:gap-10">
          <Countdown symbol={symbol} expiry={expiry} />
          <div className="min-w-0 max-lg:text-right">
            <p className={HERO_LABEL} style={toneInk("blue")}>
              Straddle now
            </p>
            <p className={cn(HERO_NUMBER, "whitespace-nowrap max-[359px]:text-[28px]")}>{premium}</p>
            <p className="truncate text-[13px] leading-5 tabular-nums text-muted-foreground">{premiumSub}</p>
          </div>
        </div>
        <div className="space-y-3">
          <Track
            label={at ? `Session gone by ${hhmmIST(ref)}` : "Session gone"}
            help="Share of the 09:15 to 15:30 IST trading day that has passed. The outlined end is the 15:00 to 15:30 window whose average sets the settlement price."
            name="Trading session elapsed"
            share={progress}
            tone="bg-primary"
            zone={settleStart}
          />
          <Track
            label={grew ? "Premium gone (it grew)" : "Premium gone"}
            help="Share of the opening straddle premium lost so far. The mark shows where the Black-76 model puts it if only time had passed since the open, with spot and IV unchanged. Past the mark, premium is fading faster than time alone explains."
            name="Opening straddle premium decayed"
            share={decayPct}
            mark={theoryDecayPct}
            markLabel={`model ${formatPct(theoryDecayPct * 100, { decimals: theoryDecayPct < 0.1 ? 1 : 0 })}`}
            tone="bg-chart-put"
          />
        </div>
      </div>
      {children}
    </Hero>
  );
}
