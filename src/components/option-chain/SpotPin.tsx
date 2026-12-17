import { useEffect, useState, type RefObject } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatNumberIN } from "@/lib/options";
import { SPOT_PILL_SELECTOR, spotPinSide, type SpotPinSide } from "./spotPinSide";

interface SpotPinProps {
  /** The chain's scroll box. */
  scrollRef: RefObject<HTMLDivElement | null>;
  spot: number;
  symbol: string;
  /** Changes whenever the spot line can move to another place in the DOM (re-observe). */
  watchKey: string;
  onJump: () => void;
}

/**
 * The spot pill pinned to the top or bottom edge of the chain while the spot line is scrolled out
 * of view. It owns its own state: scrolling never re-renders the table or its rows.
 */
export function SpotPin({ scrollRef, spot, symbol, watchKey, onJump }: SpotPinProps) {
  const [side, setSide] = useState<SpotPinSide>(null);
  const [edges, setEdges] = useState({ top: 0, bottom: 0 });

  useEffect(() => {
    const root = scrollRef.current;
    const target = root?.querySelector<HTMLElement>(SPOT_PILL_SELECTOR);
    if (!root || !target || typeof IntersectionObserver === "undefined") {
      setSide(null);
      return;
    }
    // The sticky header and footer cover the scroll box's edges: the visible band is between them.
    const head = Math.round(root.querySelector("thead")?.getBoundingClientRect().height ?? 0);
    const foot = Math.round(root.querySelector("tfoot")?.getBoundingClientRect().height ?? 0);
    setEdges((e) => (e.top === head && e.bottom === foot ? e : { top: head, bottom: foot }));
    const io = new IntersectionObserver(
      (entries) => {
        const last = entries[entries.length - 1];
        if (last) setSide(spotPinSide(last));
      },
      { root, rootMargin: `-${head}px 0px -${foot}px 0px`, threshold: 0 },
    );
    io.observe(target);
    return () => io.disconnect();
  }, [scrollRef, watchKey]);

  if (!side || !(spot > 0)) return null;
  const Arrow = side === "top" ? ArrowUp : ArrowDown;
  const value = formatNumberIN(spot, 2, { minDecimals: 2 });
  return (
    <button
      type="button"
      onClick={onJump}
      aria-label={`${symbol} spot ${value} is ${side === "top" ? "above" : "below"} the visible strikes. Scroll back to ATM`}
      title="Back to ATM"
      data-spot-pin={side}
      style={side === "top" ? { top: edges.top + 6 } : { bottom: edges.bottom + 6 }}
      className={cn(
        "absolute left-1/2 z-[12] inline-flex h-6 -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-pill bg-foreground pl-1.5 pr-2.5 text-[11px] font-semibold tabular-nums text-background",
        "shadow-[0_2px_8px_-2px_hsl(var(--foreground)/0.35)] transition-transform duration-fast hover:scale-[1.03] focus-visible:shadow-focus focus-visible:outline-none",
        "motion-safe:animate-in motion-safe:fade-in-0 motion-reduce:transition-none motion-reduce:hover:scale-100",
        side === "top" ? "motion-safe:slide-in-from-top-1" : "motion-safe:slide-in-from-bottom-1",
      )}
    >
      <Arrow className="h-3 w-3" aria-hidden="true" strokeWidth={2.5} />
      {value}
    </button>
  );
}
