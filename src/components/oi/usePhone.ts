import { useSyncExternalStore } from "react";

/** Below Tailwind's `sm`: the phone layouts (options in a bottom sheet, fewer controls in a row). */
const QUERY = "(max-width: 639px)";

const list = () => (typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(QUERY) : null);

function subscribe(cb: () => void) {
  const m = list();
  m?.addEventListener?.("change", cb);
  return () => m?.removeEventListener?.("change", cb);
}

/** True on phone widths, right from the first render, so the page never draws the wide layout first. */
export function usePhone(): boolean {
  return useSyncExternalStore(subscribe, () => !!list()?.matches, () => false);
}
