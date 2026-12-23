import { memo, useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { motionReduced } from "@/lib/motion";

/**
 * A price that shows what moved. When `value` changes, only the digits that differ roll in (from
 * below for a rise, from above for a fall) and settle from the gain / loss colour back to their own.
 * The true number is on screen from the first frame: it never counts through prices that were not
 * quoted. The first render and reduced motion do not animate.
 */
export const LiveNumber = memo(function LiveNumber({ value, text, className }: { value: number; text: string; className?: string }) {
  const tailRef = useRef<HTMLSpanElement>(null);
  const prev = useRef({ value, text });
  // The last change stays split into head + changed tail until the next one.
  const split = useRef(0);
  if (prev.current.text !== text) {
    const before = prev.current.text;
    let i = 0;
    while (i < text.length && i < before.length && text[i] === before[i]) i++;
    // Different lengths mean the digits shifted: roll the whole number.
    split.current = before.length === text.length ? i : 0;
  }

  useLayoutEffect(() => {
    const was = prev.current;
    prev.current = { value, text };
    const el = tailRef.current;
    if (was.text === text || !el || typeof el.animate !== "function" || motionReduced()) return;
    const up = value >= was.value;
    el.animate(
      [
        { transform: `translateY(${up ? "0.45em" : "-0.45em"})`, opacity: 0, color: `hsl(var(--${up ? "bullish" : "bearish"}))` },
        { transform: "none", opacity: 1, color: `hsl(var(--${up ? "bullish" : "bearish"}))`, offset: 0.35 },
        { transform: "none", opacity: 1 },
      ],
      { duration: 900, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
    );
  }, [value, text]);

  return (
    <span className={cn("whitespace-nowrap", className)}>
      {split.current > 0 ? text.slice(0, split.current) : null}
      <span ref={tailRef} className="inline-block">
        {text.slice(split.current)}
      </span>
    </span>
  );
});
