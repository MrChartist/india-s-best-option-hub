import { Suspense, lazy, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQueries } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, BookOpen, Eye, FlaskConical, Info, Layers, Loader2, PackagePlus, Radio, Redo2, Undo2, Wand2, X } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { Disclosure, SectionRegion, SectionToggle } from "@/components/ui/section-toggle";
import { SaveBasketDialog } from "@/components/SaveBasketDialog";
import { previewBasket, type BasketPreview } from "@/lib/basketApi";
import { saveBasket } from "@/lib/basketStore";
import { mapLegsToBasketLegs } from "@/lib/strategyLegMapper";
import { encodeLegs, type BasketLeg } from "@/components/option-chain/basket";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { isMacPlatform } from "@/hooks/useKeyboardShortcuts";
import { buildSampleChainData, isLiveSession, useExpiryList, useLiveIndices, useLiveOptionChain } from "@/hooks/useMarketData";
import { fetchLiveOptionChain } from "@/lib/marketApi";
import type { OptionData } from "@/lib/mockData";
import {
  BROKER_PRESETS,
  atmIV,
  black76Price,
  chainForward,
  forwardFromSpot,
  formatDateIST,
  formatINR,
  formatStrike,
  formatTimeIST,
  getContractSpec,
  getDividendYield,
  getExpiries,
  getLotSize,
  getMarketParams,
  getStrikeStep,
  istDateString,
  normalizeExpiry,
  pctToDec,
  syntheticFuture,
  timeToExpiryYears,
  type Leg,
  type OptionType,
  type Side,
} from "@/lib/options";
import { addPosition, createPosition, getLotSize as getFallbackLotSize, getSpotPrice } from "@/lib/positionStore";
import { chainQuote, getTemplate, resolveTemplate, smileFromChain, type PriceMode, type ResolveContext, type StrategyTemplate } from "@/lib/strategyTemplates";
import { ChargesBreakdown } from "@/components/strategy/ChargesBreakdown";
import { useDefaultChargesBroker } from "@/hooks/useDefaultChargesBroker";
import { GreeksTable } from "@/components/strategy/GreeksTable";
import { LegTable } from "@/components/strategy/LegTable";
import { MiniChainPicker } from "@/components/strategy/MiniChainPicker";
import { PayoffChart } from "@/components/strategy/PayoffChart";
import { PnlHeatTable } from "@/components/strategy/PnlHeatTable";
import { SaveShareMenu } from "@/components/strategy/SaveShareMenu";
import { BuilderToolbar } from "@/components/strategy/BuilderToolbar";
import { Wrench, CalendarDays as CalendarIcon, Sigma, ListPlus } from "lucide-react";
import { IconTile } from "@/components/ui/icon-tile";
import { Reveal } from "@/components/ui/reveal";
import { StrategyHeadline } from "@/components/strategy/StrategyHeadline";
import { usePhone } from "@/components/strategy/usePhone";
import { DeferUntilVisible } from "@/components/DeferUntilVisible";
import { useAppSample } from "@/lib/marketData/useAppSample";
import { StatsPanel } from "@/components/strategy/StatsPanel";
import { StrategyWizard } from "@/components/strategy/StrategyWizard";
import { TemplateLibrary } from "@/components/strategy/TemplateLibrary";
import { Segmented } from "@/components/strategy/Segmented";
import { SharedPinsDialog } from "@/components/strategy/SharedPinsDialog";
import { decodeComparePins, loadPins, savePins, type ComparePin } from "@/lib/strategyLab/compare";
import { ReplayBanner, ReplayControl } from "@/components/strategy/ReplayControl";
import { decodeAdjustment, defaultAdjustment, encodeAdjustment, legName, type AdjustContext, type AdjustmentResult, type AdjustmentSpec } from "@/lib/strategyLab/adjustments";
import { strategyMetrics, type MetricsInput } from "@/lib/strategyLab/metrics";
import { canRedo, canUndo, createHistory, historyKey, pushHistory, redoHistory, undoHistory } from "@/lib/strategyLab/history";
import type { ReplayData } from "@/lib/strategyLab/replay";
import { frontExpiry as frontExpiryOf } from "@/lib/strategyTemplates";
import { analyseStrategy, computeP50 } from "@/components/strategy/strategyAnalysis";
import {
  clampLots,
  decodeShare,
  encodeShare,
  flipSide,
  groupBySymbol,
  isTypingTarget,
  makeLegId,
  isKnownUnderlying,
  resolveInitialState,
  shiftStrikes,
  targetTimeline,
  toBuilderLegs,
  updateLegById,
  type BuilderLeg,
  type InitialState,
  type ShareSource,
  type ShareState,
  type SharedSnapshot,
} from "@/components/strategy/strategyState";
import { usePreferences } from "@/lib/preferences";

// The two other workspaces bring a chart library with them; they load when opened.
const AdjustPanel = lazy(() => import("@/components/strategy/AdjustPanel").then((m) => ({ default: m.AdjustPanel })));
const ComparePanel = lazy(() => import("@/components/strategy/ComparePanel").then((m) => ({ default: m.ComparePanel })));

const DRAFT_KEY = "mc_strategy_draft_v1";
const BANNER_KEY = "mc_sb_sebi_banner_v1";
/** Legs per strategy. Broker baskets (typically 10-20 orders) and NSE spread orders cap well below 18. */
const MAX_LEGS = 10;
const SEBI_STUDY_URL =
  "https://www.sebi.gov.in/reports-and-statistics/research/sep-2024/updated-sebi-study-reveals-93-of-individual-traders-incurred-losses-in-equity-fando-between-fy22-and-fy24-amounting-to-rs-1-8-lakh-crores-over-three-years_86906.html";
const QUICK_TEMPLATES = ["iron-condor", "short-strangle", "bull-call-spread", "bear-put-spread", "long-straddle", "call-calendar"];

const WIDE_QUERY = "(min-width: 1024px)";

type Workspace = "build" | "adjust" | "compare";
const WORKSPACES = [
  { value: "build", label: "Payoff", title: "Payoff, what-if and stats" },
  { value: "adjust", label: "Adjust", title: "Try an adjustment and see before and after (A)" },
  { value: "compare", label: "Compare", title: "Pin up to three strategies side by side" },
] as const;

/** What one undo step restores. */
interface EditSnapshot {
  symbol: string;
  name: string;
  legs: BuilderLeg[];
  expiry: string;
}

/** Platform-correct undo and redo keys: ⌘Z / ⇧⌘Z on Apple platforms, Ctrl+Z / Ctrl+Y elsewhere. */
const IS_MAC = isMacPlatform();
const UNDO_KEY = IS_MAC ? "⌘Z" : "Ctrl+Z";
const REDO_KEY = IS_MAC ? "⇧⌘Z" : "Ctrl+Y";
const UNDO_REDO_KEYS = IS_MAC ? "⌘Z  ⇧⌘Z" : "Ctrl+Z  Ctrl+Y";

const SHORTCUTS: Array<[string, string]> = [
  ["Add a leg (ATM call)", "N"],
  ["Add an ATM call / put", "C  P"],
  ["Selected leg: buy / sell", "B  S"],
  ["Flip buy/sell of the selected leg", "Space"],
  ["Selected leg: lots up / down", "+  −"],
  ["Remove the selected leg", "Delete"],
  ["Shift all strikes down / up", "[  ]"],
  ["Shift the selected leg", "Shift + [  ]"],
  ["Adjust view", "A"],
  ["Undo / redo", UNDO_REDO_KEYS],
];

/** True at the lg breakpoint and up, where the builder uses its two-column layout. */
function useWideLayout(): boolean {
  return useSyncExternalStore(
    (cb) => {
      if (typeof window === "undefined" || !window.matchMedia) return () => undefined;
      const mq = window.matchMedia(WIDE_QUERY);
      mq.addEventListener?.("change", cb);
      return () => mq.removeEventListener?.("change", cb);
    },
    () => (typeof window !== "undefined" && !!window.matchMedia ? window.matchMedia(WIDE_QUERY).matches : false),
    () => false,
  );
}

function lotSizeFor(symbol: string, expiry: string): number {
  return getLotSize(symbol, expiry) ?? getFallbackLotSize(symbol) ?? 1;
}

function readStore(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeStore(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* storage blocked: the draft simply is not kept */
  }
}

