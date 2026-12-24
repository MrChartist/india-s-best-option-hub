import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Flame, Loader2, RefreshCw, SearchX, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { BuildupBadge } from "@/components/ui/buildup-badge";
import { buildSampleChainData, useLiveOptionChain } from "@/hooks/useMarketData";
import { useChainTicks } from "@/hooks/useChainTicks";
import { isTickFresh, useWebSocketTick } from "@/hooks/useWebSocket";
import { mergeTicksIntoChain } from "@/lib/ticks/chainTicks";
import { chainPollInterval } from "@/lib/ticks/policy";
import { chainRefetchInterval } from "@/lib/marketData/policy";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { cn } from "@/lib/utils";
import { lazyWithRetry } from "@/lib/lazyWithRetry";
import { SEQUENCE_TIMEOUT_MS } from "@/hooks/useKeyboardShortcuts";
import { routeForShortcut } from "@/lib/routes";
import { fetchLiveOptionChain } from "@/lib/marketApi";
import type { OptionData } from "@/lib/mockData";
import {
  LOT_SIZE_HISTORY,
  dteLabel,
  findATMStrike,
  formatCompactIN,
  formatDateIST,
  formatStrike,
  getContractSpec,
  getLotSize,
  normalizeExpiry,
  type OptionType,
  type Side,
} from "@/lib/options";
import { ChainToolbar, type ChainViewMode } from "@/components/option-chain/ChainToolbar";
import { ChainSummaryBar, ChainSummarySkeleton } from "@/components/option-chain/ChainSummaryBar";
import { ChainTable } from "@/components/option-chain/ChainTable";
import { BasketDrawer } from "@/components/option-chain/BasketDrawer";
import { StrikeAlertDialog } from "@/components/option-chain/StrikeAlertDialog";
import { StrikeInspector } from "@/components/option-chain/StrikeInspector";
import { visibleColumns } from "@/components/option-chain/columns";
import {
  buildChainModel,
  buildupCounts,
  chainToCSV,
  deltaTargets,
  oneSigmaPoints,
  sliceAroundATM,
  type RowView,
  type StrikeRange,
} from "@/components/option-chain/chainModel";
import {
  addLegs,
  buildIronFly,
  buildStraddle,
  buildStrangle,
  legFromRow,
  readBasketSent,
  recordBasketSent,
  removeLegs,
  sendUrl,
  type BasketLeg,
  type BasketSent,
  type SendTarget,
} from "@/components/option-chain/basket";
import { gammaBadgeMap, safeGammaLevels, type GammaLevels } from "@/components/option-chain/gammaLevels";
import { StrikeDock } from "@/components/option-chain/StrikeDock";
import { sampleIndices } from "@/components/dashboard/sampleMarket";
import { chainKeyLevels, dayChange, useIndexSessionQuote } from "@/components/option-chain/keyLevelsData";
import { useLatestCallback, useStableBadgeMap, useStableRows } from "@/components/option-chain/stableRows";
import { useBasket, useStrikeAlerts } from "@/components/option-chain/hooks";
import {
  DELTA_VIEW_KEY,
  INSPECTOR_KEY,
  readDensity,
  writeDensity,
  type ChainDensity,
  MOBILE_BREAKPOINT,
  MOBILE_COLUMNS_KEY,
  MOBILE_DEFAULT_PRESET,
  readBool,
  readColumnPrefs,
  readRange,
  readViewMode,
  writeBool,
  writeColumnPrefs,
  writeRange,
  writeViewMode,
  type ColumnPrefs,
} from "@/components/option-chain/preferences";
import { usePreferences } from "@/lib/preferences";
import { recordSymbol } from "@/lib/navPrefs/recent";
import { downloadText as saveText } from "@/lib/download";
import { ALL_SYMBOLS, canonicalSymbol, defaultChainSymbol, isKnownFnoSymbol } from "@/components/option-chain/symbols";

/** Flat card: one hairline edge, no shadow. */
const GROUP_BOX = "rounded-tile border border-border bg-card";
const EMPTY_STATE = "flex flex-col items-center justify-center gap-2 px-4 py-14 text-center";

const SKELETON_ROWS = Array.from({ length: 12 }, (_, n) => `skeleton-row-${n + 1}`);
const SKELETON_SPIKES = Array.from({ length: 6 }, (_, n) => `skeleton-spike-${n + 1}`);

// The price chart pulls in lightweight-charts: load it only when the chart is opened.
const StockChart = lazy(() => import("@/components/StockChart").then((m) => ({ default: m.StockChart })));
// The by-strike view pulls in recharts (~110 KB gzip): load it only when that view is chosen.
const ByStrikeView = lazyWithRetry(() => import("@/components/option-chain/ByStrikeView").then((m) => ({ default: m.ByStrikeView })));

/** Card-shaped stand-in for the by-strike view while its chunk loads: strike strip, badges, table. */
function ByStrikeSkeleton() {
  return (
    <div className="space-y-3" role="status" aria-label="Loading by-strike view">
      <div className={cn(GROUP_BOX, "flex items-center gap-1 p-1")}>
        <Skeleton className="h-9 w-9 shrink-0 rounded-pill" />
        <Skeleton className="h-7 flex-1 rounded-pill" />
        <Skeleton className="h-9 w-9 shrink-0 rounded-pill" />
      </div>
      <div className="flex items-center gap-2">
        <Skeleton className="h-5 w-[92px] rounded-chip" />
        <Skeleton className="h-3.5 w-48 rounded-pill" />
      </div>
      <div className={cn(GROUP_BOX, "space-y-1.5 p-3")}>
        {SKELETON_ROWS.slice(0, 6).map((id) => (
          <Skeleton key={id} className="h-6 w-full" />
        ))}
      </div>
      <Skeleton className="h-[300px] w-full rounded-tile" />
    </div>
  );
}

function downloadText(filename: string, text: string, type = "text/csv") {
  if (!saveText(filename, text, type)) toast.error("Could not start the download in this browser");
}

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

