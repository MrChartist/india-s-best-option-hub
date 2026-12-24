import { useLayoutEffect, useRef, useState } from "react";

export interface ThumbBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Tracks the active item's box inside a segmented control, so one indicator can slide between items
 * (transform only). Observes state flips and size changes, so it also works for controlled lists,
 * wrapping rows and late font loading. `box` is null until something active has been measured; the
 * active item paints itself until then.
 */
export function useSlidingThumb(enabled: boolean, activeSelector: string) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState<ThumbBox | null>(null);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!enabled || !list) return;
    const measure = () => {
      const active = list.querySelector<HTMLElement>(activeSelector);
      if (!active || active.offsetWidth === 0) {
        setBox(null);
        return;
      }
      const next = { x: active.offsetLeft, y: active.offsetTop, w: active.offsetWidth, h: active.offsetHeight };
      setBox((prev) => (prev && prev.x === next.x && prev.y === next.y && prev.w === next.w && prev.h === next.h ? prev : next));
    };
    // The observer reports once, right after layout and before paint, so the first measurement costs
    // nothing extra. Measuring here instead would force a layout for every control on the page.
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (!ro) measure();
    const observeItems = () => Array.from(list.children).forEach((el) => ro?.observe(el));
    const mo = new MutationObserver((records) => {
      if (records.some((r) => r.type === "childList")) observeItems();
      measure();
    });
    mo.observe(list, { subtree: true, attributes: true, attributeFilter: ["data-state"], childList: true });
    ro?.observe(list);
    observeItems();
    return () => {
      mo.disconnect();
      ro?.disconnect();
    };
  }, [enabled, activeSelector]);

  return { listRef, box };
}
