import { useState, type KeyboardEvent, type PointerEvent } from "react";

/**
 * Point at, tap or drag along a row of `n` equal slots (strikes in a chart) and read one of them.
 * A mouse previews while it hovers; a tap, drag, click or arrow key picks and stays. Vertical page
 * scrolling keeps working on touch (`touch-action: pan-y` on the element). `at` maps a 0..1 position
 * to a slot when the slots are not evenly spaced.
 */
export function useScrub(n: number, picked: number, onPick: (i: number) => void, at?: (fraction: number) => number) {
  const [hover, setHover] = useState<number | null>(null);
  const slot = (e: PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const f = r.width > 0 ? Math.min(0.9999, Math.max(0, (e.clientX - r.left) / r.width)) : 0;
    return Math.min(n - 1, Math.max(0, at ? at(f) : Math.floor(f * n)));
  };
  const move = (i: number) => {
    setHover(null);
    onPick(Math.min(n - 1, Math.max(0, i)));
  };
  return {
    index: hover !== null && hover < n ? hover : picked,
    props: {
      onPointerDown: (e: PointerEvent<HTMLElement>) => onPick(slot(e)),
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        if (e.pointerType === "mouse") setHover(slot(e));
        else if (e.buttons > 0 || e.pressure > 0) onPick(slot(e));
      },
      onPointerLeave: () => setHover(null),
      onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
        const step: Record<string, number> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 5, PageDown: -5 };
        const to = e.key === "Home" ? 0 : e.key === "End" ? n - 1 : step[e.key] ? picked + step[e.key] : null;
        if (to === null) return;
        e.preventDefault();
        move(to);
      },
    },
  };
}
