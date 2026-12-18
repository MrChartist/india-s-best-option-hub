import { isFeedLive, useFeedStatus } from "@/hooks/useWebSocket";
import { useEffect, useState } from "react";
import { ArrowUpRight, Circle, Clock, Github } from "lucide-react";
import { useLiveIndices } from "@/hooks/useMarketData";
import { useProxyStatus } from "@/lib/api/proxyClient";
import { formatTimeIST } from "@/lib/options";
import { BRAND, withUtm } from "@/lib/brand/links";
import { modKeyLabel } from "@/hooks/useKeyboardShortcuts";
import { cn } from "@/lib/utils";
import { touchHitArea } from "@/components/ui/touch-target";

const GITHUB_URL = withUtm(BRAND.repo, "status-footer");
const SITE_URL = withUtm(BRAND.site, "status-footer");

interface SnapshotStats {
  count: number;
  symbols: string[];
  recording: boolean;
  lastTs: number | null;
}

async function readSnapshotStats(): Promise<SnapshotStats | null> {
  try {
    // Dynamic import keeps the IndexedDB snapshot store out of the app-shell chunk.
    const mod = await import("@/lib/snapshotStore");
    if (typeof mod.getSnapshotStats !== "function") return null;
    const stats = await mod.getSnapshotStats();
    if (!stats || typeof stats.count !== "number") return null;
    return stats;
  } catch {
    return null;
  }
}

/** Polls the local snapshot store every minute. Returns null when unavailable. */
function useSnapshotStats(): SnapshotStats | null {
  const [stats, setStats] = useState<SnapshotStats | null>(null);
  useEffect(() => {
    let alive = true;
    const tick = () => {
      readSnapshotStats().then((s) => {
        if (alive) setStats(s);
      });
    };
    tick();
    const id = window.setInterval(tick, 60_000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);
  return stats;
}

/** Minute-resolution IST clock (60 s interval, aligned to the next minute boundary). */
function MinuteClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let interval: number | undefined;
    const align = window.setTimeout(() => {
      setNow(new Date());
      interval = window.setInterval(() => setNow(new Date()), 60_000);
    }, 60_000 - (Date.now() % 60_000));
    return () => {
      window.clearTimeout(align);
      if (interval !== undefined) window.clearInterval(interval);
    };
  }, []);
  return (
    <span className="flex items-center gap-1.5">
      <Clock className="h-3 w-3" aria-hidden="true" />
      <time dateTime={now.toISOString()} className="font-num tabular-nums">
        {formatTimeIST(now)}
      </time>
    </span>
  );
}

function RecordingStatus({ stats }: { stats: SnapshotStats | null }) {
  if (!stats) return null;
  const label = stats.recording
    ? `Recording · ${stats.count.toLocaleString("en-IN")} snapshots`
    : stats.count > 0
      ? `${stats.count.toLocaleString("en-IN")} snapshots saved`
      : "Not recording";
  const title = stats.lastTs ? `Last snapshot ${formatTimeIST(stats.lastTs)}` : "No snapshots stored on this device yet";
  return (
    <span className="hidden items-center gap-1.5 sm:flex [@media(max-height:500px)]:!hidden" title={title}>
      <Circle
        className={cn("h-2 w-2", stats.recording ? "fill-bearish text-bearish" : "fill-muted-foreground-subtle text-muted-foreground-subtle")}
        aria-hidden="true"
      />
      <span>{label}</span>
    </span>
  );
}

export const StatusFooter = () => {
  const { data: indicesResult } = useLiveIndices();
  const proxy = useProxyStatus();
  const isConnected = indicesResult?.isLive || false;
  const streaming = isFeedLive(useFeedStatus());
  const stats = useSnapshotStats();
  // "Live" means live quotes; whether ticks stream or quotes are polled is said separately, so the
  // footer never claims a streaming feed that is not connected.
  const feedLabel = isConnected
    ? streaming
      ? "Live · streaming"
      : "Live · polling"
    : proxy.sampleMode
      ? "Sample mode"
      : proxy.status === "offline"
        ? "Proxy offline · sample data"
        : proxy.status === "unknown"
          ? "Connecting…"
          : "Feed offline";

  return (
    <footer
      // Finder-style status bar: one 24px line on desktop and on phones in landscape (height is scarce
      // there); otherwise below lg the disclaimer wraps onto its own line. On touch screens it is at
      // least 44px tall and is the positioning box for the GitHub link's hit area (see below).
      className="mac-toolbar relative flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-0.5 px-3 py-1 text-micro text-muted-foreground shadow-[inset_0_var(--hairline)_0_hsl(var(--separator))] lg:h-6 lg:flex-nowrap lg:py-0 [@media(max-height:500px)]:h-6 [@media(max-height:500px)]:flex-nowrap [@media(max-height:500px)]:py-0 [@media(pointer:coarse)]:min-h-11"
      aria-label="Status and disclaimer"
    >
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex items-center gap-1.5">
          <span
            className={cn("h-1.5 w-1.5 shrink-0 rounded-full", isConnected ? "bg-bullish" : "bg-bearish")}
            aria-hidden="true"
          />
          <span>{feedLabel}</span>
        </span>
        <RecordingStatus stats={stats} />
        <span className="hidden truncate lg:inline [@media(max-height:500px)]:inline">Data for education and research. Not investment advice.</span>
      </div>

      <div className="flex shrink-0 items-center gap-3">
        <span className="hidden items-center gap-2 xl:flex">
          <kbd className="rounded-chip bg-control-track px-1 font-sans">{modKeyLabel("K")}</kbd> Search
          <kbd className="rounded-chip bg-control-track px-1 font-sans">R</kbd> Refresh
        </span>
        <MinuteClock />
        <a
          href={SITE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(
            touchHitArea,
            "hidden items-center gap-0.5 rounded-sm transition-colors duration-fast hover:text-foreground sm:flex [@media(max-height:500px)]:!hidden",
          )}
        >
          mrchartist.com
          <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
        <a
          href={GITHUB_URL}
          target="_blank"
          rel="noopener noreferrer"
          // Touch screens: the 12px icon's hit area is the footer's full-height right corner (44px
          // wide), not a box centred on the icon, which would reach up into the tab bar above.
          className="flex items-center gap-1 rounded-sm transition-colors duration-fast hover:text-foreground [@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:inset-y-0 [@media(pointer:coarse)]:after:right-0 [@media(pointer:coarse)]:after:w-11 [@media(pointer:coarse)]:after:content-['']"
          aria-label="Source code on GitHub (opens in a new tab)"
        >
          <Github className="h-3 w-3" aria-hidden="true" />
          <span className="hidden md:inline">GitHub</span>
        </a>
      </div>

      <p className="w-full lg:hidden [@media(max-height:500px)]:hidden">Data for education and research. Not investment advice.</p>
    </footer>
  );
};
