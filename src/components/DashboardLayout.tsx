/*
 * App shell: a floating nav island (AppSidebar) beside a content column whose top bar is a
 * floating, translucent macOS-style toolbar. The page scrolls *under* the toolbar (vibrancy), so
 * <main> is padded by --shell-top, which is measured from the toolbar's real height (the docked
 * data-provenance strip, SampleBanner, adds 32px when shown).
 *
 * Native-shell hooks (src/lib/platform.ts): the same UI ships on the web, as Tauri desktop apps
 * (macOS, Windows) and as iOS / Android apps. applyPlatformAttributes() runs once at import and,
 * only inside a native wrapper, sets <html data-shell="desktop|mobile" data-os="...">. CSS in
 * src/index.css then
 *  - turns the toolbar into the window title bar (data-tauri-drag-region here, -webkit-app-region:
 *    drag on the bar, no-drag on every control);
 *  - leaves room for the macOS traffic lights (inside the island's top, or 76px of toolbar on narrow
 *    windows) when html[data-titlebar="overlay"] is set (macOS app only). Windows keeps its native
 *    title bar for now; the 140px caption-button space applies only once it uses an overlay too;
 *    never on ios / android;
 *  - keeps the canvas, island and toolbar materials in CSS variables (--material-island,
 *    --material-glass, --window-backdrop) so a desktop build can swap them for Mica / vibrancy.
 * The shell also honours env(safe-area-inset-*) (notch, home indicator, landscape) and gives every
 * shell control a 44px hit area on coarse pointers.
 */
import { lazy, Suspense, useState, useEffect, useCallback, useMemo, useRef, type RefObject } from "react";
import { useNavigate } from "react-router-dom";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/AppSidebar";
import { Link, Outlet, useLocation } from "react-router-dom";
import { MrChartistMark } from "@/components/brand/MrChartistLogo";
import { BRAND } from "@/lib/brand/links";
import { Button } from "@/components/ui/button";
import { StatusFooter } from "@/components/StatusFooter";
import { MobileTabBar } from "@/components/MobileTabBar";
import { SampleBanner } from "@/components/SampleBanner";
import { SHORTCUT_HELP, isMacPlatform, modKeyLabel, useKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";
import { findRoute } from "@/lib/routes";
import { probeProxy, useProxyStatus } from "@/lib/api/proxyClient";
import { startMarketWS } from "@/lib/websocketClient";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useLiveIndices, useMarketStatus, useAllIndices } from "@/hooks/useMarketData";
import { useFeedStatus } from "@/hooks/useWebSocket";
import { useQueryClient } from "@tanstack/react-query";
import { getActiveBroker } from "@/lib/brokerConfig";
import type { IndexData } from "@/lib/mockData";
import {
  dteLabel,
  formatDateIST,
  formatTimeIST,
  getExpiries,
  getMarketSession,
  nextSessionChange,
  type MarketSession,
} from "@/lib/options";
import { cn } from "@/lib/utils";
import { applyPlatformAttributes, platformOS } from "@/lib/platform";
import { usePreferences } from "@/lib/preferences";

applyPlatformAttributes();

// The alert engine (and the snapshot store, flow feeder and premium tide it pulls in) is out of the
// main chunk and mounts once the first page has loaded and the browser is idle (or the moment the
// user opens Alerts), so it never competes with the page for the network on a phone.
const AlertSystem = lazy(() => import("@/components/AlertSystem"));
import { Search, Bell, Timer, RefreshCw, Plane, Settings, ExternalLink, ChevronRight } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Badge } from "@/components/ui/badge";
import { PROXY_OFFLINE_HINT } from "@/lib/marketData/setupHelp";

const EXPIRY_SYMBOL = "NIFTY";

/** Chains recorded app-wide during market hours so flow, OI replay, IV and PCR history accrue on any page. */
const RECORD_SYMBOLS = [{ symbol: "NIFTY" }, { symbol: "BANKNIFTY" }, { symbol: "SENSEX" }];

// The command palette (cmdk, the F&O universe, route search) is only fetched on the first ⌘K or
// search click; hovering or focusing the search button warms the chunk.
const loadCommandPalette = () => import("@/components/CommandPalette").then((m) => ({ default: m.CommandPalette }));
const CommandPalette = lazy(loadCommandPalette);

