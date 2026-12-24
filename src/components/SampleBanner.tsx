import { CloudOff, Database, FlaskConical, PlugZap } from "lucide-react";
import { touchHitArea } from "@/components/ui/touch-target";
import { ConnectLiveHelp } from "@/components/dashboard/ConnectLiveHelp";
import type { BannerKind } from "@/lib/marketData/banner";
import { useBannerState } from "@/lib/marketData/useBannerState";
import { cn } from "@/lib/utils";

/** Tinted strip; the hairline above it is drawn in the tone colour so it reads as one unit. */
const TONE: Record<BannerKind, string> = {
  sample: "bg-warning/[0.07] shadow-[inset_0_1px_0_hsl(var(--separator))]",
  demo: "bg-warning/[0.07] shadow-[inset_0_1px_0_hsl(var(--separator))]",
  cached: "bg-info/[0.07] shadow-[inset_0_1px_0_hsl(var(--separator))]",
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
          className={cn(touchHitArea, "inline-flex h-6 shrink-0 items-center gap-1 rounded-capsule bg-primary/10 px-2.5 font-semibold text-primary-ink transition-colors duration-fast hover:bg-primary/20 focus-visible:outline-none focus-visible:shadow-ember")}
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
 * Global data-provenance strip (32 px), for screens under 1024 px; wider ones show SampleChip in the
 * toolbar row instead. The app shell docks it to the bottom of the floating
 * toolbar, so it stays on screen on every page and every scroll position. Driven by the proxy
 * reachability gate and navigator.onLine, so individual pages do not need their own banners.
 */
export function SampleBanner({ className }: { className?: string }) {
  const state = useBannerState();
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
      <span className={cn("shrink-0 font-[550]", state.kind === "cached" ? "text-info" : "text-warning")}>{state.badge}</span>
      <span aria-hidden="true" className="text-muted-foreground">
        ·
      </span>
      <span className="min-w-0 truncate text-muted-foreground">{state.message}</span>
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
