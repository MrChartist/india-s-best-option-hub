/**
 * One dismissible row of tags: the session and its next change, the next NIFTY and SENSEX expiries
 * and the India VIX regime. Scrolls sideways on phones.
 */
import { useMemo } from "react";
import { Link } from "react-router-dom";
import { Activity, CalendarClock, X } from "lucide-react";
import { touchHitArea } from "@/components/ui/touch-target";
import { dteLabel, formatDateIST, formatNumberIN, getExpiries, getMarketSession, nextSessionChange, type MarketSession } from "@/lib/options";
import { TONE_TEXT, vixRegime } from "./dashboardModel";
import { useDashAllIndices } from "./useDashboardData";
import { useNow } from "./useNow";
import { cn } from "@/lib/utils";

const TAG = "flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] border border-separator px-2.5 text-body-sm [@media(pointer:coarse)]:h-9";

const SESSION_TEXT: Record<MarketSession, string> = {
  "pre-open": "Pre-open session",
  open: "Market open",
  closing: "Closing session",
  closed: "Market closed",
  holiday: "Exchange holiday",
  weekend: "Weekend",
};

interface Props {
  onDismiss: () => void;
}

export function WelcomeBanner({ onDismiss }: Props) {
  const now = useNow(60_000);
  const { data } = useDashAllIndices();
  const vix = data?.vix?.value ?? null;
  const regime = vixRegime(vix);

  const ctx = useMemo(() => {
    const session = getMarketSession(now);
    const next = nextSessionChange(now);
    const nifty = getExpiries("NIFTY", now, 1)[0];
    const sensex = getExpiries("SENSEX", now, 1)[0];
    return { session, next, nifty, sensex };
  }, [now]);

  const open = ctx.session === "open";
  const day = (d: string) => formatDateIST(d).replace(/ \d{4}$/, "");

  return (
    <div role="region" aria-label="Market context" className="flex items-center gap-1.5">
      <ul className="-mx-3 flex min-w-0 flex-1 gap-1.5 overflow-x-auto px-3 scrollbar-hide sm:mx-0 sm:flex-wrap sm:px-0">
        <li className={cn(TAG, open ? "bg-wash-profit" : "bg-surface")}>
          <span className={cn("h-2 w-2 shrink-0 rounded-full", open ? "bg-bullish" : "bg-muted-foreground")} aria-hidden="true" />
          <span className={cn("font-medium", open ? "text-bullish" : "text-foreground")}>{SESSION_TEXT[ctx.session]}</span>
          {ctx.next.label !== "—" ? <span className="text-muted-foreground">{ctx.next.label}</span> : null}
        </li>
        {(
          [
            ["NIFTY", ctx.nifty],
            ["SENSEX", ctx.sensex],
          ] as const
        ).map(([name, expiry]) =>
          expiry ? (
            <li key={name} className="shrink-0">
              <Link to={`/expiry-day?symbol=${name}`} className={cn(TAG, "bg-surface transition-colors duration-fast hover:bg-accent focus-visible:shadow-focus focus-visible:outline-none")}>
                <CalendarClock className="h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
                <span className="font-medium text-foreground">
                  {name} expiry {day(expiry.date)}
                </span>
                <span className="font-num tabular-nums text-muted-foreground">{dteLabel(expiry.date, now)}</span>
              </Link>
            </li>
          ) : null,
        )}
        {regime && vix !== null ? (
          <li className={cn(TAG, "bg-surface")}>
            <Activity className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--tone-purple-ink))]" aria-hidden="true" />
            <span className="font-medium text-foreground">
              VIX <span className="font-num tabular-nums">{formatNumberIN(vix, 2)}</span>
            </span>
            <span className={TONE_TEXT[regime.tone]}>{regime.label.toLowerCase()}</span>
          </li>
        ) : null}
      </ul>
      <button
        type="button"
        onClick={onDismiss}
        className={cn(touchHitArea, "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-pill text-muted-foreground hover:bg-control-track hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none")}
        aria-label="Dismiss market context line"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
