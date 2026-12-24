/** Share of contracts held long (green) against short (red), with the 50% mark. */
import { cn } from "@/lib/utils";

export function LongShortBar({ pct, className }: { pct: number; className?: string }) {
  const ok = Number.isFinite(pct);
  return (
    <span aria-hidden="true" className={cn("relative flex h-2.5 w-full gap-[3px]", className)}>
      {ok ? (
        <>
          <span className="h-full min-w-[3px] rounded-pill bg-bullish" style={{ width: `${pct}%` }} />
          <span className="h-full min-w-[3px] flex-1 rounded-pill bg-bearish" />
          <span className="absolute -inset-y-[3px] left-1/2 w-[2px] -translate-x-1/2 rounded-pill bg-foreground shadow-[0_0_0_1.5px_hsl(var(--card))]" />
        </>
      ) : (
        <span className="h-full flex-1 rounded-pill bg-foreground/10" />
      )}
    </span>
  );
}