/** Up to five catalogue symbols closest to a mistyped one (prefix matches first, then edit distance). */
function nearestSymbols(input: string, n = 5): string[] {
  const q = input.toUpperCase();
  return ALL_SYMBOLS.map((s) => s.value)
    .map((v) => ({ v, d: v.startsWith(q) || q.startsWith(v) ? 0 : v.includes(q) ? 1 : editDistance(q, v) + 1 }))
    .sort((a, b) => a.d - b.d || a.v.localeCompare(b.v))
    .slice(0, n)
    .map((x) => x.v);
}

/** First expiry (ISO) on which the current lot size applies. */
function lotEffectiveFrom(symbol: string, expiry: string): string | undefined {
  const hist = LOT_SIZE_HISTORY[symbol];
  if (hist && hist.length > 0) {
    const applicable = hist.filter((h) => !expiry || h.from <= expiry);
    if (applicable.length > 0) return applicable[applicable.length - 1].from;
  }
  return getContractSpec(symbol)?.effectiveFrom;
}

/** window.innerWidth, updated on resize (0 when there is no window). */
function useViewportWidth(): number {
  const [w, setW] = useState(() => (typeof window === "undefined" ? 0 : window.innerWidth));
  useEffect(() => {
    if (typeof window === "undefined") return;
    const on = () => setW(window.innerWidth);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return w;
}

/** True while the element has more content to the right than it shows (horizontal scroll cue). */
function useCanScrollRight(ref: RefObject<HTMLElement>, deps: unknown[]): boolean {
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) {
      setMore(false);
      return;
    }
    const update = () => setMore(el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
    update();
    el.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      ro?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return more;
}

function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  const el = t;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable || !!el.closest("[role=dialog],[role=menu],[role=listbox]");
}

export default function OptionChain() {
  useDocumentTitle("Option chain");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  // ── URL is the source of truth for symbol and expiry; without ?symbol= the user's default opens ──
  const { defaults } = usePreferences();
  const symbol = canonicalSymbol(searchParams.get("symbol") || defaultChainSymbol(defaults.symbol));
  // A typo in a deep link must not turn into a convincing fake chain.
  const unknownSymbol = !isKnownFnoSymbol(symbol);
  const urlExpiryRaw = searchParams.get("expiry");
  const urlExpiry = urlExpiryRaw ? normalizeExpiry(urlExpiryRaw) || undefined : undefined;

  const setSymbol = useCallback(
    (s: string) => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set("symbol", s);
        next.delete("expiry");
        return next;
      }, { replace: true });
    },
    [setSearchParams],
  );
  const setExpiry = useCallback(
    (e: string) => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set("symbol", symbol);
        next.set("expiry", e);
        return next;
      }, { replace: true });
    },
    [setSearchParams, symbol],
  );

  // Canonicalise ?symbol= (e.g. ZOMATO → ETERNAL) without adding a history entry.
  useEffect(() => {
    const raw = searchParams.get("symbol");
    if (raw && raw !== symbol) {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set("symbol", symbol);
        return next;
      }, { replace: true });
    }
  }, [searchParams, symbol, setSearchParams]);

  // Feeds the command palette's "Recent" group.
  useEffect(() => {
    if (!unknownSymbol) recordSymbol(symbol);
  }, [symbol, unknownSymbol]);

  // ── Preferences ──
  const [viewMode, setViewModeState] = useState<ChainViewMode>(() => readViewMode());
  const setViewMode = useCallback((v: ChainViewMode) => { setViewModeState(v); writeViewMode(v); }, []);
  const [desktopPrefs, setDesktopPrefs] = useState<ColumnPrefs>(() => readColumnPrefs());
  const [mobilePrefs, setMobilePrefs] = useState<ColumnPrefs>(() => readColumnPrefs(MOBILE_COLUMNS_KEY, MOBILE_DEFAULT_PRESET));
  const [range, setRangeState] = useState<StrikeRange>(() => readRange());
  const [deltaView, setDeltaViewState] = useState<boolean>(() => readBool(DELTA_VIEW_KEY));
  const [showChart, setShowChart] = useState(false);
  const [showInspector, setShowInspectorState] = useState<boolean>(() => readBool(INSPECTOR_KEY));
  const setShowInspector = useCallback((v: boolean) => { setShowInspectorState(v); writeBool(INSPECTOR_KEY, v); }, []);
  const setRange = useCallback((r: StrikeRange) => { setRangeState(r); writeRange(r); }, []);
  const setDeltaView = useCallback((v: boolean) => { setDeltaViewState(v); writeBool(DELTA_VIEW_KEY, v); }, []);
  const [density, setDensityState] = useState<ChainDensity>(() => readDensity());
  const setDensity = useCallback((d: ChainDensity) => { setDensityState(d); writeDensity(d); }, []);

  // ── Data ──
  // While live ticks keep the visible strikes current, the REST chain is only a 15 s backstop.
  const [ticksLive, setTicksLive] = useState(false);
  const pollInterval = useCallback((base: number) => chainPollInterval(base, ticksLive), [ticksLive]);
  const { data, isLoading, isError, error, refetch, isFetching, dataUpdatedAt } = useLiveOptionChain(symbol, urlExpiry, { pollInterval });
  const expiries = useMemo(() => (unknownSymbol ? [] : data?.expiries ?? []), [data, unknownSymbol]);
  const expiry = data?.expiry || urlExpiry || expiries[0]?.value || "";
  const lotSize = data?.lotSize ?? getLotSize(symbol, expiry) ?? 0;
  const isSample = data?.source === "sample";

  const viewportW = useViewportWidth();
  const isMobile = viewportW > 0 && viewportW < MOBILE_BREAKPOINT;

  // ── Live ticks: the strikes around ATM of this expiry (Dhan chains only; never sample data) ──
  const restChain = useMemo(() => (unknownSymbol ? [] : data?.chain ?? []), [data, unknownSymbol]);
  const tickable = !unknownSymbol && data?.source === "dhan" && !data.stale;
  const restAtm = useMemo(() => (restChain.length > 0 && (data?.spotPrice ?? 0) > 0 ? findATMStrike(restChain, data?.spotPrice ?? 0) : NaN), [restChain, data?.spotPrice]);
  const ticks = useChainTicks(restChain, {
    symbol,
    atmStrike: restAtm,
    // At least ATM ±15, more when a wider range is on screen (the cap of 200 instruments still holds).
    window: range === "all" ? Infinity : Math.max(15, range),
    enabled: tickable,
    // Every animation frame on desktop; phones commit at most 4 times a second to keep scrolling smooth.
    minFlushMs: isMobile ? 250 : 0,
  });
  useEffect(() => setTicksLive(ticks.ticksLive), [ticks.ticksLive]);
  // Index chains: while ticks flow, the spot comes from the index tick too (the proxy always streams
  // the indices), so the spot line, ITM shading and summary move with the strikes.
  const indexTick = useWebSocketTick(symbol);
  const tickSpot = ticks.ticksLive && indexTick?.ltp && indexTick.ltp > 0 && isTickFresh(indexTick, true) ? indexTick.ltp : null;
  const spot = tickSpot ?? data?.spotPrice ?? 0;
  const liveChain = useMemo(
    () => mergeTicksIntoChain(restChain, ticks.patches, { symbol, spot, expiry, lotSize, asOf: data?.asOf }).chain,
    [restChain, ticks.patches, symbol, spot, data?.asOf, expiry, lotSize],
  );

  const model = useMemo(
    () => buildChainModel(liveChain, { spot, expiry, lotSize, symbol, maxPain: data?.maxPain }),
    [liveChain, spot, data?.maxPain, expiry, lotSize, symbol],
  );
  const hasData = model.rows.length > 0;
  // Stable identities: only rows whose quotes changed re-render on each poll.
  const rows = useStableRows(useMemo(() => sliceAroundATM(model.rows, model.atmStrike, range), [model, range]));
  // Phones (below 640px) keep their own column set, compact by default (LTP and OI only).
  const columnPrefs = isMobile ? mobilePrefs : desktopPrefs;
  const setColumnPrefs = useCallback(
    (p: ColumnPrefs) => {
      if (isMobile) {
        setMobilePrefs(p);
        writeColumnPrefs(p, MOBILE_COLUMNS_KEY);
      } else {
        setDesktopPrefs(p);
        writeColumnPrefs(p);
      }
    },
    [isMobile],
  );
  // On narrow desktop viewports the two-sided table cannot fit every column: drop IV below md unless
  // that would leave too little to read. (The OI bar sits under the strike and costs no width.)
  const columns = useMemo(() => {
    let ids = columnPrefs.visible;
    if (isMobile) return visibleColumns(ids, columnPrefs.order);
    if (viewportW > 0 && viewportW < 768 && ids.length > 4 && ids.includes("iv")) ids = ids.filter((x) => x !== "iv");
    return visibleColumns(ids, columnPrefs.order);
  }, [columnPrefs.visible, columnPrefs.order, viewportW, isMobile]);
  const deltas = useMemo(() => deltaTargets(model.rows), [model]);
  const sigmaPoints = useMemo(() => oneSigmaPoints(model), [model]);
  // Gamma walls move slowly; the GEX profile behind them prices the whole chain over a spot grid,
  // about a tenth of each 3 s poll's script time with 200+ strikes. Recompute when the chain or
  // expiry changes, spot moves 0.25% or 30 s have passed, not on every poll.
  const gammaMemo = useRef<{ key: string; at: number; spot: number; value: GammaLevels | null } | null>(null);
  const gammaLevels = useMemo(() => {
    if (!data || data.chain.length === 0) return null;
    const key = `${symbol}|${expiry}|${lotSize}|${data.chain.length}`;
    const prev = gammaMemo.current;
    const now = Date.now();
    if (prev && prev.key === key && now - prev.at < 30_000 && data.spotPrice > 0 && Math.abs(data.spotPrice - prev.spot) / data.spotPrice < 0.0025) return prev.value;
    const value = safeGammaLevels(data.chain, data.spotPrice, expiry, lotSize);
    gammaMemo.current = { key, at: now, spot: data.spotPrice, value };
    return value;
  }, [data, expiry, lotSize, symbol]);
  const gammaMap = useStableBadgeMap(useMemo(() => gammaBadgeMap(gammaLevels, model.rows.map((r) => r.strike)), [gammaLevels, model]));
  const buildup = useMemo(() => buildupCounts(model.rows), [model]);

  // ── Basket ──
  const { legs, setLegs } = useBasket();
  const [basketOpen, setBasketOpen] = useState(false);
  const lotSizeFor = useCallback((s: string, e: string) => getLotSize(s, e) ?? (s === symbol ? lotSize : 0), [symbol, lotSize]);

  const addToBasket = useCallback(
    (newLegs: BasketLeg[], label: string) => {
      if (newLegs.length === 0) {
        toast.error("Could not build that position from this chain");
        return;
      }
      setLegs((prev) => addLegs(prev, newLegs));
      toast.success(`${label} added to basket`, {
        description: isSample ? "Priced from sample data" : `${newLegs.length} ${newLegs.length === 1 ? "leg" : "legs"} at mid / LTP`,
        action: { label: "View", onClick: () => setBasketOpen(true) },
      });
    },
    [setLegs, isSample],
  );

  const rowByStrike = useCallback((k: number): RowView | undefined => model.rows.find((r) => r.strike === k), [model]);
  const legCtx = useMemo(() => ({ symbol, expiry }), [symbol, expiry]);

  // Stable identity (reads the latest model) so memoised rows do not re-render on every poll.
  const onTrade = useLatestCallback((strike: number, type: OptionType, side: Side) => {
    const row = rowByStrike(strike);
    if (!row) return;
    addToBasket([legFromRow(row, type, side, legCtx)], `${side === "BUY" ? "Buy" : "Sell"} ${formatStrike(strike)} ${type}`);
  });
  const onStraddle = useCallback(
    (strike: number, side: Side) => addToBasket(buildStraddle(model.rows, strike, side, legCtx), `${side === "BUY" ? "Long" : "Short"} ${formatStrike(strike)} straddle`),
    [model, addToBasket, legCtx],
  );
  const onStrangle = useCallback(
    (strike: number, side: Side) => addToBasket(buildStrangle(model.rows, strike, sigmaPoints, side, legCtx), `${side === "BUY" ? "Long" : "Short"} ±1σ strangle`),
    [model, sigmaPoints, addToBasket, legCtx],
  );
  const onIronFly = useCallback((strike: number) => addToBasket(buildIronFly(model.rows, strike, legCtx), `Short ${formatStrike(strike)} iron fly`), [model, addToBasket, legCtx]);
  const [lastSent, setLastSent] = useState<BasketSent | null>(() => readBasketSent());
  // Hand a group of legs to the builder or paper trading, then mark them sent and clear them.
  const sendLegs = useCallback(
    (target: SendTarget, group: BasketLeg[]) => {
      if (group.length === 0) return;
      setBasketOpen(false);
      setLastSent(recordBasketSent(target, group));
      setLegs((prev) => removeLegs(prev, group));
      navigate(sendUrl(target, group));
    },
    [navigate, setLegs],
  );

  // ── Alerts ──
  // Alerts re-check on every poll and, while ticks flow, on every tick commit.
  const { alerts, addAlert, deleteAlert } = useStrikeAlerts(symbol, expiry, model.rows, Math.max(dataUpdatedAt, ticks.lastTickAt ?? 0));
  const [alertState, setAlertState] = useState<{ open: boolean; strike: number | null; type: OptionType }>({ open: false, strike: null, type: "CE" });
  const onAlert = useCallback((strike: number, type: OptionType) => setAlertState({ open: true, strike, type }), []);
  const onOIAnalysis = useCallback(
    (strike: number) => navigate(`/oi-analysis?${new URLSearchParams({ symbol, expiry, strike: String(strike) })}`),
    [navigate, symbol, expiry],
  );
  const onOpenContract = useCallback(
    (strike: number, type: OptionType) => {
      if (!expiry) return;
      navigate(`/contract/${encodeURIComponent(symbol)}/${expiry}/${strike}/${type}`);
    },
    [navigate, symbol, expiry],
  );

  // ── Focus, keyboard and scrolling ──
  const tableRef = useRef<HTMLDivElement>(null);
  const tableScrollsRight = useCanScrollRight(tableRef, [hasData, viewMode, columns, rows.length]);
  const [focusedStrike, setFocusedStrike] = useState<number | null>(null);
  const [focusedSide, setFocusedSide] = useState<OptionType>("CE");
  const onFocusRow = useCallback((strike: number, side: OptionType) => {
    setFocusedStrike(strike);
    setFocusedSide(side);
  }, []);

  useEffect(() => {
    setFocusedStrike(null);
  }, [symbol, expiry]);

  const scrollToStrike = useCallback((strike: number, mode: "centre" | "nearest", smooth = false) => {
    const box = tableRef.current;
    const tr = box?.querySelector<HTMLTableRowElement>(`tr[data-strike="${strike}"]`);
    if (!box || !tr) return;
    const boxRect = box.getBoundingClientRect();
    const r = tr.getBoundingClientRect();
    const head = box.querySelector("thead")?.getBoundingClientRect().height ?? 0;
    const foot = box.querySelector("tfoot")?.getBoundingClientRect().height ?? 0;
    const top = r.top - boxRect.top + box.scrollTop;
    if (mode === "centre") {
      const target = Math.max(0, top - (box.clientHeight + head - foot) / 2 + r.height / 2);
      // Smooth only when asked (the pinned spot pill) and the user has not asked for reduced motion.
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      if (smooth && !reduce && typeof box.scrollTo === "function") box.scrollTo({ top: target, behavior: "smooth" });
      else box.scrollTop = target;
      return;
    }
    const visTop = box.scrollTop + head;
    const visBottom = box.scrollTop + box.clientHeight - foot;
    if (top < visTop) box.scrollTop = top - head - 4;
    else if (top + r.height > visBottom) box.scrollTop = top + r.height - box.clientHeight + foot + 4;
  }, []);

  // Centre ATM only on the first load per symbol + expiry.
  const centred = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (viewMode !== "expiration" || !hasData || !Number.isFinite(model.atmStrike)) return;
    const key = `${symbol}|${expiry}`;
    if (centred.current.has(key)) return;
    centred.current.add(key);
    const id = window.requestAnimationFrame(() => {
      scrollToStrike(model.atmStrike, "centre");
      // When the table is wider than the screen (phones), centre the strike column sideways too.
      const box = tableRef.current;
      const th = box?.querySelector<HTMLElement>(`tr[data-strike="${model.atmStrike}"] th`);
      if (box && th && box.scrollWidth > box.clientWidth) box.scrollLeft = Math.max(0, th.offsetLeft - (box.clientWidth - th.offsetWidth) / 2);
    });
    return () => window.cancelAnimationFrame(id);
  }, [viewMode, hasData, model.atmStrike, symbol, expiry, scrollToStrike]);

  useEffect(() => {
    if (focusedStrike !== null) scrollToStrike(focusedStrike, "nearest");
  }, [focusedStrike, scrollToStrike]);

  const centreATM = useCallback(() => {
    if (viewMode === "expiration" && Number.isFinite(model.atmStrike)) {
      setFocusedStrike(model.atmStrike);
      scrollToStrike(model.atmStrike, "centre");
    }
  }, [viewMode, model.atmStrike, scrollToStrike]);
  // The pinned spot pill: back to ATM with a smooth scroll (instant under reduced motion). Focus
  // stays where it was, so the "nearest" scroll for the focused row does not fight the glide.
  const jumpToATM = useCallback(() => {
    if (Number.isFinite(model.atmStrike)) scrollToStrike(model.atmStrike, "centre", true);
  }, [model.atmStrike, scrollToStrike]);

  const dialogsOpen = basketOpen || alertState.open;
  // Time of the last plain "g" press. The app-wide "g <key>" navigation chords
  // (useKeyboardShortcuts) must win over the chain's single-key actions, so the key right after a
  // "g" is left alone when it completes a route chord ("g s" navigates, it does not add a SELL).
  const lastG = useRef<number | null>(null);
  useEffect(() => {
    if (viewMode !== "expiration") return;
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented || dialogsOpen || e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return;
      const gAt = lastG.current;
      lastG.current = null;
      if (gAt !== null && Date.now() - gAt <= SEQUENCE_TIMEOUT_MS && !e.shiftKey && routeForShortcut(e.key)) return;
      const strikes = rows.map((r) => r.strike);
      const idx = focusedStrike !== null ? strikes.indexOf(focusedStrike) : -1;
      const move = (d: number) => {
        e.preventDefault();
        if (strikes.length === 0) return;
        const start = idx >= 0 ? idx : Math.max(0, strikes.indexOf(model.atmStrike));
        const nextIdx = idx >= 0 ? Math.min(strikes.length - 1, Math.max(0, start + d)) : start;
        setFocusedStrike(strikes[nextIdx]);
      };
      const focusedRow = focusedStrike !== null ? rowByStrike(focusedStrike) : undefined;
      switch (e.key) {
        case "r":
        case "R":
          e.preventDefault();
          void refetch();
          toast.message("Refreshing chain…", { duration: 1200 });
          return;
        case "j":
          move(1);
          return;
        case "k":
          move(-1);
          return;
        case "ArrowDown":
          if (idx >= 0) move(1);
          return;
        case "ArrowUp":
          if (idx >= 0) move(-1);
          return;
        case "ArrowLeft":
          if (idx >= 0) { e.preventDefault(); setFocusedSide("CE"); }
          return;
        case "ArrowRight":
          if (idx >= 0) { e.preventDefault(); setFocusedSide("PE"); }
          return;
        case "g":
          // No preventDefault: the global handler ignores defaultPrevented events and must still
          // see this "g" to start a navigation chord. Shift+G stays with the global Greeks toggle.
          if (e.shiftKey) return;
          lastG.current = Date.now();
          centreATM();
          return;
        case "Escape":
          if (idx >= 0) setFocusedStrike(null);
          return;
        case "a":
        case "A":
        case "b":
        case "B":
        case "s":
        case "S": {
          e.preventDefault();
          if (!focusedRow) {
            toast.message("Focus a strike first", { description: "Click a row or press J / K." });
            return;
          }
          const k = e.key.toLowerCase();
          if (k === "a") onTrade(focusedRow.strike, e.shiftKey ? "PE" : "CE", "BUY");
          else onTrade(focusedRow.strike, focusedSide, k === "b" ? "BUY" : "SELL");
          return;
        }
        default:
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [viewMode, dialogsOpen, rows, focusedStrike, focusedSide, model.atmStrike, rowByStrike, refetch, centreATM, onTrade]);

  // ── By-strike selection ──
  const [selectedStrike, setSelectedStrike] = useState<number | null>(null);
  useEffect(() => setSelectedStrike(null), [symbol]);

  // ── Downloads ──
  const downloadCSV = useCallback(() => {
    if (!hasData) {
      toast.error("No chain to export yet");
      return;
    }
    downloadText(`${symbol}_${expiry || "chain"}${isSample ? "_SAMPLE" : ""}_option_chain.csv`, chainToCSV(model.rows));
    toast.success(`Exported ${model.rows.length} strikes`);
  }, [hasData, symbol, expiry, isSample, model.rows]);

  const [snapshotBusy, setSnapshotBusy] = useState<string | null>(null);
  const downloadSnapshot = useCallback(
    async (exp: string) => {
      setSnapshotBusy(exp);
      try {
        let chain: OptionData[] = [];
        let spot = 0;
        let sample = false;
        try {
          const live = await queryClient.fetchQuery({ queryKey: ["chain-snapshot", symbol, exp], queryFn: () => fetchLiveOptionChain(symbol, exp), staleTime: 15000 });
          chain = live.chain;
          spot = live.spotPrice;
        } catch {
          const s = await buildSampleChainData(symbol, exp, "Snapshot fallback");
          chain = s.chain;
          spot = s.spotPrice;
          sample = true;
        }
        if (chain.length === 0) throw new Error("The feed returned an empty chain");
        const m = buildChainModel(chain, { spot, expiry: exp, lotSize: getLotSize(symbol, exp) ?? lotSize, symbol });
        downloadText(`${symbol}_${exp}${sample ? "_SAMPLE" : ""}_snapshot.csv`, chainToCSV(m.rows));
        if (sample) toast.warning("Live chain unavailable: downloaded a labelled sample snapshot");
        else toast.success(`Snapshot saved: ${m.rows.length} strikes`);
      } catch (err) {
        toast.error(`Snapshot failed: ${err instanceof Error ? err.message : "unknown error"}`);
      } finally {
        setSnapshotBusy(null);
      }
    },
    [queryClient, symbol, lotSize],
  );

  // ── Derived volume spikes (volume > 3× the side's average OI) ──
  const spikes = useMemo(() => {
    if (!hasData) return [] as Array<{ strike: number; ce: boolean; pe: boolean }>;
    const n = model.rows.length;
    const avgCe = model.totals.ceOi / n || 1;
    const avgPe = model.totals.peOi / n || 1;
    // Keep the 12 strongest spikes (largest volume relative to the side's average), shown in strike
    // order. Taking the first 12 by strike filled the strip with the lowest strikes instead.
    return model.rows
      .map((r) => ({
        strike: r.strike,
        ce: r.ce.leg.volume > avgCe * 3 && r.ce.leg.volume > 0,
        pe: r.pe.leg.volume > avgPe * 3 && r.pe.leg.volume > 0,
        strength: Math.max(r.ce.leg.volume / avgCe, r.pe.leg.volume / avgPe),
      }))
      .filter((x) => x.ce || x.pe)
      .sort((a, b) => b.strength - a.strength)
      .slice(0, 12)
      .sort((a, b) => a.strike - b.strike)
      .map(({ strike, ce, pe }) => ({ strike, ce, pe }));
  }, [hasData, model]);

  const dte = expiry ? dteLabel(expiry) : "—";

  // ── Price-chart overlays (derived from this chain) ──
  // Key levels: pivots (from the chart's candles, else the index quote after the close, else a
  // labelled sample session in sample mode), OI walls, max pain, gamma and the ±1σ move.
  const indexQuote = useIndexSessionQuote(symbol);
  // Sample chains take the sample index's change; a live chain only ever takes the live quote's.
  const sampleQuote = useMemo(() => (isSample ? sampleIndices().find((q) => q.symbol === symbol) ?? null : null), [isSample, symbol]);
  const spotChange = useMemo(() => dayChange(model.spot, isSample ? sampleQuote : indexQuote), [model.spot, isSample, sampleQuote, indexQuote]);
  const { ce: maxOiCe, pe: maxOiPe } = model.maxOiStrike;
  const keyLevels = useMemo(
    () =>
      chainKeyLevels({
        hasData,
        isSample,
        symbol,
        expiry,
        spot: model.spot,
        forward: model.forward,
        atmIvPct: model.atmIv,
        maxPain: model.maxPain,
        maxOiStrike: { ce: maxOiCe, pe: maxOiPe },
        gamma: gammaLevels,
        quote: indexQuote,
      }),
    [hasData, isSample, symbol, expiry, model.spot, model.forward, model.atmIv, model.maxPain, maxOiCe, maxOiPe, gammaLevels, indexQuote],
  );
  const chartCone = useMemo(() => {
    const anchor = Number.isFinite(model.forward) && model.forward > 0 ? model.forward : model.spot;
    if (!hasData || !expiry || !(model.atmIv > 0) || !(anchor > 0)) return undefined;
    return { expiry, anchor, iv: model.atmIv / 100 };
  }, [hasData, expiry, model.forward, model.spot, model.atmIv]);
  const spikeRef = useRef<HTMLDivElement>(null);
  // The inspector follows the focused strike and falls back to ATM.
  const inspectedRow = useMemo(
    () => (hasData ? rowByStrike(focusedStrike ?? model.atmStrike) : undefined),
    [hasData, rowByStrike, focusedStrike, model.atmStrike],
  );
  const spikesOverflow = useCanScrollRight(spikeRef, [spikes.length, viewMode]);

  const spikeStrip =
    viewMode === "expiration" && spikes.length > 0 ? (
      <div className={cn(GROUP_BOX, "flex items-center gap-2 py-1 pl-3 pr-1.5 text-body-sm")}>
        <Flame className="h-4 w-4 shrink-0 text-[hsl(var(--tone-orange-ink))]" aria-hidden="true" />
        <span className="shrink-0 font-semibold">Volume spikes</span>
        <Badge variant="neutral" className="shrink-0 max-sm:hidden" title="Volume above 3× the average OI on that side. Derived, not trade-level flow.">Derived</Badge>
        <div
          ref={spikeRef}
          role="group"
          aria-label="Strikes with volume spikes"
          className={cn(
            "flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
            spikesOverflow && "[mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)]",
          )}
        >
          {spikes.map((s) => (
            <button
              key={s.strike}
              type="button"
              onClick={() => {
                setFocusedStrike(s.strike);
                scrollToStrike(s.strike, "centre");
              }}
              className="h-6 shrink-0 rounded-pill px-2 tabular-nums text-foreground/90 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:px-3 transition-colors duration-fast hover:bg-control-track focus-visible:shadow-focus focus-visible:outline-none"
            >
              {formatStrike(s.strike)} {s.ce && <span className="text-bearish">CE</span>}
              {s.ce && s.pe && "+"}
              {s.pe && <span className="text-bullish">PE</span>}
            </button>
          ))}
        </div>
      </div>
    ) : null;

  return (
    <div className="space-y-3 pb-4">
      {/* The toolbar breadcrumb names the page; the visible header is dropped to give the chain the space. */}
      <h1 className="sr-only">Option chain</h1>

      <ChainToolbar
        symbol={symbol}
        onSymbol={setSymbol}
        viewMode={viewMode}
        onViewMode={setViewMode}
        expiries={expiries}
        expiriesLoading={isLoading && !data && !unknownSymbol}
        expiry={expiry}
        onExpiry={setExpiry}
        range={range}
        onRange={setRange}
        deltaView={deltaView}
        onDeltaView={setDeltaView}
        columnPrefs={columnPrefs}
        onColumnPrefs={setColumnPrefs}
        phone={isMobile}
        basketCount={legs.length}
        onOpenBasket={() => setBasketOpen(true)}
        onRefresh={() => void refetch()}
        isFetching={isFetching}
        onCentreATM={centreATM}
        showChart={showChart}
        onToggleChart={() => setShowChart((v) => !v)}
        onDownloadCSV={downloadCSV}
        onDownloadSnapshot={(e) => void downloadSnapshot(e)}
        snapshotBusy={snapshotBusy}
        showInspector={showInspector}
        onToggleInspector={() => setShowInspector(!showInspector)}
        density={density}
        onDensity={setDensity}
      />

      {showChart && !unknownSymbol && (
        <section aria-labelledby="oc-key-levels-title" className={cn(GROUP_BOX, "p-3")}>
          <div className="mb-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <h2 id="oc-key-levels-title" className="text-[15px] font-[550] leading-5">
              {symbol} key levels
            </h2>
            <span className="text-[12px] text-muted-foreground">Pivots and option levels on one chart</span>
            {isSample && (
              <span className="inline-flex h-5 items-center rounded-pill border border-border px-2 text-[10px] font-[550] uppercase tracking-[0.06em] text-muted-foreground">Sample</span>
            )}
          </div>
          <Suspense
            fallback={
              <div className="flex h-[360px] items-center justify-center gap-2 text-body text-muted-foreground" role="status">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading chart…
              </div>
            }
          >
            <StockChart
              symbol={symbol}
              inline
              // Taller than a plain chart: up to fifteen level capsules share the right edge.
              height={isMobile ? 320 : 360}
              defaultRange="1M"
              keyLevels={keyLevels}
              expectedMoveCone={chartCone}
              overlayNote={
                isSample
                  ? "Sample: option levels, pivots and the cone come from the sample chain, not market data."
                  : `Option levels and cone from the ${expiry ? formatDateIST(expiry) : ""} chain (walls = highest OI; γ levels from GEX).`
              }
            />
          </Suspense>
        </section>
      )}
      {!isSample && data?.afterHours && hasData && (
        <div role="status" className="flex items-start gap-2 rounded-tile bg-control-track px-3 py-2 text-muted-foreground">
          <WifiOff className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />
          <p className="text-body-sm">
            <span className="font-semibold text-foreground">Market closed.</span> Showing the last session's chain{data.cachedAt ? `, saved ${Math.max(1, Math.round((Date.now() - data.cachedAt) / 60000))} min ago` : ""}. OI, PCR and max pain reflect the closing picture.
          </p>
        </div>
      )}

      {unknownSymbol ? (
        <div role="alert" className={cn(GROUP_BOX, EMPTY_STATE)}>
          <SearchX className="h-9 w-9 text-muted-foreground opacity-50" aria-hidden="true" />
          <p className="text-headline">Unknown F&amp;O symbol &ldquo;{symbol}&rdquo;</p>
          <p className="max-w-sm text-body-sm text-muted-foreground">
            {symbol} is not in the NSE or BSE derivatives list, so there is no option chain to show. Check the spelling, or pick one of these:
          </p>
          <div className="mt-2 flex flex-wrap justify-center gap-1.5">
            {nearestSymbols(symbol).map((s) => (
              <Button key={s} variant="outline" onClick={() => setSymbol(s)}>
                {s}
              </Button>
            ))}
          </div>
        </div>
      ) : isError && !data ? (
        <div className={cn(GROUP_BOX, EMPTY_STATE)}>
          <WifiOff className="h-9 w-9 text-muted-foreground opacity-50" aria-hidden="true" />
          <p className="text-headline">Could not load the {symbol} chain</p>
          <p className="max-w-sm text-body-sm text-muted-foreground">{error instanceof Error ? error.message : "The data source did not respond."}</p>
          <Button variant="outline" onClick={() => void refetch()} className="mt-2">
            <RefreshCw /> Try again
          </Button>
        </div>
      ) : (
        <>
          {/* While the first chain loads, stand-ins hold the summary and spike rows' space so the
              chain card below does not jump down when data arrives (it was the page's main CLS). */}
          {isLoading && !data && <ChainSummarySkeleton symbol={symbol} />}
          {hasData && (
            <ChainSummaryBar
              symbol={symbol}
              model={model}
              lotSize={lotSize}
              lotEffectiveFrom={lotEffectiveFrom(symbol, expiry)}
              dte={dte}
              gamma={gammaLevels}
              buildup={buildup}
              change={spotChange}
              source={{
                source: data?.source ?? "none",
                asOf: ticks.ticksLive && ticks.lastTickAt ? ticks.lastTickAt : data?.asOf,
                stale: data?.stale,
                isLive: data?.isLive,
                reason: data?.reason,
                feed: data?.isLive && !data.stale ? (ticks.ticksLive ? { mode: "ticks", instruments: ticks.subscribed } : { mode: "poll", pollMs: chainRefetchInterval(data) }) : undefined,
              }}
            />
          )}

          {viewMode === "expiration" && !isMobile && isLoading && !data && (
            <div className={cn(GROUP_BOX, "flex items-center gap-2 py-1 pl-3 pr-1.5 text-body-sm")} aria-hidden="true">
              <Flame className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <span className="shrink-0 font-semibold text-muted-foreground">Volume spikes</span>
              <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden py-0.5">
                {SKELETON_SPIKES.map((id) => (
                  <Skeleton key={id} className="h-6 w-[72px] shrink-0 rounded-pill" />
                ))}
              </div>
            </div>
          )}
          {isMobile ? null : spikeStrip}

          {viewMode === "expiration" ? (
            <div className="flex items-start gap-3">
              <section className={cn(GROUP_BOX, "min-w-0 flex-1 overflow-hidden")} aria-busy={isLoading}>
                {isLoading && !data ? (
                  <div className="space-y-1.5 p-3" aria-label="Loading chain">
                    {SKELETON_ROWS.map((id) => (
                      <div key={id} className="flex items-center gap-2">
                        <Skeleton className="h-5 flex-1" />
                        <Skeleton className="h-5 w-20" />
                        <Skeleton className="h-5 flex-1" />
                      </div>
                    ))}
                  </div>
                ) : !hasData ? (
                  <div className={cn(EMPTY_STATE, "text-muted-foreground")}>
                    <WifiOff className="h-9 w-9 opacity-50" aria-hidden="true" />
                    <p className="text-headline text-foreground">No strikes for {symbol} {expiry ? `(${expiry})` : ""}</p>
                    <p className="max-w-sm text-body-sm">The source returned an empty chain. Try another expiry, or check that the proxy is running on port 4002.</p>
                    <Button variant="outline" className="mt-2" onClick={() => void refetch()}>
                      <RefreshCw /> Retry
                    </Button>
                  </div>
                ) : (
                  <>
                    <div className="relative">
                      <ChainTable
                        ref={tableRef}
                        symbol={symbol}
                        expiry={expiry}
                        model={model}
                        rows={rows}
                        columns={columns}
                        deltaView={deltaView}
                        deltas={deltas}
                        gammaMap={gammaMap}
                        focusedStrike={focusedStrike}
                        focusedSide={focusedSide}
                        onFocusRow={onFocusRow}
                        sigmaPoints={sigmaPoints}
                        onTrade={onTrade}
                        onStraddle={onStraddle}
                        onStrangle={onStrangle}
                        onIronFly={onIronFly}
                        onAlert={onAlert}
                        onOIAnalysis={onOIAnalysis}
                        onOpenContract={onOpenContract}
                        density={density}
                        phone={isMobile}
                        onJumpToSpot={jumpToATM}
                        flashTicks={ticks.ticksLive}
                      />
                      {/* Right-edge fade: the table scrolls sideways when the put side does not fit. */}
                      <div
                        aria-hidden="true"
                        className={cn(
                          "pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-card to-transparent transition-opacity duration-fast",
                          tableScrollsRight ? "opacity-100" : "opacity-0",
                        )}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-4 py-2 text-[12px] leading-4 text-muted-foreground">
                      <span>
                        Showing {rows.length} of {model.rows.length} strikes · step {model.step}
                      </span>
                      <span className="inline-flex items-center gap-1.5"><b className="font-bold text-foreground">Bold price</b> In the money</span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="inline-flex h-4 items-center rounded-pill bg-primary px-1.5 text-[10px] font-semibold leading-none text-primary-foreground" aria-hidden="true">Spot</span> Spot line
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="rounded-pill bg-primary px-1.5 text-[10px] font-semibold uppercase leading-4 tracking-[0.04em] text-primary-foreground" aria-hidden="true">ATM</span> At the money
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="text-[10px] font-semibold uppercase leading-3 tracking-[0.04em]" aria-hidden="true">MP</span> Max pain
                      </span>
                      {columns.some((c) => c.id === "oi") && (
                        <span className="inline-flex items-center gap-1.5">
                          <span className="inline-flex items-center gap-px" aria-hidden="true">
                            <span className="h-2.5 w-3 rounded-l-[3px] bg-chart-call/30" />
                            <span className="h-2.5 w-3 rounded-r-[3px] bg-chart-put/30" />
                          </span>
                          Bar behind OI: share of the largest strike
                        </span>
                      )}
                      {columns.some((c) => c.id === "oiBar") && (
                        <span className="inline-flex items-center gap-1.5">
                          <span className="inline-flex items-center gap-[3px]" aria-hidden="true">
                            <span className="h-[3px] w-3 rounded-pill bg-chart-call/80" />
                            <span className="h-[3px] w-3 rounded-pill bg-chart-put/80" />
                          </span>
                          Call / put OI under each strike
                        </span>
                      )}
                      {columns.some((c) => c.id === "buildup") && (
                        <span className="inline-flex flex-wrap items-center gap-1" aria-label="OI build-up: LB long build-up, SB short build-up, SC short covering, LU long unwinding">
                          {(["LB", "SB", "SC", "LU"] as const).map((k) => (
                            <BuildupBadge key={k} kind={k} variant="compact" className="h-4 text-[10px]" />
                          ))}
                          <span>build-up</span>
                        </span>
                      )}
                      {deltaView && <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[3px] bg-wash-info" aria-hidden="true" /> 16Δ / 30Δ</span>}
                      {gammaMap.size > 0 && <span>CW call wall · PW put wall · AG abs. gamma · FLIP gamma flip</span>}
                      <span className="md:hidden">Tap a row to buy or sell it.</span>
                      <span className="hidden md:inline">Right-click a row for straddles, alerts, the contract page and OI analysis.</span>
                      <span>Premium traded total {formatCompactIN(model.totals.cePremium + model.totals.pePremium, { symbol: true })}</span>
                    </div>
                  </>
                )}
              </section>
              {showInspector && (
                <StrikeInspector
                  className="sticky top-[calc(var(--shell-top,0px)+0.75rem)] hidden w-[272px] shrink-0 lg:flex"
                  symbol={symbol}
                  expiry={expiry}
                  row={inspectedRow}
                  focused={focusedStrike !== null && inspectedRow?.strike === focusedStrike}
                  isATM={inspectedRow?.strike === model.atmStrike}
                  isMaxPain={inspectedRow?.strike === model.maxPain}
                  sample={isSample}
                  lotSize={lotSize || undefined}
                  onTrade={onTrade}
                  onOpenContract={onOpenContract}
                  onAlert={onAlert}
                  onOIAnalysis={onOIAnalysis}
                  onClose={() => setShowInspector(false)}
                />
              )}
            </div>
          ) : (
            <Suspense fallback={<ByStrikeSkeleton />}>
              <ByStrikeView
                symbol={symbol}
                expiries={expiries}
                strikes={model.rows.map((r) => r.strike)}
                atmStrike={model.atmStrike}
                selectedStrike={selectedStrike}
                onSelectStrike={setSelectedStrike}
                mainSource={data?.source ?? "none"}
                fallbackLotSize={lotSize}
              />
            </Suspense>
          )}
          {isMobile ? spikeStrip : null}
        </>
      )}

      <p className="text-center text-body-sm text-muted-foreground">
        Data for education and research. Not investment advice. IV and Greeks marked with a dotted underline are computed locally (Black-76 on the chain forward); probabilities assume a lognormal distribution.
      </p>

      {isMobile && viewMode === "expiration" && focusedStrike !== null && inspectedRow?.strike === focusedStrike ? (
        <StrikeDock row={inspectedRow} sample={isSample} onTrade={onTrade} onOpenContract={onOpenContract} onClose={() => setFocusedStrike(null)} />
      ) : null}

      <BasketDrawer open={basketOpen} onOpenChange={setBasketOpen} legs={legs} onChange={setLegs} lotSizeFor={lotSizeFor} onSend={sendLegs} lastSent={lastSent} />
      <StrikeAlertDialog
        open={alertState.open}
        onOpenChange={(open) => setAlertState((s) => ({ ...s, open }))}
        symbol={symbol}
        expiry={expiry}
        strike={alertState.strike}
        defaultType={alertState.type}
        rows={model.rows}
        alerts={alerts}
        onSave={addAlert}
        onDelete={deleteAlert}
      />
    </div>
  );
}