/**
 * The first state: a shared link, a basket or ?symbol= in the URL wins, then the saved draft. With
 * neither, the builder opens on the user's default symbol (Personalise) instead of NIFTY.
 */
function readInitial(params: URLSearchParams, defaultSymbol: string): InitialState {
  const draft = decodeShare(readStore(DRAFT_KEY), lotSizeFor);
  const init = resolveInitialState({ params, draft, today: istDateString(), lotSizeFor });
  const urlState = params.has("symbol") || params.has("s") || params.has("legs");
  const preferred = defaultSymbol.trim().toUpperCase();
  if (urlState || draft?.symbol || init.legs.length > 0 || !isKnownUnderlying(preferred)) return init;
  return { ...init, symbol: preferred };
}

/** Where the Strategy Builder spot comes from (see the spot line in the component). */
type SpotSource = "chain" | "index" | "reference";

const SOURCE_TEXT: Record<ShareSource, string> = { live: "live", sample: "sample data", delayed: "delayed data" };

interface SideChain {
  chain: OptionData[];
  spotPrice: number;
  source: string;
}

async function fetchChainFor(symbol: string, expiry: string): Promise<SideChain> {
  try {
    const res = await fetchLiveOptionChain(symbol, expiry);
    if (res.chain.length) return { chain: res.chain, spotPrice: res.spotPrice, source: res.stale ? "cache" : res.source };
  } catch {
    /* fall back to the labelled sample below */
  }
  const sample = await buildSampleChainData(symbol, expiry, "Live chain unavailable");
  return { chain: sample.chain, spotPrice: sample.spotPrice, source: "sample" };
}