// The snapshot recorder and its IndexedDB store load through a dynamic import, and only once the
// proxy is reachable: it records live chains only, so there is nothing to do in sample mode.
const SnapshotRecorderHost = lazy(() =>
  import("@/hooks/useSnapshotRecorder").then(({ useSnapshotRecorder }) => ({
    default: function SnapshotRecorder() {
      useSnapshotRecorder(RECORD_SYMBOLS);
      return null;
    },
  })),
);

function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>Press "g" then a letter to jump to a page. Shortcuts are ignored while typing.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          {SHORTCUT_HELP.map((group) => (
            <section key={group.category} className={group.category === "Navigation" ? "sm:row-span-2" : undefined}>
              <h3 className="mb-1.5 font-sans text-label text-muted-foreground">{group.category}</h3>
              <ul className="space-y-1">
                {group.items.map((item) => (
                  <li key={item.description} className="flex items-center justify-between gap-3 text-body">
                    <span className="text-foreground/90">{item.description}</span>
                    <span className="flex shrink-0 gap-1">
                      {item.keys.map((k) => (
                        <kbd key={k} className="min-w-[1.375rem] rounded-chip bg-control px-1 py-px text-center font-sans text-body-sm shadow-control">
                          {k === "Ctrl" && isMacPlatform() ? "⌘" : k.length === 1 ? k.toUpperCase() : k}
                        </kbd>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

const SESSION_META: Record<MarketSession, { label: string; short: string; tone: "open" | "edge" | "shut" }> = {
  "pre-open": { label: "Pre-open session", short: "Pre-open", tone: "edge" },
  open: { label: "Market open", short: "Open", tone: "open" },
  closing: { label: "Closing session", short: "Closing", tone: "edge" },
  closed: { label: "Market closed", short: "Closed", tone: "shut" },
  holiday: { label: "Exchange holiday", short: "Holiday", tone: "shut" },
  weekend: { label: "Weekend", short: "Weekend", tone: "shut" },
};

/**
 * Workspace pages (tables, chains, charts, boards, builders) use the full width up to 1760px, so a
 * 1920px screen is not left with empty bands either side. Reading pages keep a calm 1280px measure.
 */
const READING_PAGES = new Set<string>(["/events", "/learn", "/ecosystem", "/broker-settings", "/personalise"]);
const isReadingPage = (path: string) => READING_PAGES.has(path) || path.startsWith("/learn/");

/** 44px hit area on touch screens (WCAG 2.5.5 / Apple HIG) for every toolbar control. */
const COARSE_44 = "[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11";

/** Round 36px Control Center tile for the top bar (sidebar, refresh, alerts). */
const ROUND_ICON = cn(
  "shell-tile h-9 w-9 shrink-0 rounded-full border-0 text-muted-foreground hover:text-foreground [&_svg]:size-[18px] [@media(pointer:coarse)]:w-11",
  COARSE_44,
);

/** A status widget inside the tile cluster: 32px capsule (44px on touch). */
const WIDGET =
  "flex h-8 shrink-0 items-center gap-1.5 rounded-pill px-2.5 text-[13px] font-medium transition-colors duration-fast [@media(pointer:coarse)]:h-11";

const TONE_DOT: Record<"open" | "edge" | "shut", string> = {
  open: "bg-bullish",
  edge: "bg-warning",
  shut: "bg-muted-foreground/60",
};

/**
 * False until the window has loaded, a few more seconds have passed (lazy page chunks and charts are
 * often still downloading after "load" on a phone) and the browser has had an idle moment.
 */
function useAfterLoadIdle(settleMs = 4000): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let idle = 0;
    let timer = 0;
    const go = () => setReady(true);
    const schedule = () => {
      timer = window.setTimeout(() => {
        if (window.requestIdleCallback) idle = window.requestIdleCallback(go, { timeout: 5000 });
        else go();
      }, settleMs);
    };
    if (document.readyState === "complete") schedule();
    else window.addEventListener("load", schedule, { once: true });
    return () => {
      window.removeEventListener("load", schedule);
      if (idle) window.cancelIdleCallback?.(idle);
      window.clearTimeout(timer);
    };
  }, [settleMs]);
  return ready;
}

/** Re-renders on a fixed interval; keeps ticking state out of the layout. */
function useNow(intervalMs: number): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

/** Leaf component: the only part of the header that re-renders every second. */
function ISTClock() {
  const now = useNow(1000);
  return (
    <time
      dateTime={now.toISOString()}
      className={cn(WIDGET, "hidden font-num tabular-nums text-foreground min-[1360px]:flex")}
      aria-label={`Indian Standard Time ${formatTimeIST(now)}`}
    >
      {formatTimeIST(now, { seconds: true })}
    </time>
  );
}

/** Leaf component: countdown to the nearest NIFTY expiry (15:30 IST), refreshed each minute. */
function ExpiryCountdown() {
  const now = useNow(60_000);
  const next = useMemo(() => getExpiries(EXPIRY_SYMBOL, now, 1)[0], [now]);
  if (!next) return null;
  const label = dteLabel(next.date, now);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          className={cn(WIDGET, "hidden hover:bg-[hsl(var(--tile-hover))] focus-visible:shadow-focus focus-visible:outline-none sm:flex")}
          tabIndex={0}
          aria-label={`${EXPIRY_SYMBOL} exp ${label}: next expiry ${formatDateIST(next.date)}`}
        >
          <Timer className="h-4 w-4 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
          <span className="hidden font-regular text-muted-foreground 2xl:inline">{EXPIRY_SYMBOL} expiry</span>
          <span className="font-num font-medium tabular-nums text-foreground">{label}</span>
        </div>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {EXPIRY_SYMBOL} {next.type} expiry · {formatDateIST(next.date)}, 15:30 IST
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * One plain-text ticker pair: 12px muted name, 13px value, 12px signed % in gain/loss colour
 * (VIX inverts the colour: a rising VIX is bad news). Zero change is muted.
 */
function TickerItem({
  label,
  value,
  changePct,
  invert = false,
  className,
}: {
  label: string;
  value: string;
  changePct?: number;
  invert?: boolean;
  className?: string;
}) {
  const hasChange = typeof changePct === "number" && Number.isFinite(changePct);
  const pct = hasChange ? (changePct as number) : 0;
  const flat = !hasChange || Number(pct.toFixed(2)) === 0;
  const up = pct > 0;
  const good = invert ? !up : up;
  return (
    <div className={cn("flex shrink-0 items-baseline gap-1.5", className)}>
      <span className="text-[12px] font-medium text-muted-foreground">{label}</span>
      <span className="font-num text-[13px] font-medium tabular-nums text-foreground">{value}</span>
      {hasChange && (
        <span
          className={cn(
            "font-num text-[12px] font-[500] tabular-nums",
            flat ? "text-muted-foreground" : good ? "text-bullish" : "text-bearish",
          )}
        >
          {flat ? "" : up ? "+" : "\u2212"}
          {Math.abs(pct).toFixed(2)}%
        </span>
      )}
    </div>
  );
}

/**
 * Mail-style toolbar title: true once the page's own header ([data-page-header]) has scrolled
 * out of the content area, so the title is never shown twice. Pages without a PageHeader
 * always show it.
 */
function usePageHeaderHidden(mainRef: RefObject<HTMLElement>, barRef: RefObject<HTMLElement>, pathname: string): boolean {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const main = mainRef.current;
    if (!main) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const header = main.querySelector<HTMLElement>("[data-page-header]");
      if (!header) {
        setHidden(true);
        return;
      }
      // The page scrolls under the floating toolbar: "hidden" once it has passed beneath it.
      const edge = barRef.current?.getBoundingClientRect().bottom ?? main.getBoundingClientRect().top;
      setHidden(header.getBoundingClientRect().bottom <= edge + 4);
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(measure);
    };
    // Lazy pages mount their header after the route changes; re-measure when the DOM settles.
    const observer = new MutationObserver(schedule);
    observer.observe(main, { childList: true, subtree: true });
    main.addEventListener("scroll", schedule, { passive: true });
    schedule();
    return () => {
      observer.disconnect();
      main.removeEventListener("scroll", schedule);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [mainRef, barRef, pathname]);
  return hidden;
}

/** Height of the data-provenance strip (SampleBanner) docked under the toolbar row. */
const BANNER_PX = 32;

/**
 * Keeps --shell-top (the toolbar's bottom edge plus a 12px gap) and --shell-sb (main's scrollbar
 * width, so the toolbar lines up with the content column) current on the shell column.
 *
 * `reserveBanner`: while the first proxy probe is still out on the web, the provenance strip will
 * most likely appear (a public visitor has no local proxy), up to 4 s later and after the page has
 * painted. Its room is held from the start so the page does not jump down 32px when it docks.
 */
function useShellMetrics(
  columnRef: RefObject<HTMLElement>,
  headerRef: RefObject<HTMLElement>,
  mainRef: RefObject<HTMLElement>,
  barRef: RefObject<HTMLElement>,
  reserveBanner: boolean,
) {
  useEffect(() => {
    const column = columnRef.current;
    const header = headerRef.current;
    const main = mainRef.current;
    if (!column || !header || !main) return;
    const update = () => {
      const bar = barRef.current;
      const row = bar?.firstElementChild as HTMLElement | null | undefined;
      const banner = bar && row ? bar.offsetHeight - row.offsetHeight : 0;
      const reserve = reserveBanner ? Math.max(0, BANNER_PX - banner) : 0;
      column.style.setProperty("--shell-top", `${Math.round(header.offsetHeight) + reserve + 12}px`);
      column.style.setProperty("--shell-sb", `${Math.max(0, main.offsetWidth - main.clientWidth)}px`);
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(header);
    ro.observe(main);
    return () => ro.disconnect();
  }, [columnRef, headerRef, mainRef, barRef, reserveBanner]);
}

/** Query-key roots holding live market data; the R / refresh button only touches these. */
const LIVE_QUERY_KEYS = new Set<string>([
  "nse-indices",
  "nse-all-indices",
  "nse-market-status",
  "live-option-chain",
  "chain-multi",
  "chain-by-expiry",
  "chain-snapshot",
  "oi-secondary-chain",
  "sb-chain",
  "snapshot-recorder-chain",
  "screener",
  "sparkline",
  "flow-oi-spurts",
  "proxy-health",
]);

export default function DashboardLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [searchOpen, setSearchOpen] = useState(false);
  const [paletteMounted, setPaletteMounted] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [lastRefresh, setLastRefresh] = useState<Date>(new Date());
  const [isRefreshing, setIsRefreshing] = useState(false);
  const sessionNow = useNow(30_000);
  const idleReady = useAfterLoadIdle();
  // Personalise › Toolbar: which widgets the user wants in the bar.
  const toolbarPrefs = usePreferences().toolbar;
  const showStatusButton = toolbarPrefs.marketStatus || toolbarPrefs.sourcePill;
  const showStatusGroup = showStatusButton || toolbarPrefs.clock;

  // Live data hooks
  const { data: indicesResult } = useLiveIndices();
  const feedStatus = useFeedStatus();
  const { data: marketResult } = useMarketStatus();
  const { data: allIndicesData } = useAllIndices();

  const indices: IndexData[] = indicesResult?.data || [];
  const isLiveData = indicesResult?.isLive || false;
  const giftNifty = marketResult?.giftNifty || null;
  const liveVix = allIndicesData?.vix;

  const session = getMarketSession(sessionNow);
  const sessionMeta = SESSION_META[session];
  const nextChange = nextSessionChange(sessionNow);

  // Check broker config
  const activeBroker = getActiveBroker();
  const hasDhanKeys = Boolean(
    activeBroker?.brokerId === "dhan" && activeBroker.values.clientId && activeBroker.values.accessToken,
  );

  const openSearch = useCallback(() => {
    setPaletteMounted(true);
    setSearchOpen(true);
  }, []);

  useKeyboardShortcuts({
    onToggleSearch: openSearch,
    onToggleAlerts: () => setAlertsOpen(true),
    onShowShortcuts: () => setShortcutsOpen(true),
  });

  // Proxy reachability: probe once on mount (the banner resolves even before any query runs), and
  // open the live WebSocket feed only once the gate says the proxy is up.
  const proxy = useProxyStatus();
  const proxyOnline = proxy.status === "online";
  useEffect(() => {
    void probeProxy();
  }, []);
  useEffect(() => {
    if (proxyOnline) startMarketWS();
  }, [proxyOnline]);

  // Quick refresh: invalidate live-market queries only. Slow-moving data
  // (instrument master, multi-year histories, IV backfills) is left alone.
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (refreshTimerRef.current !== null) clearTimeout(refreshTimerRef.current);
    },
    [],
  );
  const handleQuickRefresh = useCallback(async () => {
    setIsRefreshing(true);
    await queryClient.invalidateQueries({
      predicate: (q) => typeof q.queryKey[0] === "string" && LIVE_QUERY_KEYS.has(q.queryKey[0]),
    });
    setLastRefresh(new Date());
    if (refreshTimerRef.current !== null) clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = setTimeout(() => {
      refreshTimerRef.current = null;
      setIsRefreshing(false);
    }, 800);
  }, [queryClient]);

  // Personalise › Refresh rate: a fixed cadence for live-market queries while the market is in
  // session and the tab is visible. 0 ("Automatic") leaves it to each query's own data policy.
  const refreshSec = usePreferences().defaults.refreshSec;
  const inSession = session === "open" || session === "pre-open" || session === "closing";
  useEffect(() => {
    if (!refreshSec || !inSession) return;
    const id = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void queryClient.invalidateQueries({
        predicate: (q) => typeof q.queryKey[0] === "string" && LIVE_QUERY_KEYS.has(q.queryKey[0]),
      });
    }, refreshSec * 1000);
    return () => window.clearInterval(id);
  }, [refreshSec, inSession, queryClient]);

  // Keyboard shortcut: R for refresh. Pages with their own R handler (Option
  // Chain, OI Analysis) call preventDefault; those listeners may be registered
  // after this one, so check defaultPrevented once dispatch has finished.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.key === "r" || e.key === "R") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.defaultPrevented) return;
        const target = e.target as HTMLElement;
        if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable) return;
        setTimeout(() => {
          if (!e.defaultPrevented) void handleQuickRefresh();
        }, 0);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [handleQuickRefresh]);

  const showTicker = indices.length > 0 || Boolean(liveVix);
  const mainRef = useRef<HTMLElement>(null);
  const columnRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const headerHidden = usePageHeaderHidden(mainRef, barRef, location.pathname);
  // Web only: the desktop and iOS apps embed the proxy, which answers the first probe at once.
  const reserveBanner = proxy.status === "unknown" && !proxy.sampleMode && platformOS === null;
  useShellMetrics(columnRef, headerRef, mainRef, barRef, reserveBanner);
  // <main> is the scroll container, so the browser never resets it on navigation. Start each
  // new page at the top, unless the URL targets an anchor (the page scrolls to it itself).
  useEffect(() => {
    if (location.hash) return;
    const main = mainRef.current;
    if (main) main.scrollTop = 0;
  }, [location.pathname, location.hash]);
  const route = findRoute(location.pathname);
  const pageTitle = route?.title ?? "";
  const pageGroup = route?.group ?? "";
  // Data-feed pill: "Live" when index prices are live; "Connected" when the broker feed is up but
  // quiet (market closed); "Delayed" when the proxy answers without a live feed; "Offline" only when
  // the proxy itself is unreachable. Before, a blocked NSE feed showed "Offline" with Dhan connected.
  const feedConnected = feedStatus.dhanConnected || feedStatus.zerodhaConnected;
  const feedState: "live" | "connected" | "delayed" | "sample" | "offline" = isLiveData
    ? "live"
    : feedConnected
      ? "connected"
      : proxy.sampleMode
        ? "sample"
        : proxyOnline
          ? "delayed"
          : "offline";
  const feedLabel = { live: "Live", connected: "Connected", delayed: "Delayed", sample: "Sample", offline: "Offline" }[feedState];
  const feedDot = { live: "bg-bullish", connected: "bg-bullish/60", delayed: "bg-warning", sample: "bg-warning", offline: "bg-bearish" }[feedState];
  const searchHint = modKeyLabel("K");

  return (
    <SidebarProvider>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <div className="shell-canvas relative flex h-svh w-full overflow-hidden">
        <AppSidebar />
        {/* Content column: the page scrolls under the floating toolbar. */}
        <div ref={columnRef} className="shell-column relative z-10 flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* Floating toolbar (+ docked data-provenance strip). The header itself is click-through;
              only the glass card takes pointer events. */}
          <header ref={headerRef} className="shell-header pointer-events-none absolute inset-x-0 top-0 z-30">
            <div
              ref={barRef}
              data-tauri-drag-region
              className="shell-toolbar shell-glass pointer-events-auto overflow-hidden rounded-[18px]"
            >
              <div
                data-tauri-drag-region
                className="shell-toolbar-row flex h-12 items-center gap-1.5 px-1.5 sm:px-2 lg:h-[52px] lg:gap-2 [@media(pointer:coarse)]:h-14"
              >
                {/* Phones use the tab bar's "More" for the full navigation, which frees the room
                    a 320px-wide toolbar needs for its controls. */}
                <SidebarTrigger className={cn(ROUND_ICON, "max-md:hidden")} aria-label="Toggle sidebar" />
                {/* Phones: the sidebar (and its logo) is a drawer, so show the mark in the toolbar. */}
                <Link
                  to="/"
                  aria-label={`${BRAND.productFull}: dashboard`}
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-pill text-foreground focus-visible:shadow-focus focus-visible:outline-none max-[359px]:hidden md:hidden [@media(pointer:coarse)]:w-11",
                    COARSE_44,
                    // Once the page title moves into the bar, it gets the mark's room (Home is a tab).
                    headerHidden && "max-sm:hidden",
                  )}
                >
                  <MrChartistMark size={22} decorative />
                </Link>

                {/* Title area. Phones and tablets: the page title fades in once the page header has
                    scrolled under the bar. Desktop: a "Group › Page" breadcrumb whose page segment
                    appears on scroll, followed by the market ticker. Never shows the title twice. */}
                <div className="relative flex min-w-0 flex-1 items-center gap-5 pl-1">
                  <div
                    aria-hidden="true"
                    className={cn(
                      "min-w-0 truncate text-[15px] font-medium text-foreground transition-opacity duration-base ease-out lg:hidden",
                      headerHidden ? "opacity-100" : "pointer-events-none opacity-0",
                    )}
                  >
                    {pageTitle}
                  </div>
                  {pageGroup && (
                    <div aria-hidden="true" className="hidden min-w-0 shrink items-center gap-1.5 text-[13px] lg:flex">
                      <span className="shrink-0 font-medium text-muted-foreground">{pageGroup}</span>
                      <span
                        className={cn(
                          "flex min-w-0 items-center gap-1.5 transition-[opacity,transform] duration-base ease-out motion-reduce:transform-none",
                          headerHidden ? "translate-x-0 opacity-100" : "-translate-x-1 opacity-0",
                        )}
                      >
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <span className="truncate font-medium text-foreground">{pageTitle}</span>
                      </span>
                    </div>
                  )}

                  {/* Ticker: plain-text index pairs, no track behind them */}
                  {showTicker && (
                    <div
                      className={cn(
                        "hidden min-w-0 items-center gap-6 overflow-hidden transition-opacity duration-base lg:flex",
                        headerHidden && "lg:hidden xl:flex",
                      )}
                      aria-label="Market ticker"
                      role="group"
                    >
                      {indices.slice(0, 3).map((idx, i) => (
                        <TickerItem
                          key={idx.symbol}
                          label={idx.symbol}
                          value={idx.ltp.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          changePct={idx.changePercent}
                          className={i === 0 ? undefined : i === 1 ? "hidden xl:flex" : "hidden 2xl:flex"}
                        />
                      ))}
                      <TickerItem
                        label="VIX"
                        value={liveVix ? liveVix.value.toFixed(2) : "—"}
                        changePct={liveVix?.changePercent}
                        invert
                      />
                      {giftNifty && giftNifty.lastPrice > 0 && (
                        <div className="hidden shrink-0 items-baseline gap-1.5 min-[1680px]:flex">
                          <Plane className="h-3 w-3 self-center text-muted-foreground" aria-hidden="true" />
                          <span className="text-[12px] font-medium text-muted-foreground">GIFT</span>
                          <span className="font-num text-[13px] font-medium tabular-nums text-foreground">
                            {giftNifty.lastPrice.toLocaleString("en-IN")}
                          </span>
                          <span
                            className={cn(
                              "font-num text-[12px] font-[500] tabular-nums",
                              giftNifty.change > 0 ? "text-bullish" : giftNifty.change < 0 ? "text-bearish" : "text-muted-foreground",
                            )}
                          >
                            {giftNifty.change > 0 ? "+" : giftNifty.change < 0 ? "\u2212" : ""}
                            {Math.abs(giftNifty.change).toFixed(0)}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Controls */}
                <div className="ml-auto flex shrink-0 items-center gap-1.5 lg:gap-2">
                  {/* Search: a filled capsule (macOS search field) on wide screens, a round tile on phones. */}
                  <button
                    type="button"
                    onClick={openSearch}
                    onPointerEnter={() => void loadCommandPalette()}
                    onFocus={() => void loadCommandPalette()}
                    aria-keyshortcuts="Control+K Meta+K /"
                    className={cn(
                      "shell-tile relative flex h-9 shrink-0 items-center gap-2 rounded-pill text-[14px] text-muted-foreground hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none max-md:w-9 max-md:justify-center md:w-44 md:pl-3 md:pr-1.5 lg:w-52 xl:w-60 2xl:w-72 max-md:[@media(pointer:coarse)]:w-11",
                      COARSE_44,
                    )}
                  >
                    <Search className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    {/* Accessible name "Search pages and symbols" starts with the visible word (WCAG 2.5.3). */}
                    <span className="flex-1 truncate text-left max-md:sr-only">Search</span>
                    <span className="sr-only"> pages and symbols</span>
                    <kbd
                      className="hidden h-6 items-center rounded-pill bg-background/80 px-2 font-sans text-[11px] text-muted-foreground shadow-control md:inline-flex [@media(pointer:coarse)]:!hidden"
                      aria-hidden="true"
                    >
                      {searchHint}
                    </kbd>
                  </button>

                  {/* Control Center: grouped status widgets on one softly tinted track */}
                  {showStatusGroup && (
                  <div role="group" aria-label="Market status" className="shell-tile flex shrink-0 items-center gap-0.5 rounded-pill p-0.5">
                    {showStatusButton && (
                    <Popover>
                      <PopoverTrigger asChild>
                        <button
                          type="button"
                          className={cn(
                            WIDGET,
                            "gap-2 bg-background/0 hover:bg-background/70 focus-visible:shadow-focus focus-visible:outline-none data-[state=open]:bg-background/80 dark:hover:bg-[hsl(var(--tile-hover))] dark:data-[state=open]:bg-[hsl(var(--tile-hover))]",
                          )}
                        >
                          {toolbarPrefs.marketStatus && (
                            <>
                              <span className="relative flex h-2 w-2" aria-hidden="true">
                                {sessionMeta.tone === "open" && (
                                  <span className="absolute inset-0 animate-ping rounded-full bg-bullish opacity-40 motion-reduce:hidden" />
                                )}
                                <span className={cn("relative h-2 w-2 rounded-full", TONE_DOT[sessionMeta.tone])} />
                              </span>
                              <span data-toolbar-widget="market-status" className="text-foreground">{sessionMeta.short}</span>
                            </>
                          )}
                          {toolbarPrefs.marketStatus && toolbarPrefs.sourcePill && (
                            <span className="hidden h-3.5 w-px bg-border sm:block" aria-hidden="true" />
                          )}
                          {toolbarPrefs.sourcePill && (
                            <span data-toolbar-widget="source-pill" className="flex items-center gap-1.5 font-regular text-muted-foreground">
                              <span
                                className={cn(
                                  "h-1.5 w-1.5 rounded-full",
                                  feedDot,
                                )}
                                aria-hidden="true"
                              />
                              {/* With the market status hidden, the source label is the button's only text. */}
                              <span className={toolbarPrefs.marketStatus ? "sr-only sm:not-sr-only" : undefined}>{feedLabel}</span>
                            </span>
                          )}
                          {/* Accessible name = visible text plus this, so it always contains what is shown. */}
                          <span className="sr-only">{`: ${sessionMeta.label}, data feed ${feedLabel.toLowerCase()}. Open status details`}</span>
                        </button>
                      </PopoverTrigger>
                      <PopoverContent className="w-72 p-3.5" align="end">
                      <div className="space-y-3">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className={cn("h-2.5 w-2.5 rounded-full", TONE_DOT[sessionMeta.tone])} aria-hidden="true" />
                            <p className="text-headline">{sessionMeta.label}</p>
                          </div>
                          <p className="pl-[18px] text-body-sm text-muted-foreground">
                            NSE · {nextChange.label} · {formatTimeIST(sessionNow)}
                          </p>
                        </div>

                        <div className="hairline-t space-y-1.5 pt-3 text-body-sm">
                          <div className="flex items-center justify-between">
                            <span className="text-muted-foreground">Proxy</span>
                            <Badge variant={proxyOnline ? "bullish" : proxy.status === "unknown" ? "warning" : "bearish"}>
                              {proxyOnline ? "Reachable" : proxy.status === "unknown" ? "Checking" : proxy.sampleMode ? "Sample mode" : "Offline"}
                            </Badge>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-muted-foreground">Data feed</span>
                            <Badge variant={feedState === "live" || feedState === "connected" ? "bullish" : feedState === "offline" ? "bearish" : "warning"}>{feedLabel}</Badge>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-muted-foreground">Dhan API keys</span>
                            <Badge variant={hasDhanKeys ? "bullish" : "warning"}>{hasDhanKeys ? "Configured" : "Not set"}</Badge>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-muted-foreground">Source</span>
                            <span className="font-medium">{isLiveData ? (indicesResult?.source === "dhan" ? "Dhan" : indicesResult?.source === "nse" ? "NSE" : "Dhan / NSE") : feedConnected ? "Dhan feed" : "None"}</span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-muted-foreground">Last refresh</span>
                            <span className="font-num tabular-nums">{formatTimeIST(lastRefresh, { seconds: true })}</span>
                          </div>
                        </div>

                        {!hasDhanKeys && (
                          <Button
                            variant="secondary"
                            className="w-full"
                            onClick={() => navigate("/broker-settings")}
                          >
                            <Settings aria-hidden="true" />
                            Configure broker keys
                            <ExternalLink className="ml-auto !size-3" aria-hidden="true" />
                          </Button>
                        )}

                        {!isLiveData && (
                          <p className="text-body-sm leading-relaxed text-muted-foreground">
                            {PROXY_OFFLINE_HINT} Or add Dhan API keys for live data.
                          </p>
                        )}
                      </div>
                      </PopoverContent>
                    </Popover>
                    )}

                    {toolbarPrefs.clock && <ExpiryCountdown />}
                    {toolbarPrefs.clock && <ISTClock />}
                  </div>
                  )}

                  {/* Refresh */}
                  {toolbarPrefs.refresh && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button variant="ghost" size="icon" className={ROUND_ICON} onClick={handleQuickRefresh} aria-label="Refresh all data">
                        <RefreshCw className={cn(isRefreshing && "animate-spin")} strokeWidth={1.75} aria-hidden="true" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">
                      Refresh <kbd className="ml-1 font-sans text-muted-foreground">R</kbd>
                    </TooltipContent>
                  </Tooltip>
                  )}

                  {/* Alerts */}
                  {toolbarPrefs.alerts && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button variant="ghost" size="icon" className={ROUND_ICON} onClick={() => setAlertsOpen(true)} aria-label="Open alerts">
                        <Bell strokeWidth={1.75} aria-hidden="true" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">Alerts</TooltipContent>
                  </Tooltip>
                  )}

                  {/* Personalise: always shown on tablets and up; phones reach it from More and ⌘K. */}
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Link
                        to="/personalise"
                        aria-label="Personalise the terminal"
                        aria-current={location.pathname === "/personalise" ? "page" : undefined}
                        className={cn(
                          ROUND_ICON,
                          "inline-flex items-center justify-center focus-visible:shadow-focus focus-visible:outline-none max-sm:hidden",
                        )}
                      >
                        <Settings strokeWidth={1.75} aria-hidden="true" />
                      </Link>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">Personalise</TooltipContent>
                  </Tooltip>
                </div>
              </div>

              {/* Data provenance, docked to the toolbar so it is visible on every page and scroll position. */}
              <SampleBanner />
            </div>
          </header>

          <main id="main" ref={mainRef} tabIndex={-1} className="shell-main flex-1 overflow-auto focus:outline-none focus-visible:shadow-none">
            <div
              className={cn("page-transition mx-auto w-full", isReadingPage(location.pathname) ? "max-w-[1280px]" : "max-w-[1760px]")}
              key={location.pathname}
            >
              <Outlet />
            </div>
          </main>

          <div className="shell-footer shrink-0">
            <MobileTabBar />
            <StatusFooter />
          </div>
        </div>
      </div>

      {paletteMounted && (
        <Suspense fallback={null}>
          <CommandPalette open={searchOpen} onOpenChange={setSearchOpen} onShowShortcuts={() => setShortcutsOpen(true)} />
        </Suspense>
      )}
      {proxyOnline && (
        <Suspense fallback={null}>
          <SnapshotRecorderHost />
        </Suspense>
      )}
      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
      {(idleReady || alertsOpen) && (
        <Suspense fallback={null}>
          <AlertSystem open={alertsOpen} onOpenChange={setAlertsOpen} />
        </Suspense>
      )}
    </SidebarProvider>
  );
}
