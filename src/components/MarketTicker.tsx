/**
 * Toolbar ticker: the indices and India VIX on every page. Each quote links to its page. The row
 * wraps inside a one-line window, so quotes that do not fit drop off whole instead of being cut.
 */
import { Link } from "react-router-dom";
import { LiveNumber } from "@/components/ui/live-number";
import { formatNumberIN } from "@/lib/options";
import { cn } from "@/lib/utils";

export interface TickerQuote {
  key: string;
  label: string;
  value: number;
  changePct?: number;
  to: string;
  /** VIX: a rise is bad news, so the colour is inverted. */
  invert?: boolean;
}

const MINUS = "\u2212";

export function MarketTicker({ quotes, className }: { quotes: readonly TickerQuote[]; className?: string }) {
  if (quotes.length === 0) return null;
  return (
    <div role="group" aria-label="Market ticker" className={cn("h-8 min-w-0 flex-1 flex-wrap items-center gap-x-1 overflow-hidden", className)}>
      {quotes.map((q) => {
        const pct = typeof q.changePct === "number" && Number.isFinite(q.changePct) ? q.changePct : null;
        const flat = pct === null || Number(pct.toFixed(2)) === 0;
        const up = (pct ?? 0) > 0;
        const tone = flat ? "text-muted-foreground" : up !== !!q.invert ? "text-bullish" : "text-bearish";
        return (
          <Link
            key={q.key}
            to={q.to}
            className="flex h-8 shrink-0 items-center gap-1.5 rounded-pill px-2 transition-colors duration-fast hover:bg-[hsl(var(--tile))] focus-visible:shadow-focus focus-visible:outline-none"
          >
            <span className="text-[12px] font-medium text-muted-foreground">{q.label}</span>
            <LiveNumber value={q.value} text={formatNumberIN(q.value, 2, { minDecimals: 2 })} className="font-num text-[13px] font-medium tabular-nums text-foreground" />
            {pct !== null ? (
              <span className={cn("font-num text-[12px] font-medium tabular-nums", tone)}>
                {flat ? "" : up ? "+" : MINUS}
                {formatNumberIN(Math.abs(pct), 2, { minDecimals: 2 })}%
              </span>
            ) : null}
          </Link>
        );
      })}
    </div>
  );
}
