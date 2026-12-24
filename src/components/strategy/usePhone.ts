import { useSyncExternalStore } from "react";

const QUERY = "(max-width: 639px)";

const subscribe = (cb: () => void) => {
  const mq = window.matchMedia?.(QUERY);
  mq?.addEventListener?.("change", cb);
  return () => mq?.removeEventListener?.("change", cb);
};

/** True on phone widths. Read during render, so the phone layout is there on the first paint (no jump). */
export function usePhone(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia?.(QUERY)?.matches ?? false, () => false);
}
