import { useEffect, useState, useSyncExternalStore } from "react";
import { useProxyStatus } from "@/lib/api/proxyClient";
import { bannerState, type BannerState } from "./banner";

function subscribeOnline(cb: () => void): () => void {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

const readOnline = () => (typeof navigator === "undefined" ? true : navigator.onLine !== false);

/** navigator.onLine as React state. */
export function useDeviceOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, readOnline, () => true);
}

/** Wall clock that only ticks while `active` (drives the "next check in" countdown). */
function useTicker(active: boolean, intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [active, intervalMs]);
  return now;
}

/** The data-provenance state shown by the toolbar (SampleChip on wide screens, SampleBanner below them). */
export function useBannerState(): BannerState | null {
  const gate = useProxyStatus();
  const online = useDeviceOnline();
  const now = useTicker(gate.status === "offline" && gate.nextRetryAt !== null && online);
  return bannerState(gate, online, now);
}
