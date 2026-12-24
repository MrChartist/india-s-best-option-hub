import { useSyncExternalStore } from "react";

const QUERY = "(max-width: 767px)";

function subscribe(cb: () => void): () => void {
  const m = window.matchMedia?.(QUERY);
  m?.addEventListener?.("change", cb);
  return () => m?.removeEventListener?.("change", cb);
}

/** True below 768 px, already on the first render, so a page never draws its desktop layout and then jumps. */
export function usePhone(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.innerWidth < 768,
    () => false,
  );
}
