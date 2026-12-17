/** Pure helpers for the pinned spot pill (SpotPin.tsx). */

export type SpotPinSide = "top" | "bottom" | null;

/** Selector for the ink spot pill on the spot line (the element the observer watches). */
export const SPOT_PILL_SELECTOR = "[data-spot-pill]";

/**
 * Which edge the spot line has left the scroll area by, from one IntersectionObserver entry.
 * Visible → null; above the visible band → "top"; below → "bottom".
 */
export function spotPinSide(entry: Pick<IntersectionObserverEntry, "isIntersecting" | "boundingClientRect" | "rootBounds">): SpotPinSide {
  if (entry.isIntersecting || !entry.rootBounds) return null;
  const r = entry.boundingClientRect;
  const mid = r.top + r.height / 2;
  return mid < entry.rootBounds.top + entry.rootBounds.height / 2 ? "top" : "bottom";
}