export default function StrategyBuilder() {
  useDocumentTitle("Strategy builder");
  const wide = useWideLayout();
  const phone = usePhone();
  /** The toolbar already says the whole app is on sample data. */
  const appSample = useAppSample();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { defaults } = usePreferences();
  const [initial] = useState(() => readInitial(params, defaults.symbol));
  const [shared, setShared] = useState<SharedSnapshot | null>(initial.shared);
  const [skipped, setSkipped] = useState<BuilderLeg[]>(initial.skipped);
  const [confirmSampleOpen, setConfirmSampleOpen] = useState(false);
  const readOnly = shared !== null;
  /** The draft is written back only once it is the user's own work (not the default template or a shared link). */
  const persistRef = useRef(initial.persist);
  const announcedRef = useRef(false);
  const [symbol, setSymbol] = useState(initial.symbol);
  const [legs, setLegs] = useState<BuilderLeg[]>(initial.legs);
  const [name, setName] = useState(initial.name);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [expiry, setExpiry] = useState<string>(() => initial.legs.map((l) => l.expiry).sort()[0] ?? "");
  const [priceMode, setPriceMode] = useState<PriceMode>("mid");
  const [autoRefresh, setAutoRefresh] = useState(initial.shared === null);
  const [brokerId, setBrokerId] = useDefaultChargesBroker();
  const [roundTrip, setRoundTrip] = useState(true);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [ivShift, setIvShift] = useState(0);
  const [targetIdx, setTargetIdx] = useState(0);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [bannerHidden, setBannerHidden] = useState(() => readStore(BANNER_KEY) === "1");
  const [clock, setClock] = useState(() => new Date());
  /** Past-date builder: while set, spot, chains and the clock are as of that stored day. */
  const [replay, setReplay] = useState<ReplayData | null>(null);
  const now = replay?.at ?? clock;
  const [initialAdj] = useState(() => (initial.legs.length ? decodeAdjustment(params.get("adj")) : null));
  const [workspace, setWorkspace] = useState<Workspace>(initialAdj ? "adjust" : "build");
  const [adjSpec, setAdjSpec] = useState<AdjustmentSpec>(() => initialAdj ?? defaultAdjustment(initial.legs));
  const [history, setHistory] = useState(() => createHistory<EditSnapshot>());
  /** Compare pins carried by the link (&cmp=): previewed before they replace the user's own. */
  const [incomingPins, setIncomingPins] = useState<ComparePin[] | null>(() => (params.has("cmp") ? decodeComparePins(params.get("cmp"), lotSizeFor) : null));
  const [cmpRejected] = useState(() => params.has("cmp") && incomingPins === null);
  const [pinsVersion, setPinsVersion] = useState(0);
  const chartRef = useRef<HTMLDivElement>(null);
  const pendingTemplate = useRef<string | null>(initial.legs.length === 0 && !initial.fromParams ? "iron-condor" : null);

  /** The latest committed edit state, read when an edit is about to replace it (undo step). */
  const editRef = useRef<EditSnapshot>({ symbol: initial.symbol, name: initial.name, legs: initial.legs, expiry: "" });

  /** Mark the strategy as the user's own: persist the draft from now on and leave any shared snapshot. */
  const own = useCallback(() => {
    persistRef.current = true;
    setShared(null);
  }, []);

  /**
   * A user edit is about to happen: keep the current state as an undo step, then own the draft.
   * Edits sharing a `key` within a moment (typing a premium, tapping lots +) merge into one step.
   */
  const touch = useCallback(
    (key?: string) => {
      const snap = editRef.current;
      setHistory((h) => pushHistory(h, snap, { key, equals: (a, b) => a.symbol === b.symbol && a.name === b.name && JSON.stringify(a.legs) === JSON.stringify(b.legs) }));
      own();
    },
    [own],
  );

  const restoreDraft = useCallback((prev: ShareState) => {
    persistRef.current = true;
    pendingTemplate.current = null;
    setShared(null);
    setSkipped([]);
    setSymbol(prev.symbol);
    setLegs(prev.legs);
    setName(prev.name || "");
    setTemplateId(null);
    setFocusedId(null);
    setTargetIdx(0);
    setExpiry(prev.legs.map((l) => l.expiry).sort()[0] ?? "");
    toast.success("Previous draft restored", { description: `${prev.legs.length} leg${prev.legs.length === 1 ? "" : "s"} on ${prev.symbol}.` });
  }, []);

  // One-time: announce what came from the URL, then drop the params so a refresh does not re-add legs.
  useEffect(() => {
    if (announcedRef.current) return;
    announcedRef.current = true;
    const prev = initial.previous;
    if (initial.message) {
      toast.success(initial.message, prev ? { duration: 12_000, action: { label: "Undo (restore previous draft)", onClick: () => restoreDraft(prev) } } : undefined);
    }
    if (cmpRejected) toast.error("The compare pins in this link could not be read", { description: "The link may be cut short or edited. Your own pins are unchanged." });
    if (params.has("legs") || params.has("s") || params.has("mode") || params.has("adj") || params.has("cmp")) {
      const next = new URLSearchParams(params);
      next.delete("legs");
      next.delete("s");
      next.delete("mode");
      next.delete("from");
      next.delete("name");
      next.delete("adj");
      next.delete("cmp");
      setParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on mount
  }, []);

  useEffect(() => {
    const t = window.setInterval(() => setClock(new Date()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  // Keep a per-browser draft so a trip to the option chain and back keeps your legs. The untouched
  // default template and read-only shared snapshots are never written, so they cannot overwrite a draft.
  useEffect(() => {
    if (persistRef.current && !readOnly) writeStore(DRAFT_KEY, encodeShare({ symbol, name, legs }));
  }, [symbol, name, legs, readOnly]);

  // ── Market data ──
  const expiryQuery = useExpiryList(symbol);
  const expiries = useMemo(() => {
    if (replay) return replay.expiries;
    const today = istDateString(now);
    const live = (expiryQuery.data?.expiries ?? []).map((e) => normalizeExpiry(e.value) || normalizeExpiry(e.label)).filter(Boolean);
    const list = live.length ? live : getExpiries(symbol, now, 8).map((e) => e.date);
    return Array.from(new Set(list)).filter((d) => d >= today).sort();
  }, [expiryQuery.data, symbol, now, replay]);

  useEffect(() => {
    if (expiries.length && (!expiry || expiry < istDateString(now) || (replay && !expiries.includes(expiry)))) setExpiry(expiries[0]);
  }, [expiries, expiry, now, replay]);

  const main = useLiveOptionChain(symbol, expiry || undefined);
  const { data: indices } = useLiveIndices();

  const extraExpiries = useMemo(() => {
    const want = new Set<string>(legs.map((l) => l.expiry));
    const idx = expiries.indexOf(expiry);
    if (idx >= 0 && expiries[idx + 1]) want.add(expiries[idx + 1]);
    want.delete(expiry);
    if (main.data?.expiry) want.delete(main.data.expiry);
    return Array.from(want).filter(Boolean).sort().slice(0, 4);
  }, [legs, expiries, expiry, main.data?.expiry]);

  const sideQueries = useQueries({
    queries: extraExpiries.map((e) => ({
      queryKey: ["sb-chain", symbol, e],
      queryFn: () => fetchChainFor(symbol, e),
      staleTime: 15_000,
      refetchInterval: isLiveSession() ? 30_000 : 300_000,
      retry: 0,
    })),
  });

  const chainMap = useMemo(() => {
    if (replay) return replay.chains;
    const m = new Map<string, OptionData[]>();
    if (main.data?.chain?.length) m.set(main.data.expiry || expiry, main.data.chain);
    sideQueries.forEach((q, i) => {
      if (q.data?.chain?.length) m.set(extraExpiries[i], q.data.chain);
    });
    return m;
  }, [main.data, expiry, sideQueries, extraExpiries, replay]);

  const indexLtp = indices?.data?.find((i) => i.symbol === symbol)?.ltp;
  // Where the spot comes from: the chain, the index LTP, or (neither available yet) the static
  // reference table. A reference spot is months old, so prices built on it are labelled like sample data.
  const spotSource: SpotSource = replay ? "chain" : main.data?.spotPrice && main.data.spotPrice > 0 ? "chain" : indexLtp && indexLtp > 0 ? "index" : "reference";
  const spot = replay ? replay.spot : spotSource === "chain" ? (main.data?.spotPrice as number) : spotSource === "index" ? (indexLtp as number) : getSpotPrice(symbol);
  const spotIsReference = spotSource === "reference";
  const { r } = getMarketParams();
  const isIndex = getContractSpec(symbol)?.kind !== "STOCK";
  const strikeStep = getContractSpec(symbol) ? getStrikeStep(symbol) : main.data?.stepSize || 50;
  const mainChain = useMemo(() => chainMap.get(expiry) ?? [], [chainMap, expiry]);
  // Carry yield implied by the chain's put-call parity forward (F = S·e^{(r−q)T}). Leg IVs and the
  // smile are read on that forward, so valuing legs with the same q keeps the T+0 curve and pnlNow at
  // ~0 at the entry spot. Falls back to the static dividend table when the chain has no usable parity.
  const q = useMemo(() => {
    const qStatic = getDividendYield(symbol);
    const T = timeToExpiryYears(expiry, now);
    if (!(spot > 0) || !(T > 1 / 365) || mainChain.length === 0) return qStatic;
    const F = chainForward(mainChain, spot, T, r);
    const noParity = Math.abs(F - spot * Math.exp(r * T)) <= 1e-9 * spot;
    if (!(F > 0) || noParity) return qStatic;
    const implied = r - Math.log(F / spot) / T;
    return Number.isFinite(implied) ? Math.max(-0.1, Math.min(0.1, implied)) : qStatic;
  }, [symbol, expiry, now, spot, mainChain, r]);
  const anySample = !replay && (main.data?.source === "sample" || sideQueries.some((s) => s.data?.source === "sample"));
  /** Sample chains or a reference (not live) spot: either way the model prices are not market prices. */
  const notLive = anySample || spotIsReference;

  const atmIvDec = useMemo(() => {
    const T = timeToExpiryYears(expiry, now);
    const F = chainForward(mainChain, spot, T > 0 ? T : 0, r);
    const iv = atmIV(mainChain, F);
    return Number.isFinite(iv) && iv > 0 ? pctToDec(iv) : isIndex ? 0.14 : 0.3;
  }, [mainChain, spot, expiry, now, r, isIndex]);

  const smileFor = useCallback(
    (exp: string) => {
      const T = timeToExpiryYears(exp, now);
      const chain = chainMap.get(exp);
      const F = chain ? chainForward(chain, spot, T > 0 ? T : 0, r) : forwardFromSpot(spot, T > 0 ? T : 0, r, q);
      return smileFromChain(chain, F, atmIvDec);
    },
    [chainMap, spot, now, r, q, atmIvDec],
  );

  /** Market price for a leg: chain quote in the chosen mode, else a Black-76 model price on the smile. */
  const quoteForLeg = useCallback(
    (l: Leg): { premium: number; iv?: number; source: "chain" | "model" } | null => {
      if (!(spot > 0) || !l.expiry) return null;
      const T = timeToExpiryYears(l.expiry, now);
      const chain = chainMap.get(l.expiry);
      if (l.type === "FUT") {
        const synth = chain?.length ? syntheticFuture(chain, spot) : NaN;
        if (replay && !(Number.isFinite(synth) && synth > 0)) return null;
        const fut = Number.isFinite(synth) && synth > 0 ? synth : forwardFromSpot(spot, T > 0 ? T : 0, r, q);
        return { premium: Math.round(fut * 100) / 100, source: Number.isFinite(synth) ? "chain" : "model" };
      }
      const cq = chainQuote(chain, l.strike, l.type, l.side, priceMode);
      if (cq) return { premium: cq.premium, iv: cq.iv ?? smileFor(l.expiry)(l.strike), source: "chain" };
      // Replay never models a price the store does not have.
      if (replay || !(T > 0)) return null;
      const iv = smileFor(l.expiry)(l.strike);
      const F = forwardFromSpot(spot, T, r, q);
      const px = black76Price({ F, K: l.strike, T, r, sigma: iv, type: l.type });
      return { premium: Math.max(0.05, Math.round(px * 20) / 20), iv, source: "model" };
    },
    [spot, now, chainMap, priceMode, r, q, smileFor, replay],
  );

  // Refresh premiums from the chain: always for legs that need a quote, every poll when "refresh" is on.
  useEffect(() => {
    setLegs((prev) => {
      let changed = false;
      const next = prev.map((l) => {
        if (l.manual) return l;
        if (!autoRefresh && !l.requote && l.premium > 0) return l;
        const qt = quoteForLeg(l);
        if (!qt) return l;
        const requote = qt.source !== "chain";
        const iv = qt.iv ?? l.iv;
        if (Math.abs(qt.premium - l.premium) < 0.005 && iv === l.iv && requote === !!l.requote) return l;
        changed = true;
        return { ...l, premium: qt.premium, iv, requote };
      });
      return changed ? next : prev;
    });
  }, [legs, quoteForLeg, autoRefresh]);

  const resolveCtx = useMemo<ResolveContext | null>(() => {
    if (!(spot > 0) || !expiry) return null;
    const idx = Math.max(0, expiries.indexOf(expiry));
    const list = [expiry, ...expiries.slice(idx + 1)];
    return {
      symbol,
      spot,
      expiries: list,
      strikeStep,
      lotSizeFor: (e: string) => lotSizeFor(symbol, e),
      chainFor: (e: string) => chainMap.get(e),
      atmIv: atmIvDec,
      priceMode,
      now,
      r,
      q,
    };
  }, [spot, expiry, expiries, symbol, strikeStep, chainMap, atmIvDec, priceMode, now, r, q]);

  const applyTemplate = useCallback((t: StrategyTemplate, resolved: Leg[], auto = false) => {
    if (auto) persistRef.current = false;
    else touch();
    setLegs(toBuilderLegs(resolved));
    setName(t.name);
    setTemplateId(t.id);
    setFocusedId(null);
    setTargetIdx(0);
    setLibraryOpen(false);
  }, [touch]);

  // Apply a pending template (first visit, or after a symbol change) once the chain is in.
  useEffect(() => {
    const id = pendingTemplate.current;
    if (!id || !resolveCtx || !mainChain.length || main.isFetching) return;
    const t = getTemplate(id);
    pendingTemplate.current = null;
    if (!t) return;
    const resolvedLegs = resolveTemplate(t, resolveCtx);
    // First-visit default: not saved until edited. After a symbol switch the user's draft keeps saving.
    if (resolvedLegs.length) applyTemplate(t, resolvedLegs, !persistRef.current);
  }, [resolveCtx, mainChain.length, main.isFetching, applyTemplate]);

  useEffect(() => {
    editRef.current = { symbol, name, legs, expiry };
  }, [symbol, name, legs, expiry]);

  // ── Undo / redo ──
  const restoreSnapshot = useCallback(
    (snap: EditSnapshot) => {
      own();
      pendingTemplate.current = null;
      setSymbol(snap.symbol);
      setName(snap.name);
      setLegs(snap.legs);
      if (snap.expiry) setExpiry(snap.expiry);
      setTemplateId(null);
      setFocusedId((f) => (f && snap.legs.some((l) => l.id === f) ? f : null));
    },
    [own],
  );
  const undo = useCallback(() => {
    const res = undoHistory(history, editRef.current);
    if (!res) return;
    setHistory(res.history);
    restoreSnapshot(res.state);
  }, [history, restoreSnapshot]);
  const redo = useCallback(() => {
    const res = redoHistory(history, editRef.current);
    if (!res) return;
    setHistory(res.history);
    restoreSnapshot(res.state);
  }, [history, restoreSnapshot]);

  // ── Leg actions (all immutable) ──
  const changeLeg = useCallback(
    (id: string, patch: Partial<BuilderLeg>) => {
      // Typing a premium or stepping lots merges into one undo step; structural edits never merge.
      const fields = Object.keys(patch).sort();
      touch(fields.every((f) => f === "premium" || f === "lots" || f === "iv" || f === "manual") ? `${id}:${fields.join(",")}` : undefined);
      setLegs((prev) => {
        const cur = prev.find((l) => l.id === id);
        if (!cur) return prev;
        const structural = "strike" in patch || "type" in patch || "expiry" in patch || ("side" in patch && priceMode === "natural") || patch.manual === false;
        const extra: Partial<BuilderLeg> = {};
        if (structural && !patch.manual) Object.assign(extra, { manual: false, requote: true });
        if ("expiry" in patch && patch.expiry) extra.lotSize = lotSizeFor(cur.symbol, patch.expiry);
        if (patch.type === "FUT") extra.strike = 0;
        if (patch.type && patch.type !== "FUT" && cur.type === "FUT") extra.strike = Math.round(spot / strikeStep) * strikeStep;
        return updateLegById(prev, id, { ...patch, ...extra });
      });
      setTemplateId(null);
    },
    [priceMode, spot, strikeStep, touch],
  );

  const removeLeg = useCallback(
    (id: string) => {
      touch();
      setLegs((prev) => prev.filter((l) => l.id !== id));
      setFocusedId((f) => (f === id ? null : f));
      setTemplateId(null);
    },
    [touch],
  );

  const atLegLimit = legs.length >= MAX_LEGS;
  const addLeg = useCallback(
    (o?: { type: OptionType; side: Side; strike?: number; premium?: number; ivPct?: number }) => {
      if (!expiry) return;
      if (legs.length >= MAX_LEGS) {
        toast.error(`Up to ${MAX_LEGS} legs per strategy`, {
          id: "leg-limit",
          description: "Broker baskets and exchange spread orders cap the number of legs. Remove a leg to add another.",
        });
        return;
      }
      const strike = o?.strike ?? Math.round(spot / strikeStep) * strikeStep;
      const leg: BuilderLeg = {
        id: makeLegId(),
        symbol,
        type: o?.type ?? "CE",
        side: o?.side ?? "BUY",
        strike,
        expiry,
        lots: 1,
        lotSize: lotSizeFor(symbol, expiry),
        premium: o?.premium ?? 0,
        iv: o?.ivPct && o.ivPct > 0 ? pctToDec(o.ivPct) : undefined,
        enabled: true,
        requote: !(o?.premium && o.premium > 0),
      };
      touch();
      setLegs((prev) => [...prev, leg]);
      setFocusedId(leg.id);
      setTemplateId(null);
      if (!name) setName("Custom strategy");
    },
    [expiry, spot, strikeStep, symbol, name, touch, legs.length],
  );

  const changeSymbol = (s: string) => {
    if (s === symbol) return;
    touch();
    setSkipped([]);
    pendingTemplate.current = templateId ?? (legs.length ? null : "iron-condor");
    if (legs.length && !templateId) toast.message(`Legs cleared for ${s}`, { description: "Strikes and lot sizes differ between underlyings." });
    setSymbol(s);
    setExpiry("");
    setLegs([]);
    setName(templateId ? name : "");
    setFocusedId(null);
    setTargetIdx(0);
  };

  const changeExpiry = (e: string) => {
    const old = expiry;
    touch();
    setExpiry(e);
    setTargetIdx(0);
    setLegs((prev) => prev.map((l) => (l.expiry === old ? { ...l, expiry: e, lotSize: lotSizeFor(l.symbol, e), manual: false, requote: true } : l)));
  };

  const loadShare = (share: string) => {
    const st = decodeShare(share, lotSizeFor);
    if (!st || !st.legs.length) {
      toast.error("That saved strategy could not be read.");
      return;
    }
    touch();
    if (st.symbol !== symbol) {
      setSymbol(st.symbol);
      pendingTemplate.current = null;
    }
    setLegs(st.legs);
    setName(st.name || "Saved strategy");
    setTemplateId(null);
    setExpiry(st.legs.map((l) => l.expiry).sort()[0] ?? "");
    toast.success(`Loaded ${st.name || "strategy"}`);
  };

  // ── Analytics ──
  const deferredLegs = useDeferredValue(legs);
  const broker = BROKER_PRESETS.find((b) => b.id === brokerId);
  const frontExp = useMemo(() => deferredLegs.filter((l) => l.enabled).map((l) => l.expiry).sort()[0] ?? expiry, [deferredLegs, expiry]);
  const analysis = useMemo(
    () => analyseStrategy({ legs: deferredLegs, spot, now, r, q, atmIv: atmIvDec, smile: smileFor(frontExp), broker, roundTrip }),
    [deferredLegs, spot, now, r, q, atmIvDec, smileFor, frontExp, broker, roundTrip],
  );
  const p50 = useMemo(() => computeP50(analysis, spot, atmIvDec, r, q), [analysis, spot, atmIvDec, r, q]);
  const timeline = useMemo(() => targetTimeline(analysis.frontExpiry || expiry, now), [analysis.frontExpiry, expiry, now]);
  const wizardTimeline = useMemo(() => targetTimeline(expiry, now), [expiry, now]);
  useEffect(() => {
    if (targetIdx > timeline.length - 1) setTargetIdx(Math.max(0, timeline.length - 1));
  }, [timeline.length, targetIdx]);

  const strikesFor = useCallback(
    (exp: string) => {
      const listed = (chainMap.get(exp) ?? []).map((r0) => r0.strikePrice).filter((k) => k > 0);
      if (listed.length) return Array.from(new Set(listed)).sort((a, b) => a - b);
      const atmK = Math.round(spot / strikeStep) * strikeStep;
      return Array.from({ length: 61 }, (_, i) => atmK + (i - 30) * strikeStep).filter((k) => k > 0);
    },
    [chainMap, spot, strikeStep],
  );
  const marketPriceFor = useCallback((l: BuilderLeg) => quoteForLeg(l)?.premium, [quoteForLeg]);
  const usedStrikes = useMemo(() => new Set(legs.filter((l) => l.expiry === expiry && l.type !== "FUT").map((l) => `${l.strike}${l.type}`)), [legs, expiry]);

  // ── Hotkeys (see SHORTCUTS): legs, side, lots, strikes, the Adjust view, and undo/redo ──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (libraryOpen || wizardOpen || readOnly) return;
      const hist = historyKey(e);
      if (hist) {
        // Inputs keep their own text undo.
        if (isTypingTarget(e.target) && (e.target as HTMLElement).tagName !== "BUTTON") return;
        e.preventDefault();
        if (hist === "undo") undo();
        else redo();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;
      const focused = focusedId ? legs.find((l) => l.id === focusedId) : undefined;
      const k = e.key;
      if (k === "n" || k === "N") {
        e.preventDefault();
        addLeg();
      } else if (k === "c" || k === "C" || k === "p" || k === "P") {
        e.preventDefault();
        addLeg({ type: k.toUpperCase() === "C" ? "CE" : "PE", side: "BUY" });
      } else if ((k === "b" || k === "B" || k === "s" || k === "S") && focused) {
        e.preventDefault();
        const side: Side = k.toUpperCase() === "B" ? "BUY" : "SELL";
        if (focused.side !== side) changeLeg(focused.id, { side });
      } else if ((k === "+" || k === "=" || k === "-" || k === "_") && focused) {
        e.preventDefault();
        const lots = clampLots(focused.lots + (k === "+" || k === "=" ? 1 : -1));
        if (lots !== focused.lots) changeLeg(focused.id, { lots });
      } else if ((k === "a" || k === "A") && legs.length) {
        e.preventDefault();
        setWorkspace((w) => {
          if (w !== "adjust") setAdjSpec(defaultAdjustment(legs));
          return w === "adjust" ? "build" : "adjust";
        });
      } else if (k === " " && focusedId) {
        e.preventDefault();
        touch();
        setLegs((prev) => prev.map((l) => (l.id === focusedId ? { ...flipSide(l), requote: priceMode === "natural" ? true : l.requote, manual: priceMode === "natural" ? false : l.manual } : l)));
        setTemplateId(null);
      } else if (k === "Delete" && focusedId) {
        e.preventDefault();
        removeLeg(focusedId);
      } else if (k === "[" || k === "]") {
        e.preventDefault();
        touch();
        setLegs((prev) => shiftStrikes(prev, k === "]" ? 1 : -1, strikeStep));
      } else if ((k === "{" || k === "}") && focusedId) {
        e.preventDefault();
        touch();
        setLegs((prev) => shiftStrikes(prev, k === "}" ? 1 : -1, strikeStep, [focusedId]));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [addLeg, removeLeg, changeLeg, legs, focusedId, strikeStep, priceMode, libraryOpen, wizardOpen, readOnly, touch, undo, redo]);

  // ── Adjust, compare and replay ──
  const metricsInput = useMemo<MetricsInput>(
    () => ({ spot, now, r, q, atmIv: atmIvDec, smile: smileFor(frontExp), broker, roundTrip }),
    [spot, now, r, q, atmIvDec, smileFor, frontExp, broker, roundTrip],
  );
  const metricsFor = useCallback(
    (ls: BuilderLeg[]) => strategyMetrics(ls, { ...metricsInput, smile: smileFor(frontExpiryOf(ls) || expiry) }),
    [metricsInput, smileFor, expiry],
  );
  const adjustCtx = useMemo<AdjustContext | null>(
    () =>
      spot > 0
        ? {
            spot,
            step: strikeStep,
            now,
            r,
            q,
            atmIv: atmIvDec,
            expiries,
            lotSizeFor: (e: string) => lotSizeFor(symbol, e),
            price: (l) => {
              const qt = quoteForLeg(l);
              return qt ? { premium: qt.premium, iv: qt.iv } : null;
            },
          }
        : null,
    [spot, strikeStep, now, r, q, atmIvDec, expiries, symbol, quoteForLeg],
  );
  const acceptIncomingPins = () => {
    if (!incomingPins) return;
    savePins(incomingPins);
    setPinsVersion((v) => v + 1);
    setIncomingPins(null);
    setWorkspace("compare");
    toast.success(`Pinned ${incomingPins.length} shared strateg${incomingPins.length === 1 ? "y" : "ies"}`, { description: "Prices are the sender's entry prices at the time shown on each pin." });
  };
  const openWorkspace = (w: Workspace) => {
    if (w === "adjust" && workspace !== "adjust") setAdjSpec(defaultAdjustment(legs));
    setWorkspace(w);
  };
  const applyAdjustmentResult = (res: Extract<AdjustmentResult, { ok: true }>) => {
    touch();
    setLegs(res.legs);
    setTemplateId(null);
    setFocusedId(null);
    setName((n) => (n ? `${n} (adjusted)`.replace(/( \(adjusted\))+$/, " (adjusted)") : "Adjusted strategy"));
    setWorkspace("build");
    toast.success(res.title, {
      description:
        res.booked !== 0
          ? `${formatINR(res.booked, { decimals: 0 })} booked on the closed legs. The builder now shows the open position at its new entry prices. Undo with ${UNDO_KEY}.`
          : `Undo with ${UNDO_KEY}.`,
    });
  };
  const openPinned = (ls: BuilderLeg[], pinName: string) => {
    touch();
    setLegs(ls.map((l) => ({ ...l, id: makeLegId() })));
    setName(pinName);
    setTemplateId(null);
    setFocusedId(null);
    setExpiry(ls.map((l) => l.expiry).sort()[0] ?? expiry);
    setWorkspace("build");
  };
  const enterReplay = (data: ReplayData) => {
    touch("replay");
    setReplay(data);
    setAutoRefresh(true);
    setTargetIdx(0);
    setLegs((prev) => prev.map((l) => ({ ...l, manual: false, requote: true })));
    toast.success(`Replaying ${formatDateIST(data.at)}`, { description: "Leg premiums now come from that day. Leave with Back to today." });
  };
  const exitReplay = () => {
    touch("replay");
    setReplay(null);
    setTargetIdx(0);
    setLegs((prev) => prev.map((l) => ({ ...l, manual: false, requote: true })));
  };
  const replayMissing = useMemo(() => (replay ? legs.filter((l) => l.enabled && !quoteForLeg(l)).map((l) => legName(l)) : []), [replay, legs, quoteForLeg]);

  // ── Positions / paper trading ──
  const pricesAreSample = notLive || shared?.source === "sample";
  const greeksCard = <GreeksTable rows={analysis.legGreeks} net={analysis.netGreeks} spot={spot} />;
  const methodNote = (
    <>
      Prices use Black-76 on the forward with time measured to 15:30 IST expiry. Probabilities assume a lognormal market and are not forecasts. Margin is a SPAN-style estimate; your broker&apos;s figure will differ.
      {anySample && " Some chains above are sample data because live data was unavailable."}
    </>
  );
  const optionLegs = useMemo(() => legs.filter((l) => l.enabled && l.type !== "FUT"), [legs]);
  const paperHref = useMemo(() => {
    const basket: BasketLeg[] = [];
    for (const l of optionLegs) {
      if (l.type === "FUT") continue;
      basket.push({ symbol: l.symbol, expiry: l.expiry, strike: l.strike, type: l.type, side: l.side, lots: l.lots, premium: l.premium, iv: l.iv ?? null });
    }
    return basket.length ? `/paper-trading?legs=${encodeLegs(basket)}` : null;
  }, [optionLegs]);
  const openPaperTrade = () => {
    if (paperHref) navigate(paperHref);
  };

  // ── Save as basket (1CLIQ-TRADE-SPEC.md §9) ──
  // basket-deploy resolves the legs against the live chain for a preview, then the basket is saved
  // locally. Neither step places an order.
  const basketSymbols = useMemo(() => [...new Set(optionLegs.map((l) => l.symbol))], [optionLegs]);
  const basketLegs = useMemo(() => mapLegsToBasketLegs(optionLegs), [optionLegs]);
  const canSaveBasket = basketLegs.length > 0 && basketSymbols.length === 1;
  const [basketPreview, setBasketPreview] = useState<BasketPreview | null>(null);
  const [resolvingBasket, setResolvingBasket] = useState(false);
  const [savingBasket, setSavingBasket] = useState(false);
  const handleSaveAsBasket = async () => {
    if (!canSaveBasket) return;
    setResolvingBasket(true);
    try {
      setBasketPreview(await previewBasket(basketSymbols[0], basketLegs));
    } catch (e) {
      toast.error(`Could not resolve basket: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setResolvingBasket(false);
    }
  };
  const handleConfirmSaveBasket = (basketName: string) => {
    if (!basketPreview) return;
    setSavingBasket(true);
    try {
      saveBasket({ name: basketName, symbol: basketSymbols[0], legs: basketLegs });
      toast.success(`Basket "${basketName}" saved`, {
        description: basketPreview.blockedForLive
          ? `${basketPreview.blockedLegIds.length} leg(s) are paper-only until a broker contract resolves.`
          : "All legs resolved to live contracts.",
      });
      setBasketPreview(null);
    } catch (e) {
      toast.error(`Could not save basket: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSavingBasket(false);
    }
  };

  const commitToPositions = () => {
    const futs = legs.filter((l) => l.enabled && l.type === "FUT").length;
    const greeksById = new Map(analysis.legGreeks.map((g) => [g.id, g.unit]));
    const source: "sample" | "live" = pricesAreSample ? "sample" : "live";
    let added = 0;
    for (const l of optionLegs) {
      if (l.type === "FUT") continue;
      const g = greeksById.get(l.id);
      const pos = createPosition({
        symbol: l.symbol,
        type: l.type,
        action: l.side,
        strike: l.strike,
        entryPrice: l.premium,
        currentPrice: quoteForLeg(l)?.premium ?? l.premium,
        lots: l.lots,
        lotSize: l.lotSize,
        expiry: l.expiry,
        iv: l.iv ? Math.round(l.iv * 1000) / 10 : undefined,
        delta: g ? Math.round(g.delta * 1000) / 1000 : undefined,
        theta: g ? Math.round(g.theta * 100) / 100 : undefined,
        tag: name || undefined,
      });
      addPosition(Object.assign(pos, { source }));
      added++;
    }
    if (added) {
      toast.success(`Added ${added} leg${added === 1 ? "" : "s"} to Positions${source === "sample" ? " (tagged sample)" : ""}`, {
        description: futs ? `${futs} futures leg${futs === 1 ? " was" : "s were"} skipped (Positions tracks options only).` : "Entry prices are the premiums shown here.",
        action: { label: "Open", onClick: () => navigate("/position-tracker") },
      });
    } else {
      toast.error("No option legs to add", { description: "Positions tracks options only." });
    }
  };

  const addToPositions = () => {
    if (replay) {
      toast.error("Leave replay first", { description: "Replay prices are from a past day, so they cannot be entry prices for a position." });
      return;
    }
    if (pricesAreSample && optionLegs.length) setConfirmSampleOpen(true);
    else commitToPositions();
  };

  const openLive = () => {
    persistRef.current = true;
    setShared(null);
    setAutoRefresh(true);
    setLegs((prev) => prev.map((l) => ({ ...l, manual: false, requote: true })));
    toast.success("Repriced at market", { description: "Entry premiums now follow the chain. Edit freely; this is your draft." });
  };

  const editCopy = () => {
    own();
    toast.message("Editing a copy", { description: "Shared entry prices are kept. Turn on Refresh to market to reprice." });
  };

  const swapToSkipped = (sym: string) => {
    const take = skipped.filter((l) => l.symbol === sym);
    if (!take.length) return;
    const keep = skipped.filter((l) => l.symbol !== sym);
    const current = legs.filter((l) => l.symbol === symbol);
    touch();
    pendingTemplate.current = null;
    setSkipped([...keep, ...current]);
    setSymbol(sym);
    setLegs(take);
    setName("");
    setTemplateId(null);
    setFocusedId(null);
    setTargetIdx(0);
    setExpiry(take.map((l) => l.expiry).sort()[0] ?? "");
  };

  const summary = () => {
    const a = analysis;
    const lines = [
      `${name || "Custom strategy"} · ${symbol}`,
      `Spot ${formatStrike(Math.round(spot))} · ${formatDateIST(now)} ${formatTimeIST(now)}${anySample ? " · SAMPLE DATA" : spotIsReference ? " · REFERENCE SPOT" : ""}`,
      "",
      ...legs.filter((l) => l.enabled).map((l) => `${l.side} ${l.lots} lot${l.lots > 1 ? "s" : ""} (${l.lots * l.lotSize} qty) ${l.type === "FUT" ? "FUT" : `${l.strike} ${l.type}`} ${formatDateIST(l.expiry)} @ ₹${l.premium.toFixed(2)}`),
      "",
      `Max profit: ${a.unlimitedProfit ? "Unlimited" : formatINR(a.maxProfit, { decimals: 0 })}`,
      `Max loss: ${a.unlimitedLoss ? "Unlimited" : formatINR(a.maxLoss, { decimals: 0 })}`,
      `Breakevens: ${a.breakevens.map((b) => formatStrike(Math.round(b))).join(", ") || "None"} (after costs: ${a.breakevensNet.map((b) => formatStrike(Math.round(b))).join(", ") || "None"})`,
      `Prob. of profit: ${Number.isFinite(a.pop) ? (a.pop * 100).toFixed(1) + "%" : "—"}`,
      `Net premium: ${a.net.type === "CREDIT" ? "Credit" : "Debit"} ${formatINR(Math.abs(a.net.net), { decimals: 0 })}`,
      `Margin (estimate): ${formatINR(a.margin.total, { decimals: 0 })}`,
      `Greeks: Δ ${a.netGreeks.delta.toFixed(1)} · Γ ${a.netGreeks.gamma.toFixed(3)} · Θ ₹${a.netGreeks.theta.toFixed(0)}/day · Vega ₹${a.netGreeks.vega.toFixed(0)}/pt`,
      "",
      "Option Hub by Mr. Chartist · Data for education and research. Not investment advice.",
    ];
    return lines.join("\n");
  };

  // ── Source badge ──
  const source = main.data?.source;
  // The header badge already says "Sample data" in this case, so the Payoff card does not repeat it (one source tag per page).
  const headerSaysSample = !replay && !main.isLoading && notLive;
  const hideSampleBadge = headerSaysSample && appSample;
  const sourceBadge = replay ? (
    <Badge variant="info" title={`As of ${formatDateIST(replay.at)} ${formatTimeIST(replay.at)}`}>
      As of {formatDateIST(replay.at)}
    </Badge>
  ) : main.isLoading ? (
    <Badge variant="neutral">Loading</Badge>
  ) : notLive ? (
    <Badge variant="warning" title={anySample ? main.data?.reason || "Live data unavailable" : "Spot is a reference value, not live"}>Sample data</Badge>
  ) : main.data?.stale || source === "cache" ? (
    <Badge variant="info">Cached</Badge>
  ) : main.data?.afterHours ? (
    <Badge variant="neutral">Closing prices</Badge>
  ) : main.data?.isLive ? (
    <Badge variant="bullish">Live</Badge>
  ) : (
    <Badge variant="neutral">Delayed</Badge>
  );

  const quickPicks = resolveCtx ? (
    <div className="flex flex-wrap justify-center gap-1.5">
      {QUICK_TEMPLATES.map((id) => {
        const t = getTemplate(id);
        if (!t) return null;
        return (
          <Button
            key={id}
            type="button"
            variant="outline"
            size="pill"
            onClick={() => {
              const resolved = resolveTemplate(t, resolveCtx);
              if (resolved.length) applyTemplate(t, resolved);
            }}
          >
            {t.name}
          </Button>
        );
      })}
    </div>
  ) : null;

  const shareSource: ShareSource = notLive ? "sample" : main.data?.isLive && !main.data?.stale ? "live" : "delayed";
  const skippedGroups = groupBySymbol(skipped);
  const sharedTime = shared?.pricedAt ? `${formatTimeIST(shared.pricedAt)}${istDateString(new Date(shared.pricedAt)) !== istDateString(now) ? `, ${formatDateIST(shared.pricedAt)}` : ""}` : null;

  const maxRisk = !analysis.unlimitedLoss && Number.isFinite(analysis.maxLoss) && analysis.maxLoss < 0 ? Math.abs(analysis.maxLoss) : null;

  const facts = (
    <>
      Spot <span className="font-semibold text-foreground">{spot > 0 ? formatStrike(Math.round(spot * 100) / 100) : "—"}</span> · Lot {lotSizeFor(symbol, expiry)} · IV {(atmIvDec * 100).toFixed(1)}%
    </>
  );
  const toolbar = (
    <>
      <BuilderToolbar
        phone={phone}
        symbol={symbol}
        onSymbol={changeSymbol}
        expiry={expiry}
        expiries={expiries}
        onExpiry={changeExpiry}
        now={now}
        facts={facts}
        priceMode={priceMode}
        onPriceMode={(v) => {
          setPriceMode(v);
          setLegs((prev) => prev.map((l) => (l.manual ? l : { ...l, requote: true })));
        }}
        autoRefresh={autoRefresh}
        onAutoRefresh={setAutoRefresh}
        refreshDisabled={!!replay}
        shortcuts={SHORTCUTS}
      />
      {incomingPins ? <SharedPinsDialog incoming={incomingPins} current={loadPins()} lotSizeFor={lotSizeFor} onAccept={acceptIncomingPins} onDecline={() => setIncomingPins(null)} /> : null}
    </>
  );

  const legTable = (
      <LegTable
        legs={legs}
        expiries={expiries}
        strikesFor={strikesFor}
        marketPriceFor={marketPriceFor}
        focusedId={focusedId}
        netPremium={analysis.net}
        templateName={name}
        onChange={changeLeg}
        onRemove={removeLeg}
        onFocus={setFocusedId}
        onAdd={() => addLeg()}
        onClear={() => {
          touch();
          setLegs([]);
          setName("");
          setTemplateId(null);
          setFocusedId(null);
        }}
        emptyState={quickPicks}
      />
  );

  // The page's actions. Desktop shows them in the header; phones as a labelled strip under the payoff.
  const templatesButton = (
    <Button type="button" size="sm" variant="outline" onClick={() => setLibraryOpen(true)}>
      <BookOpen className="text-[hsl(var(--tone-orange-ink))]" /> Templates
    </Button>
  );
  const wizardButton = (
    <Button type="button" size="sm" variant="outline" onClick={() => setWizardOpen(true)} title="Say where you think the price goes and get matching strategies">
      <Wand2 className="text-[hsl(var(--tone-purple-ink))]" /> By view
    </Button>
  );
  const replayControl = (
    <ReplayControl symbol={symbol} today={istDateString(clock)} legExpiries={legs.map((l) => l.expiry)} active={replay} onLoaded={enterReplay} onExit={exitReplay} labelled={phone} />
  );
  const shareMenu = (
    <SaveShareMenu
      legs={legs}
      symbol={symbol}
      name={name}
      summary={summary}
      chartRef={chartRef}
      onLoad={loadShare}
      onAddToPositions={addToPositions}
      source={shared?.source ?? (replay ? "delayed" : shareSource)}
      pricedAt={shared?.pricedAt ?? replay?.at.getTime()}
      spot={shared?.spot ?? spot}
      extraParams={workspace === "adjust" && legs.length ? { adj: encodeAdjustment(adjSpec) } : undefined}
      labelled={phone}
    />
  );
  const paperButton = (
    <Button
      type="button"
      size={phone ? "lg" : "sm"}
      className={phone ? "w-full" : undefined}
      onClick={openPaperTrade}
      disabled={!paperHref || !!replay}
      title={replay ? "Leave replay to paper trade at today's prices" : paperHref ? "Stage these option legs in Paper Trading" : "Add at least one enabled option leg (futures are not paper traded)"}
    >
      <FlaskConical /> Paper trade
    </Button>
  );
  const basketButton = (
    <Button
      type="button"
      size="sm"
      variant="outline"
      onClick={handleSaveAsBasket}
      disabled={!canSaveBasket || resolvingBasket || !!replay}
      aria-label="Save as basket"
      title={canSaveBasket ? "Resolve these legs against the live Dhan chain and save them as a basket (no order is placed)" : "Add enabled option legs on a single symbol to save a basket"}
    >
      {resolvingBasket ? <Loader2 className="animate-spin" aria-hidden /> : <PackagePlus className="text-[hsl(var(--tone-teal-ink))]" aria-hidden />} {phone ? "Basket" : "Save as basket"}
    </Button>
  );

  const badge = replay ? (
    phone ? undefined : <Badge variant="info">As of {formatDateIST(replay.at)}</Badge>
  ) : pricesAreSample && !headerSaysSample ? (
    <Badge variant="warning">Sample data</Badge>
  ) : shared ? (
    <Badge variant="info">Shared prices</Badge>
  ) : analysis.multiExpiry ? (
    <Badge variant="info">Calendar</Badge>
  ) : undefined;
  const legCount = analysis.active.length;
  const headline = (
    <StrategyHeadline
      a={analysis}
      name={name}
      symbol={symbol}
      spot={spot}
      action={phone && legCount > 0 ? paperButton : undefined}
      onPickTemplate={readOnly ? undefined : () => setLibraryOpen(true)}
      badge={
        <>
          {badge}
          {phone && !hideSampleBadge && !(badge && headerSaysSample) ? sourceBadge : null}
        </>
      }
      subtitle={
        <>
          {symbol} {spot > 0 ? formatStrike(Math.round(spot * 100) / 100) : "—"}
          {expiry ? ` · ${formatDateIST(analysis.frontExpiry || expiry).replace(/ \d{4}$/, "")}` : ""} · {legCount} leg{legCount === 1 ? "" : "s"}
        </>
      }
    />
  );

  const workspaceBar = (
          <div className="flex items-center justify-between gap-2">
            <Segmented size="md" ariaLabel="Workspace" value={workspace} options={WORKSPACES} onChange={openWorkspace} className="max-sm:min-w-0 max-sm:flex-1" itemClassName="max-sm:flex-1 max-sm:px-1 max-[359px]:text-[12px]" />
            <div className="flex items-center gap-2 max-sm:gap-1.5" role="group" aria-label="Edit history">
              <Button type="button" variant="outline" size="icon" onClick={undo} disabled={!canUndo(history) || readOnly} aria-label="Undo" title={`Undo (${UNDO_KEY})`}>
                <Undo2 />
              </Button>
              <Button type="button" variant="outline" size="icon" onClick={redo} disabled={!canRedo(history) || readOnly} aria-label="Redo" title={`Redo (${REDO_KEY})`}>
                <Redo2 />
              </Button>
            </div>
          </div>
  );

  const phoneActions = phone ? (
    <div className="space-y-3">
      {workspace === "build" ? null : paperButton}
      <Reveal label="More tools" icon={<IconTile icon={Wrench} tone="purple" />} hint="Change, adjust, compare, replay or share">
      {workspace === "build" ? workspaceBar : null}
      <div
        role="group"
        aria-label="Strategy actions"
        className="grid grid-cols-5 gap-1.5 [&_button]:h-[60px] [&_button]:w-full [&_button]:flex-col [&_button]:gap-1 [&_button]:rounded-[14px] [&_button]:border [&_button]:border-border [&_button]:bg-card [&_button]:px-0 [&_button]:text-[11.5px] [&_button]:leading-4 [&_svg]:!size-[18px]"
      >
        {templatesButton}
        {wizardButton}
        {replayControl}
        {shareMenu}
        {basketButton}
      </div>
      </Reveal>
    </div>
  ) : null;

  return (
    <div className="space-y-3 sm:space-y-4">
      {phone ? (
        <h1 className="sr-only">Strategy builder</h1>
      ) : (
        <PageHeader
          variant="compact"
          icon={Layers}
          title="Strategy builder"
          description="Build multi-leg option strategies from the live chain, then test them across price, time and IV."
          source={hideSampleBadge ? undefined : sourceBadge}
          actions={
            <>
              {templatesButton}
              {wizardButton}
              {replayControl}
              {shareMenu}
              {basketButton}
              {paperButton}
            </>
          }
        />
      )}

      {toolbar}

      {replay && <ReplayBanner data={replay} missing={replayMissing} onExit={exitReplay} />}

      {shared && (
        <div role="status" className="flex flex-col gap-2 rounded-[14px] border border-border bg-card px-3.5 py-2.5 text-body-sm sm:flex-row sm:items-center">
          <Eye className="hidden h-4 w-4 shrink-0 text-info sm:block" aria-hidden="true" />
          <div className="min-w-0 flex-1 leading-relaxed">
            <p className="font-semibold">
              Shared snapshot, read-only{" · "}
              <span className="font-num">{sharedTime ? `Priced at ${sharedTime}` : "Price time not recorded"}</span>
              {" · "}
              {shared.source ? SOURCE_TEXT[shared.source] : "source not recorded"}
            </p>
            <p className="text-muted-foreground">
              Entry premiums are frozen as shared{shared.spot ? <> (spot then <span className="font-num">{formatStrike(Math.round(shared.spot))}</span>)</> : null}. P&L and Greeks use today&apos;s market.
              {shared.source === "sample" && " These prices were sample data, not market quotes."}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button type="button" size="sm" onClick={openLive}>
              <Radio /> Open live
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={editCopy}>
              Edit a copy
            </Button>
          </div>
        </div>
      )}

      {spotIsReference && !main.isLoading && !shared && !replay && (
        <div role="status" className="flex items-center gap-2 rounded-[14px] border border-border bg-card px-3.5 py-2.5 text-body-sm">
          <Info className="h-4 w-4 shrink-0 text-info" aria-hidden="true" />
          <p className="min-w-0 flex-1 leading-relaxed">
            <span className="font-semibold">Spot is a reference value, not live.</span>{" "}
            <span className="text-muted-foreground">Neither the chain nor the index quote is available, so model prices use a stored spot for {symbol}.</span>
          </p>
        </div>
      )}

      {skippedGroups.length > 0 && (
        <div role="note" className="flex flex-col gap-2 rounded-[14px] border border-border bg-card px-3.5 py-2.5 text-body-sm sm:flex-row sm:items-center">
          <AlertTriangle className="hidden h-4 w-4 shrink-0 text-warning sm:block" aria-hidden="true" />
          <div className="min-w-0 flex-1 leading-relaxed">
            <p className="font-semibold">
              {skipped.length} basket leg{skipped.length === 1 ? "" : "s"} on {skippedGroups.map((g) => g.symbol).join(", ")} {skipped.length === 1 ? "was" : "were"} not loaded.
            </p>
            <p className="text-muted-foreground">A strategy uses one underlying. Switch to build the other one; the legs here are kept in this list.</p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {skippedGroups.slice(0, 3).map((g) => (
              <Button key={g.symbol} type="button" size="sm" variant="outline" onClick={() => swapToSkipped(g.symbol)}>
                Build {g.symbol} ({g.legs.length})
              </Button>
            ))}
            <Button type="button" size="icon" variant="ghost" aria-label="Dismiss skipped legs notice" onClick={() => setSkipped([])}>
              <X />
            </Button>
          </div>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-12 [&>*]:min-w-0">
        <fieldset disabled={readOnly} aria-label={readOnly ? "Strategy legs (read-only shared snapshot)" : undefined} className="min-w-0 space-y-4 lg:col-span-5 xl:col-span-4">
          {/* Phones: the legs sit below the payoff, so their pickers are built as you scroll to them. */}
          {phone && legs.length > 0 ? (
            <DeferUntilVisible fallback={<div aria-hidden="true" className="rounded-[20px] border border-border" style={{ height: 118 + legs.length * 142 }} />}>{legTable}</DeferUntilVisible>
          ) : (
            legTable
          )}
          <Reveal label="Add legs from the option chain" icon={<IconTile icon={ListPlus} tone="blue" />} hint="Tap B to buy or S to sell a strike" off={legs.length === 0}>
          <DeferUntilVisible rootMargin="300px" fallback={<div aria-hidden="true" className="h-[470px] rounded-[20px] border border-border" />}>
          <MiniChainPicker
            chain={mainChain}
            spot={spot}
            expiry={expiry}
            priceMode={priceMode}
            loading={main.isLoading}
            usedStrikes={usedStrikes}
            disabledReason={atLegLimit ? `Leg limit reached (${MAX_LEGS}). Remove a leg to add another.` : undefined}
            onAdd={(o) => addLeg(o)}
          />
          </DeferUntilVisible>
          </Reveal>
        </fieldset>
        <div className="order-first min-w-0 space-y-4 lg:order-none lg:col-span-7 xl:col-span-8">
          {/* Phones keep these under "More tools" until one is in use. */}
          {!phone || workspace !== "build" ? workspaceBar : null}
          <Suspense fallback={<div role="status" aria-label="Loading" className="h-[640px] rounded-[20px] border border-border" />}>
          {workspace === "adjust" ? (
            <AdjustPanel
              legs={legs}
              ctx={adjustCtx}
              metricsInput={metricsInput}
              spec={adjSpec}
              onSpecChange={setAdjSpec}
              onApply={applyAdjustmentResult}
              onDiscard={() => setWorkspace("build")}
            />
          ) : workspace === "compare" ? (
            <ComparePanel
              key={pinsVersion}
              symbol={symbol}
              currentName={name}
              currentLegs={legs}
              resolveCtx={resolveCtx}
              today={istDateString(now)}
              spot={spot}
              now={now}
              r={r}
              q={q}
              lotSizeFor={lotSizeFor}
              metricsFor={metricsFor}
              onOpen={openPinned}
            />
          ) : (
            <>
              <PayoffChart
                legs={analysis.active}
                spot={spot}
                now={now}
                r={r}
                q={q}
                timeline={timeline}
                targetIndex={targetIdx}
                onTargetIndex={setTargetIdx}
                ivShift={ivShift}
                onIvShift={setIvShift}
                atmIv={atmIvDec}
                breakevens={analysis.breakevens}
                multiExpiry={analysis.multiExpiry}
                frontAt={analysis.frontAt}
                frontExpiry={analysis.frontExpiry || expiry}
                chartRef={chartRef}
                headline={headline}
              />
              {phoneActions}
              <SectionToggle section="builder-stats" defaultOpen={wide} noun="more numbers" className="h-8" />
              <SectionRegion section="builder-stats" defaultOpen={wide} label="Strategy stats">
                <StatsPanel a={analysis} p50={p50} spot={spot} roundTrip={roundTrip} chargesPlan={broker?.name} />
              </SectionRegion>
            </>
          )}
          </Suspense>
          {workspace !== "build" ? phoneActions : null}
        </div>
      </div>

      {!bannerHidden && (
        <div role="note" className="flex items-start gap-2 rounded-[14px] border border-border bg-card px-3.5 py-2.5 text-body-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <p className="flex-1 leading-relaxed">
            <span className="font-semibold">9 out of 10 individual F&O traders lost money</span> between FY22 and FY24, according to a{" "}
            <a href={SEBI_STUDY_URL} target="_blank" rel="noopener noreferrer" className="font-medium text-primary-ink underline underline-offset-2">
              SEBI study
            </a>
            . Size positions so a full loss is affordable.
          </p>
          <button
            type="button"
            onClick={() => {
              setBannerHidden(true);
              writeStore(BANNER_KEY, "1");
            }}
            className="rounded-chip p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:shadow-focus [@media(pointer:coarse)]:p-[15px]"
            aria-label="Dismiss risk notice"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <Reveal label="Profit on other dates" icon={<IconTile icon={CalendarIcon} tone="orange" />} hint="A table of prices against days left">
      <DeferUntilVisible rootMargin="300px" fallback={<div aria-hidden="true" className="h-[760px] rounded-[20px] border border-border sm:h-[640px]" />}>
      <PnlHeatTable
        legs={analysis.active}
        symbol={symbol}
        spot={spot}
        now={now}
        r={r}
        q={q}
        ivShift={ivShift}
        frontExpiry={analysis.frontExpiry || expiry}
        T={analysis.T}
        atmIv={atmIvDec}
        strikes={strikesFor(analysis.frontExpiry || expiry)}
        maxRisk={maxRisk}
        margin={analysis.margin.total}
      />
      </DeferUntilVisible>
      </Reveal>

      <Reveal label="Greeks and charges" icon={<IconTile icon={Sigma} tone="teal" />} hint="Risk per point, and what the trade costs">
      <DeferUntilVisible rootMargin="300px" fallback={<div aria-hidden="true" className="h-[900px] rounded-[20px] border border-border lg:h-[440px]" />}>
      <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        {greeksCard}
        <ChargesBreakdown
          charges={analysis.charges}
          brokerId={brokerId}
          onBrokerId={setBrokerId}
          roundTrip={roundTrip}
          onRoundTrip={setRoundTrip}
          orders={analysis.active.length * (roundTrip ? 2 : 1)}
          hasLongOptions={analysis.active.some((l) => l.side === "BUY" && l.type !== "FUT")}
        />
      </div>
      </DeferUntilVisible>
      </Reveal>

      <TemplateLibrary open={libraryOpen} onOpenChange={setLibraryOpen} ctx={resolveCtx} onPick={applyTemplate} />
      <AlertDialog open={confirmSampleOpen} onOpenChange={setConfirmSampleOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>These prices are sample data</AlertDialogTitle>
            <AlertDialogDescription>
              Live quotes were unavailable, so the entry premiums here are sample values, not prices you could trade at. Positions is for real trades. Paper Trading is the safer place to practise this strategy.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:gap-0">
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setConfirmSampleOpen(false);
                commitToPositions();
              }}
            >
              Add anyway (tagged sample)
            </Button>
            <Button
              type="button"
              onClick={() => {
                setConfirmSampleOpen(false);
                openPaperTrade();
              }}
              disabled={!paperHref}
            >
              <FlaskConical /> Paper trade instead
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <StrategyWizard open={wizardOpen} onOpenChange={setWizardOpen} ctx={resolveCtx} timeline={wizardTimeline} broker={broker} onPick={applyTemplate} />

      <footer className="hairline-t space-y-1 pt-3 text-body-sm text-muted-foreground">
        <Disclosure section="builder-method" summary="How these numbers are worked out" bodyClassName="text-body-sm">
          <p>{methodNote}</p>
        </Disclosure>
        <p className="font-medium">Data for education and research. Not investment advice.</p>
      </footer>
      <SaveBasketDialog
        preview={basketPreview}
        defaultName={name || "Untitled basket"}
        busy={savingBasket}
        onConfirm={handleConfirmSaveBasket}
        onCancel={() => setBasketPreview(null)}
      />
    </div>
  );
}
