/**
 * Toolbar ticker: the indices and India VIX on every page. Each quote links to its page. The row
 * wraps inside a one-line window, so quotes that do not fit drop off whole instead of being cut, and
 * leave the tab order too.
 */
import { useLayoutEffect, useRef, useState } from "react";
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
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(quotes.length);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const items = [...el.children] as HTMLElement[];
      const top = items[0]?.offsetTop ?? 0;
      setShown(items.filter((i) => i.offsetTop === top).length);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [quotes.length]);
  if (quotes.length === 0) return null;
  return (
    <div ref={ref} role="group" aria-label="Market ticker" className={cn("h-10 min-w-0 flex-1 flex-wrap items-center gap-x-0.5 overflow-hidden", className)}>
      {quotes.map((q, i) => {
        const pct = typeof q.changePct === "number" && Number.isFinite(q.changePct) ? q.changePct : null;
        const flat = pct === null || Number(pct.toFixed(2)) === 0;
        const up = (pct ?? 0) > 0;
        const tone = flat ? "text-muted-foreground" : up !== !!q.invert ? "text-bullish" : "text-bearish";
        return (
          <Link
            key={q.key}
            to={q.to}
            className={cn(
              "flex h-10 shrink-0 flex-col justify-center rounded-lg px-2.5 transition-colors duration-fast hover:bg-[hsl(var(--tile))] focus-visible:shadow-focus focus-visible:outline-none",
              i >= shown && "invisible",
            )}
          >
            <span className="flex items-baseline justify-between gap-2 text-[11px] leading-[14px]">
              <span className="font-medium text-muted-foreground">{q.label}</span>
            {pct !== null ? (
              <span className={cn("font-num font-medium tabular-nums", tone)}>
                {flat ? "" : up ? "+" : MINUS}
                {formatNumberIN(Math.abs(pct), 2, { minDecimals: 2 })}%
              </span>
            ) : null}
            </span>
            <LiveNumber value={q.value} text={formatNumberIN(q.value, 2, { minDecimals: 2 })} className="font-num text-[14.5px] font-semibold leading-[18px] tabular-nums text-foreground" />
          </Link>
        );
      })}
    </div>
  );
}
