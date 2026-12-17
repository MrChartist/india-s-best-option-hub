import { useEffect, useState, useSyncExternalStore } from "react";
import { CloudOff, Database, FlaskConical, PlugZap } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ConnectLiveHelp } from "@/components/dashboard/ConnectLiveHelp";
import { useProxyStatus } from "@/lib/api/proxyClient";
import { bannerState, type BannerKind } from "@/lib/marketData/banner";
import { cn } from "@/lib/utils";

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
function useDeviceOnline(): boolean {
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

/** Tinted strip; the hairline above it is drawn in the tone colour so it reads as one unit. */
const TONE: Record<BannerKind, string> = {
  sample: "bg-wash-warning/80 shadow-[inset_0_1px_0_hsl(var(--warning)/0.18)]",
  demo: "bg-wash-warning/80 shadow-[inset_0_1px_0_hsl(var(--warning)/0.18)]",
  cached: "bg-wash-info/80 shadow-[inset_0_1px_0_hsl(var(--info)/0.18)]",
};

const ICON: Record<BannerKind, typeof Database> = {
  sample: Database,
  demo: FlaskConical,
  cached: CloudOff,
};

/** Banner link that opens the plain-language "How to connect live data" sheet. */
function ConnectLink() {
  return (
    <ConnectLiveHelp
      align="start"
      trigger={
        <button
          type="button"
          className="inline-flex h-6 shrink-0 items-center gap-1 rounded-capsule px-2 font-semibold text-primary-ink underline-offset-2 transition-colors duration-fast hover:underline focus-visible:outline-none focus-visible:shadow-ember"
        >
          <PlugZap className="h-3 w-3 max-[359px]:hidden" aria-hidden="true" />
          <span className="min-[480px]:hidden">Connect</span>
          <span className="max-[479px]:hidden">Connect live data</span>
        </button>
      }
    />
  );
}

/**
 * Global data-provenance strip (32 px). The app shell docks it to the bottom of the floating
 * toolbar, so it stays on screen on every page and every scroll position. Driven by the proxy
 * reachability gate and navigator.onLine, so individual pages do not need their own banners.
 */
export function SampleBanner({ className }: { className?: string }) {
  const gate = useProxyStatus();
  const online = useDeviceOnline();
  const now = useTicker(gate.status === "offline" && gate.nextRetryAt !== null && online);
  const state = bannerState(gate, online, now);
  if (!state) return null;
  const Icon = ICON[state.kind];

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        // Below 360 px the icons drop and the gaps tighten so "Proxy offline" and "Connect" fit in full.
        "flex h-8 shrink-0 items-center gap-1.5 overflow-hidden px-3 text-xs text-foreground min-[360px]:gap-2 sm:px-3.5",
        TONE[state.kind],
        className,
      )}
      data-testid="sample-banner"
      data-kind={state.kind}
    >
      <Icon className={cn("h-3.5 w-3.5 shrink-0 max-[359px]:hidden", state.kind === "cached" ? "text-info" : "text-warning")} aria-hidden="true" />
      <Badge variant={state.kind === "cached" ? "info" : "default"}>{state.badge}</Badge>
      <span aria-hidden="true" className="text-muted-foreground">
        ·
      </span>
      <span className="min-w-0 truncate font-medium">{state.message}</span>
      {state.showStartProxy && (
        <>
          <span aria-hidden="true" className="text-muted-foreground">
            ·
          </span>
          <ConnectLink />
        </>
      )}
      {state.detail && (
        <span className="ml-auto hidden shrink-0 font-num tabular-nums text-muted-foreground sm:inline">{state.detail}</span>
      )}
    </div>
  );
}
