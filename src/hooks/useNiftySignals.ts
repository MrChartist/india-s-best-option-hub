/**
 * Live & Replay hook for the NIFTY Options 5m Signal Engine (CALL.afl logic).
 *
 * Fetches:
 *  - NIFTY 5m index candles (Upstox -> Yahoo fallback) for 09:15-09:20 close (CE Floor, PE Ceil, ATM).
 *  - India VIX via useAllIndices for dynamic ATR/VIX Target multiplier.
 *  - Live NIFTY option chain (Upstox primary -> NSE fallback) for token resolution, LTP, and OI.
 *  - 5m option candles (Upstox historical + intraday) across the 5-strike synthetic-futures basket
 *    plus CE_STRIKE_TODAY and PE_STRIKE_TODAY.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { encodeCredsHeader, proxyFetchJSON, shouldTryProxy } from "@/lib/api/proxyClient";
import { getActiveBroker } from "@/lib/brokerConfig";
import { parseColumnarCandles } from "@/hooks/useChartData";
import { useAllIndices, useLiveOptionChain } from "@/hooks/useMarketData";
import { addCalendarDays, nowIST } from "@/lib/options";
import type { OptionData } from "@/lib/mockData";
import type { ColumnarCandlesDTO } from "@/lib/types/market";
import {
  buildSimulatedSession,
  computeAtr,
  computeBacktestStats,
  computeBasketSummary,
  computeDailyLevels,
  computeSessionVwap,
  computeSuperTrend,
  DEFAULT_SIGNAL_CONFIG,
  evaluateSignals,
  extractSessionDates,
  find0915Close,
  findNiftyAutoStrikes,
  getOiStrikeBand,
  scanIntradayTrades,
  toIstParts,
  type ActiveTradeState,
  type AutoStrikeSelection,
  type BacktestStats,
  type BaseOiMap,
  type BasketCandlesByStrike,
  type BasketSummary,
  type IntradayTradeEvent,
  type OptionCandle,
  type ReplayScenario,
  type SideEvaluation,
  type SignalConfig,
  type SignalTimeframe,
} from "@/lib/signals/niftySignalEngine";

export type SignalMode = "live" | ReplayScenario;

const BASE_OI_STORAGE_KEY = "mc_nifty_signals_base_oi_v4";
const CONFIG_STORAGE_KEY = "mc_nifty_signals_config_v4";

interface StoredBaseOi {
  date: string;
  expiry: string;
  centerStrike: number;
  strikeInterval: number;
  strikesEachSide: number;
  exclude50: boolean;
  capturedAt: number;
  captureSource: "09:15-candles" | "snapshot";
  baseOi: BaseOiMap;
}

function loadStoredBaseOi(
  date: string,
  expiry: string,
  centerStrike: number,
  strikeInterval: number,
  strikesEachSide: number,
  exclude50: boolean,
): StoredBaseOi | null {
  try {
    const raw = localStorage.getItem(BASE_OI_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredBaseOi>;
    if (
      parsed.date === date &&
      parsed.expiry === expiry &&
      parsed.centerStrike === centerStrike &&
      parsed.strikeInterval === strikeInterval &&
      parsed.strikesEachSide === strikesEachSide &&
      parsed.exclude50 === exclude50 &&
      parsed.baseOi &&
      typeof parsed.baseOi === "object"
    ) {
      return parsed as StoredBaseOi;
    }
    return null;
  } catch {
    return null;
  }
}

function saveStoredBaseOi(entry: StoredBaseOi): void {
  try {
    localStorage.setItem(BASE_OI_STORAGE_KEY, JSON.stringify(entry));
  } catch {
    /* ignore storage quota errors */
  }
}

export function loadSignalConfig(): SignalConfig {
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return DEFAULT_SIGNAL_CONFIG;
    const parsed = JSON.parse(raw) as Partial<SignalConfig>;
    return {
      ...DEFAULT_SIGNAL_CONFIG,
      ...parsed,
      enabledConditions: {
        ...DEFAULT_SIGNAL_CONFIG.enabledConditions,
        ...(parsed.enabledConditions ?? {}),
      },
    };
  } catch {
    return DEFAULT_SIGNAL_CONFIG;
  }
}

export function saveSignalConfig(cfg: SignalConfig): void {
  try {
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    /* ignore */
  }
}

async function fetchUpstoxCandles(
  token: string,
  exchange: "NSE" | "NFO",
  interval: SignalTimeframe,
  fromIso: string,
  toIso: string,
): Promise<OptionCandle[]> {
  const active = getActiveBroker();
  const values = active?.brokerId === "upstox" ? active.values : undefined;
  const headers: Record<string, string> = {};
  if (values && Object.keys(values).length > 0) {
    headers["x-broker-credentials"] = encodeCredsHeader(values);
  }
  const json = await proxyFetchJSON<{ status?: string; data?: OptionCandle[] }>(
    "/api/broker-proxy",
    {
      broker: "upstox",
      endpoint: "historical",
      token,
      exchange,
      interval,
      from: fromIso,
      to: toIso,
    },
    { withDhan: false, headers, timeoutMs: 20000 },
  );
  const rows = Array.isArray(json?.data) ? json.data : [];
  return rows
    .filter((c) => c && Number.isFinite(c.time) && Number.isFinite(c.close))
    .map((c) => ({
      time: Number(c.time),
      open: Number(c.open) || Number(c.close),
      high: Number(c.high) || Number(c.close),
      low: Number(c.low) || Number(c.close),
      close: Number(c.close),
      volume: Number(c.volume) || 0,
      ...(Number.isFinite(Number(c.oi)) && Number(c.oi) > 0 ? { oi: Number(c.oi) } : {}),
    }))
    .sort((a, b) => a.time - b.time);
}

async function fetchNiftyIndex5m(todayIst: string): Promise<{ candles: OptionCandle[]; source: "upstox" | "yahoo" | "none" }> {
  if (!shouldTryProxy()) return { candles: [], source: "none" };
  const fromIso = addCalendarDays(todayIst, -10);
  const active = getActiveBroker();
  if (active?.brokerId === "upstox" && active.values.accessToken) {
    try {
      const candles = await fetchUpstoxCandles("NSE_INDEX|Nifty 50", "NSE", "5m", fromIso, todayIst);
      if (candles.length > 0) return { candles, source: "upstox" };
    } catch {
      /* fall through to Yahoo 5m */
    }
  }
  try {
    const json = await proxyFetchJSON<{ data?: ColumnarCandlesDTO } & ColumnarCandlesDTO>(
      "/api/yahoo-chart",
      { symbol: "NIFTY", interval: "5", fromDate: fromIso, toDate: todayIst },
      { withDhan: false },
    );
    const candles = parseColumnarCandles(json?.data || json);
    if (candles.length > 0) return { candles, source: "yahoo" };
  } catch {
    /* offline */
  }
  return { candles: [], source: "none" };
}

type ChainRowWithTokens = OptionData & { ce: { securityId?: string }; pe: { securityId?: string } };

export interface UseNiftySignalsResult {
  mode: SignalMode;
  setMode: (m: SignalMode) => void;
  sessionDateIst: string;
  selectedDate: string;
  setSelectedDate: (d: string) => void;
  availableDates: string[];
  expiry: string;
  setExpiry: (e: string) => void;
  expiries: ReturnType<typeof useLiveOptionChain>["data"] extends infer D
    ? D extends { expiries: infer E } ? E : never
    : never;
  vix: number | null;
  strikeInfo: AutoStrikeSelection;
  manualCenter: number | null;
  setManualCenter: (s: number | null) => void;
  evalCeStrike: number;
  evalPeStrike: number;
  selectedStrikeOverride: number | null;
  setSelectedStrikeOverride: (s: number | null) => void;
  basketStrikes: number[];
  basketSummary: BasketSummary;
  baseMeta: { capturedAt: number | null; source: string; busy: boolean };
  recaptureBase: () => Promise<void>;
  callEval: SideEvaluation;
  putEval: SideEvaluation;
  activeCallTrade: ActiveTradeState | null;
  activePutTrade: ActiveTradeState | null;
  timeline: IntradayTradeEvent[];
  backtestStats: BacktestStats;
  ceCandles: OptionCandle[];
  peCandles: OptionCandle[];
  /** Live/replay premium (LTP) of the opposite leg on the same strike for Option Sell mode */
  ceSellLtp: number | null;
  peSellLtp: number | null;
  /** Slide & Play Time Replay state */
  sessionBarTimes: number[];
  replayCursorIdx: number | null;
  setReplayCursorIdx: (idx: number | null) => void;
  effectiveBarIdx: number;
  currentBarTimeIst: string | null;
  isReplaying: boolean;
  isHistoricalDate: boolean;
  resolveSecurityId: (strike: number, side: "CE" | "PE") => string | undefined;
  resolveQuoteLtp: (strike: number, side: "CE" | "PE") => number | null;
  isPlaying: boolean;
  togglePlay: () => void;
  stepReplay: (delta: number) => void;
  resetReplayStart: () => void;
  exitReplay: () => void;
  playbackSpeedMs: number;
  setPlaybackSpeedMs: (ms: number) => void;
  config: SignalConfig;
  setConfig: (c: SignalConfig) => void;
  isLoading: boolean;
  isFetching: boolean;
  chainSource: string;
  candleSource: string;
  refreshAll: () => void;
}

export function useNiftySignals(): UseNiftySignalsResult {
  const queryClient = useQueryClient();
  const [mode, setModeState] = useState<SignalMode>("live");
  const [selectedDate, setSelectedDateState] = useState<string>("");
  const [selectedExpiry, setSelectedExpiry] = useState<string>("");
  const [manualCenter, setManualCenter] = useState<number | null>(null);
  const [selectedStrikeOverride, setSelectedStrikeOverride] = useState<number | null>(null);
  const [config, setConfigState] = useState<SignalConfig>(loadSignalConfig);
  const [storedBase, setStoredBase] = useState<StoredBaseOi | null>(null);
  const [capturingBase, setCapturingBase] = useState(false);
  const [replayCursorIdx, setReplayCursorIdxState] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeedMs, setPlaybackSpeedMs] = useState<number>(800);
  const autoAttemptedRef = useRef<string>("");

  const setMode = useCallback((m: SignalMode) => {
    setIsPlaying(false);
    setReplayCursorIdxState(null);
    setModeState(m);
  }, []);

  const setSelectedDate = useCallback((d: string) => {
    setIsPlaying(false);
    setReplayCursorIdxState(null);
    setSelectedDateState(d);
  }, []);

  const setConfig = useCallback((next: SignalConfig) => {
    setConfigState((prev) => {
      if (prev.timeframe !== next.timeframe) {
        setIsPlaying(false);
        setReplayCursorIdxState(null);
      }
      return next;
    });
    saveSignalConfig(next);
  }, []);

  const istNow = nowIST();
  const todayIst = istNow.date;
  const past0920 = istNow.hh > 9 || (istNow.hh === 9 && istNow.mm >= 20);

  // 1. Live NIFTY Option Chain & India VIX
  const chainQuery = useLiveOptionChain("NIFTY", selectedExpiry || undefined);
  const indicesQuery = useAllIndices();
  const chainData = chainQuery.data;
  const activeExpiry = selectedExpiry || chainData?.expiry || "";
  const liveChain: ChainRowWithTokens[] = useMemo(
    () => (chainData?.chain ?? []) as ChainRowWithTokens[],
    [chainData?.chain],
  );
  const expiries = chainData?.expiries ?? [];

  // 2. NIFTY Index 5m candles (09:15-09:20 candle close -> Floor CE, Ceil PE, Raw ATM)
  const index5mQuery = useQuery({
    queryKey: ["nifty-signals-index-5m", todayIst],
    queryFn: () => fetchNiftyIndex5m(todayIst),
    enabled: mode === "live",
    refetchInterval: mode === "live" && replayCursorIdx === null && !selectedDate ? 30_000 : false,
    staleTime: 15_000,
  });

  // Simulation replay data
  const simData = useMemo(() => {
    if (mode === "live") return null;
    return buildSimulatedSession(mode, todayIst, config.timeframe);
  }, [mode, todayIst, config.timeframe]);

  const availableDates = useMemo(() => {
    if (simData) return [todayIst];
    const dates = extractSessionDates(index5mQuery.data?.candles ?? []);
    const ordered = dates.includes(todayIst) ? dates : [todayIst, ...dates];
    return ordered.slice(0, 7);
  }, [simData, index5mQuery.data, todayIst]);

  const sessionDateIst = useMemo(() => {
    if (simData) return todayIst;
    if (selectedDate && availableDates.includes(selectedDate)) return selectedDate;
    // If today has index candles or it's live market morning, stay on today; otherwise let user pick past dates
    const fetchedDates = extractSessionDates(index5mQuery.data?.candles ?? []);
    if (fetchedDates.includes(todayIst) || fetchedDates.length === 0) return todayIst;
    return selectedDate || todayIst;
  }, [simData, selectedDate, availableDates, index5mQuery.data, todayIst]);

  const isHistoricalDate = mode === "live" && sessionDateIst !== todayIst;

  const vix = useMemo(() => {
    if (simData) return simData.vix;
    const raw = indicesQuery.data?.vix?.value;
    return raw && Number.isFinite(raw) && raw > 0 ? raw : null;
  }, [simData, indicesQuery.data]);

  // Preliminary strikes before resolving 09:15 synthetic basis (PC5_B1 = CE_0915 - PE_0915)
  const prelimStrikeInfo = useMemo(
    () =>
      findNiftyAutoStrikes(
        simData ? simData.indexCandles : (index5mQuery.data?.candles ?? []),
        sessionDateIst,
        simData ? simData.indexCandles[0]?.close ?? 0 : (chainData?.spotPrice ?? 0),
        config.strikeInterval,
      ),
    [simData, index5mQuery.data, sessionDateIst, chainData?.spotPrice, config.strikeInterval],
  );

  const chainByStrike = useMemo(() => {
    const map = new Map<number, ChainRowWithTokens>();
    for (const r of liveChain) map.set(r.strikePrice, r);
    return map;
  }, [liveChain]);

  // 2b. Fetch raw ATM CE & PE today's 5m candles to get exact 09:15 close for synthetic basis (PC5_CSTRIKE)
  const rawAtmRow = chainByStrike.get(prelimStrikeInfo.rawAtmStrike);
  const rawAtmCeToken = rawAtmRow?.ce?.securityId || "";
  const rawAtmPeToken = rawAtmRow?.pe?.securityId || "";

  const atmBasisQuery = useQuery({
    queryKey: ["nifty-signals-atm-basis", sessionDateIst, prelimStrikeInfo.rawAtmStrike, rawAtmCeToken, rawAtmPeToken],
    queryFn: async () => {
      const active = getActiveBroker();
      if (active?.brokerId !== "upstox" || !active.values.accessToken || !rawAtmCeToken || !rawAtmPeToken) {
        return { ce0915: null as number | null, pe0915: null as number | null };
      }
      const fromIso = addCalendarDays(sessionDateIst, -1);
      const [ceRes, peRes] = await Promise.allSettled([
        fetchUpstoxCandles(rawAtmCeToken, "NFO", "5m", fromIso, sessionDateIst),
        fetchUpstoxCandles(rawAtmPeToken, "NFO", "5m", fromIso, sessionDateIst),
      ]);
      const ce0915 = ceRes.status === "fulfilled" ? find0915Close(ceRes.value, sessionDateIst) : null;
      const pe0915 = peRes.status === "fulfilled" ? find0915Close(peRes.value, sessionDateIst) : null;
      return { ce0915, pe0915 };
    },
    enabled: mode === "live" && !!rawAtmCeToken && !!rawAtmPeToken,
    staleTime: 60_000,
  });

  // Final Auto Strike Selection (with synthetic basis PC5_CSTRIKE)
  const strikeInfo: AutoStrikeSelection = useMemo(() => {
    const ce0915 = simData
      ? find0915Close(simData.candlesByStrike[simData.centerStrike]?.ce ?? [], sessionDateIst)
      : (atmBasisQuery.data?.ce0915 ?? null);
    const pe0915 = simData
      ? find0915Close(simData.candlesByStrike[simData.centerStrike]?.pe ?? [], sessionDateIst)
      : (atmBasisQuery.data?.pe0915 ?? null);

    const auto = findNiftyAutoStrikes(
      simData ? simData.indexCandles : (index5mQuery.data?.candles ?? []),
      sessionDateIst,
      simData ? simData.indexCandles[0]?.close ?? 0 : (chainData?.spotPrice ?? 0),
      config.strikeInterval,
      ce0915,
      pe0915,
    );

    if (manualCenter && manualCenter > 0) {
      return { ...auto, centerStrike: manualCenter, source: "manual" };
    }
    return auto;
  }, [simData, atmBasisQuery.data, index5mQuery.data, sessionDateIst, chainData?.spotPrice, config.strikeInterval, manualCenter]);

  const basketStrikes = useMemo(
    () =>
      getOiStrikeBand(
        strikeInfo.centerStrike,
        config.strikesEachSide,
        config.exclude50StrikesInOi,
        config.strikeInterval,
      ),
    [strikeInfo.centerStrike, config.strikesEachSide, config.exclude50StrikesInOi, config.strikeInterval],
  );

  // Evaluated CE Strike & PE Strike (auto AFL Floor/Ceil by default, or user click override)
  const evalCeStrike = selectedStrikeOverride ?? (strikeInfo.ceStrike || strikeInfo.centerStrike);
  const evalPeStrike = selectedStrikeOverride ?? (strikeInfo.peStrike || strikeInfo.centerStrike);

  // Strikes needing 5m historical + intraday candles (5-strike basket + evalCeStrike + evalPeStrike + paired PUT S/R CE)
  const pairedSrCallStrike =
    selectedStrikeOverride ??
    (strikeInfo.putSrCallStrike || Math.max(0, evalPeStrike - config.strikeInterval));

  const strikesToFetch = useMemo(() => {
    const set = new Set<number>(basketStrikes);
    if (evalCeStrike > 0) set.add(evalCeStrike);
    if (evalPeStrike > 0) set.add(evalPeStrike);
    if (pairedSrCallStrike > 0) set.add(pairedSrCallStrike);
    return [...set].sort((a, b) => a - b);
  }, [basketStrikes, evalCeStrike, evalPeStrike, pairedSrCallStrike]);

  // 3. Load persisted 09:15/09:20 Base OI & Base Prices for today only (historical dates use 09:15 candles directly)
  useEffect(() => {
    if (mode !== "live" || isHistoricalDate || !activeExpiry || !(strikeInfo.centerStrike > 0)) {
      if (isHistoricalDate) setStoredBase(null);
      return;
    }
    setStoredBase(
      loadStoredBaseOi(
        sessionDateIst,
        activeExpiry,
        strikeInfo.centerStrike,
        config.strikeInterval,
        config.strikesEachSide,
        config.exclude50StrikesInOi,
      ),
    );
  }, [mode, isHistoricalDate, sessionDateIst, activeExpiry, strikeInfo.centerStrike, config.strikeInterval, config.strikesEachSide, config.exclude50StrikesInOi]);

  // 4. Fetch Option Candles across the 5-strike basket + eval strikes (covers up to 1 week / ~7 trading sessions)
  const tokenKey = useMemo(
    () =>
      strikesToFetch
        .map((s) => {
          const r = chainByStrike.get(s);
          return `${s}:${r?.ce?.securityId ?? ""}:${r?.pe?.securityId ?? ""}`;
        })
        .join("|"),
    [strikesToFetch, chainByStrike],
  );

  const fetchBasketAtInterval = useCallback(
    async (interval: SignalTimeframe): Promise<{ byStrike: BasketCandlesByStrike; source: string }> => {
      const fromIso = addCalendarDays(todayIst, -10);
      const active = getActiveBroker();
      if (active?.brokerId !== "upstox" || !active.values.accessToken) {
        return { byStrike: {}, source: "none" };
      }

      const byStrike: BasketCandlesByStrike = {};
      let hits = 0;

      // Batch in chunks of 4 strikes to stay comfortably below Upstox burst limits
      for (let i = 0; i < strikesToFetch.length; i += 4) {
        const chunk = strikesToFetch.slice(i, i + 4);
        const results = await Promise.all(
          chunk.map(async (strike) => {
            const row = chainByStrike.get(strike);
            const ceTok = row?.ce?.securityId || "";
            const peTok = row?.pe?.securityId || "";
            const [ceRes, peRes] = await Promise.allSettled([
              ceTok ? fetchUpstoxCandles(ceTok, "NFO", interval, fromIso, todayIst) : Promise.resolve([]),
              peTok ? fetchUpstoxCandles(peTok, "NFO", interval, fromIso, todayIst) : Promise.resolve([]),
            ]);
            const ce = ceRes.status === "fulfilled" ? ceRes.value : [];
            const pe = peRes.status === "fulfilled" ? peRes.value : [];
            if (ce.length > 0 || pe.length > 0) hits += 1;
            return { strike, ce, pe };
          }),
        );
        for (const r of results) {
          byStrike[r.strike] = { ce: r.ce, pe: r.pe };
        }
      }

      return { byStrike, source: hits > 0 ? "upstox" : "none" };
    },
    [todayIst, strikesToFetch, chainByStrike],
  );

  const basketCandlesQuery = useQuery({
    queryKey: ["nifty-signals-basket-tf", config.timeframe, todayIst, tokenKey],
    queryFn: () => fetchBasketAtInterval(config.timeframe),
    enabled: mode === "live" && strikesToFetch.length > 0 && liveChain.length > 0,
    refetchInterval: mode === "live" && replayCursorIdx === null && !isHistoricalDate ? 20_000 : false,
    staleTime: 12_000,
  });

  // Always keep 5-minute base data (first 5m candle 09:15-09:20) loaded when running on 1m or 3m
  const basket5mBaseQuery = useQuery({
    queryKey: ["nifty-signals-basket-5m-base", todayIst, tokenKey],
    queryFn: () => fetchBasketAtInterval("5m"),
    enabled: mode === "live" && config.timeframe !== "5m" && strikesToFetch.length > 0 && liveChain.length > 0,
    staleTime: 60_000,
  });

  const candlesByStrike: BasketCandlesByStrike = simData
    ? simData.candlesByStrike
    : (basketCandlesQuery.data?.byStrike ?? {});

  const baseCandlesByStrike: BasketCandlesByStrike = simData
    ? simData.baseCandlesByStrike
    : config.timeframe === "5m"
      ? (basketCandlesQuery.data?.byStrike ?? {})
      : (basket5mBaseQuery.data?.byStrike ?? {});

  // Capture/persist 09:15 baseline snapshot as fallback if intraday candles don't return full day
  const captureBase = useCallback(
    async (force = false) => {
      if (mode !== "live" || !activeExpiry || basketStrikes.length === 0 || liveChain.length === 0) return;
      const existing = !force
        ? loadStoredBaseOi(
            sessionDateIst,
            activeExpiry,
            strikeInfo.centerStrike,
            config.strikeInterval,
            config.strikesEachSide,
            config.exclude50StrikesInOi,
          )
        : null;
      if (existing) {
        setStoredBase(existing);
        return;
      }

      setCapturingBase(true);
      try {
        const baseOi: BaseOiMap = {};
        let candleHits = 0;

        for (const s of basketStrikes) {
          const opt = chainByStrike.get(s);
          // Always extract baseline price & OI from the 5-minute 09:15-09:20 candle set
          const candleSet = baseCandlesByStrike[s] ?? candlesByStrike[s];
          const ce0915 = candleSet ? find0915Close(candleSet.ce, sessionDateIst) : null;
          const pe0915 = candleSet ? find0915Close(candleSet.pe, sessionDateIst) : null;
          const ceDay0915 = candleSet?.ce.find(
            (c) => toIstParts(c.time).date === sessionDateIst && (c.oi ?? 0) > 0,
          );
          const peDay0915 = candleSet?.pe.find(
            (c) => toIstParts(c.time).date === sessionDateIst && (c.oi ?? 0) > 0,
          );

          if ((ce0915 && ce0915 > 0) || (pe0915 && pe0915 > 0)) candleHits += 1;

          baseOi[s] = {
            ceBaseOi: !force && ceDay0915?.oi ? ceDay0915.oi : (opt?.ce.oi ?? 0),
            peBaseOi: !force && peDay0915?.oi ? peDay0915.oi : (opt?.pe.oi ?? 0),
            ceBasePrice: ce0915 && ce0915 > 0 ? ce0915 : (opt?.ce.ltp ?? 0),
            peBasePrice: pe0915 && pe0915 > 0 ? pe0915 : (opt?.pe.ltp ?? 0),
          };
        }

        const entry: StoredBaseOi = {
          date: sessionDateIst,
          expiry: activeExpiry,
          centerStrike: strikeInfo.centerStrike,
          strikeInterval: config.strikeInterval,
          strikesEachSide: config.strikesEachSide,
          exclude50: config.exclude50StrikesInOi,
          capturedAt: Date.now(),
          captureSource: !force && candleHits > 0 ? "09:15-candles" : "snapshot",
          baseOi,
        };
        saveStoredBaseOi(entry);
        setStoredBase(entry);
      } finally {
        setCapturingBase(false);
      }
    },
    [
      mode,
      activeExpiry,
      basketStrikes,
      liveChain.length,
      sessionDateIst,
      strikeInfo.centerStrike,
      config.strikeInterval,
      config.strikesEachSide,
      config.exclude50StrikesInOi,
      chainByStrike,
      baseCandlesByStrike,
      candlesByStrike,
    ],
  );

  useEffect(() => {
    if (
      mode !== "live" ||
      isHistoricalDate ||
      !past0920 ||
      !activeExpiry ||
      !(strikeInfo.centerStrike > 0) ||
      liveChain.length === 0 ||
      basketCandlesQuery.isFetching
    ) {
      return;
    }
    if (storedBase) return;
    const key = `${sessionDateIst}:${activeExpiry}:${strikeInfo.centerStrike}:${config.strikeInterval}`;
    if (autoAttemptedRef.current === key) return;
    autoAttemptedRef.current = key;
    void captureBase(false);
  }, [
    mode,
    isHistoricalDate,
    past0920,
    activeExpiry,
    strikeInfo.centerStrike,
    liveChain.length,
    basketCandlesQuery.isFetching,
    storedBase,
    sessionDateIst,
    config.strikeInterval,
    captureBase,
  ]);

  // 5. Slide & Play Time Replay timeline + Point-in-Time cutoff
  const rawCeCandles = useMemo(() => candlesByStrike[evalCeStrike]?.ce ?? [], [candlesByStrike, evalCeStrike]);
  const rawPeCandles = useMemo(() => candlesByStrike[evalPeStrike]?.pe ?? [], [candlesByStrike, evalPeStrike]);
  const rawPairedCallCandles = useMemo(
    () => candlesByStrike[pairedSrCallStrike]?.ce ?? rawCeCandles,
    [candlesByStrike, pairedSrCallStrike, rawCeCandles],
  );
  const rawCeStrikePeCandles = useMemo(() => candlesByStrike[evalCeStrike]?.pe ?? [], [candlesByStrike, evalCeStrike]);
  const rawPeStrikeCeCandles = useMemo(() => candlesByStrike[evalPeStrike]?.ce ?? [], [candlesByStrike, evalPeStrike]);

  const sessionBarTimes = useMemo(() => {
    const times = new Set<number>();
    for (const c of rawCeCandles) if (toIstParts(c.time).date === sessionDateIst) times.add(c.time);
    for (const p of rawPeCandles) if (toIstParts(p.time).date === sessionDateIst) times.add(p.time);
    return [...times].sort((a, b) => a - b);
  }, [rawCeCandles, rawPeCandles, sessionDateIst]);

  const effectiveBarIdx = useMemo(() => {
    if (sessionBarTimes.length === 0) return -1;
    if (replayCursorIdx === null) return sessionBarTimes.length - 1;
    return Math.max(0, Math.min(replayCursorIdx, sessionBarTimes.length - 1));
  }, [sessionBarTimes, replayCursorIdx]);

  const cursorTime =
    replayCursorIdx !== null && effectiveBarIdx >= 0 ? sessionBarTimes[effectiveBarIdx] : undefined;
  const currentBarTimeIst =
    effectiveBarIdx >= 0 && sessionBarTimes[effectiveBarIdx]
      ? toIstParts(sessionBarTimes[effectiveBarIdx]).hhmm
      : null;
  const isReplaying = replayCursorIdx !== null || isPlaying || isHistoricalDate;

  // Replay control handlers
  const setReplayCursorIdx = useCallback(
    (idx: number | null) => {
      if (idx === null) {
        setIsPlaying(false);
        setReplayCursorIdxState(null);
        return;
      }
      if (sessionBarTimes.length === 0) return;
      const clamped = Math.max(0, Math.min(idx, sessionBarTimes.length - 1));
      setReplayCursorIdxState(clamped);
    },
    [sessionBarTimes.length],
  );

  const togglePlay = useCallback(() => {
    if (sessionBarTimes.length === 0) return;
    setIsPlaying((prev) => {
      if (!prev) {
        // Starting from the end rewinds cleanly to 09:15; otherwise resumes from current cursor
        setReplayCursorIdxState((cur) => {
          if (cur === null || cur >= sessionBarTimes.length - 1) return 0;
          return cur;
        });
      }
      return !prev;
    });
  }, [sessionBarTimes.length]);

  const stepReplay = useCallback(
    (delta: number) => {
      if (sessionBarTimes.length === 0) return;
      setIsPlaying(false);
      setReplayCursorIdxState((cur) => {
        const base = cur === null ? sessionBarTimes.length - 1 : cur;
        return Math.max(0, Math.min(base + delta, sessionBarTimes.length - 1));
      });
    },
    [sessionBarTimes.length],
  );

  const resetReplayStart = useCallback(() => {
    setIsPlaying(false);
    setReplayCursorIdxState(sessionBarTimes.length > 0 ? 0 : null);
  }, [sessionBarTimes.length]);

  const exitReplay = useCallback(() => {
    setIsPlaying(false);
    setReplayCursorIdxState(null);
  }, []);

  // Playback timer
  useEffect(() => {
    if (!isPlaying || sessionBarTimes.length === 0) return;
    const timer = window.setInterval(() => {
      setReplayCursorIdxState((cur) => {
        const current = cur ?? 0;
        const next = current + 1;
        if (next >= sessionBarTimes.length) {
          setIsPlaying(false);
          return sessionBarTimes.length - 1;
        }
        return next;
      });
    }, playbackSpeedMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, playbackSpeedMs, sessionBarTimes.length]);

  // 6. Compute 5-Strike Basket Summary (strictly up to cursorTime) + Evaluations + Backtest Trade Scan
  const activeChain = simData ? simData.chain : liveChain;
  const activeBaseOi = simData ? simData.baseOi : isHistoricalDate ? undefined : storedBase?.baseOi;

  const basketSummary = useMemo(
    () =>
      computeBasketSummary({
        strikes: basketStrikes,
        centerStrike: strikeInfo.centerStrike,
        sessionDateIst,
        candlesByStrike,
        baseCandlesByStrike,
        baseOi: activeBaseOi,
        chain: activeChain,
        maxTime: cursorTime,
        useLiveChain: !isReplaying,
      }),
    [basketStrikes, strikeInfo.centerStrike, sessionDateIst, candlesByStrike, baseCandlesByStrike, activeBaseOi, activeChain, cursorTime, isReplaying],
  );

  const ceCandles = useMemo(
    () => (cursorTime !== undefined ? rawCeCandles.filter((c) => c.time <= cursorTime) : rawCeCandles),
    [rawCeCandles, cursorTime],
  );
  const peCandles = useMemo(
    () => (cursorTime !== undefined ? rawPeCandles.filter((c) => c.time <= cursorTime) : rawPeCandles),
    [rawPeCandles, cursorTime],
  );
  const pairedCallCandles = useMemo(
    () => (cursorTime !== undefined ? rawPairedCallCandles.filter((c) => c.time <= cursorTime) : rawPairedCallCandles),
    [rawPairedCallCandles, cursorTime],
  );
  const ceStrikePeCandles = useMemo(
    () => (cursorTime !== undefined ? rawCeStrikePeCandles.filter((c) => c.time <= cursorTime) : rawCeStrikePeCandles),
    [rawCeStrikePeCandles, cursorTime],
  );
  const peStrikeCeCandles = useMemo(
    () => (cursorTime !== undefined ? rawPeStrikeCeCandles.filter((c) => c.time <= cursorTime) : rawPeStrikeCeCandles),
    [rawPeStrikeCeCandles, cursorTime],
  );

  const evaluation = useMemo(() => {
    const ceSorted = [...ceCandles].sort((a, b) => a.time - b.time);
    const peSorted = [...peCandles].sort((a, b) => a.time - b.time);
    const pairedSorted = [...pairedCallCandles].sort((a, b) => a.time - b.time);
    const ceStrikePeSorted = [...ceStrikePeCandles].sort((a, b) => a.time - b.time);
    const peStrikeCeSorted = [...peStrikeCeCandles].sort((a, b) => a.time - b.time);

    const ceAtr = computeAtr(ceSorted, config.atrPeriod);
    const peAtr = computeAtr(peSorted, config.atrPeriod);
    const ceSt = computeSuperTrend(ceSorted, config.stPeriod, config.stMultiplier);
    const peSt = computeSuperTrend(peSorted, config.stPeriod, config.stMultiplier);
    const ceVwap = computeSessionVwap(ceSorted, sessionDateIst);
    const peVwap = computeSessionVwap(peSorted, sessionDateIst);
    const ceLevels = computeDailyLevels(ceSorted, sessionDateIst, config.srCandlesBack);
    const peLevels = computeDailyLevels(peSorted, sessionDateIst, config.srCandlesBack);
    const pairedCallLevels = computeDailyLevels(pairedSorted, sessionDateIst, config.srCandlesBack);

    const ceLastIdx = ceSorted.length - 1;
    const peLastIdx = peSorted.length - 1;
    const pairedLastIdx = pairedSorted.length - 1;
    const latestBasket = basketSummary.series[basketSummary.series.length - 1];

    const evaluated = evaluateSignals({
      ceStrike: evalCeStrike,
      peStrike: evalPeStrike,
      ceCandle: ceLastIdx >= 0 ? ceSorted[ceLastIdx] : null,
      peCandle: peLastIdx >= 0 ? peSorted[peLastIdx] : null,
      pairedCallCandle: pairedLastIdx >= 0 ? pairedSorted[pairedLastIdx] : null,
      cePrevCandleHigh: ceLastIdx >= 1 ? ceSorted[ceLastIdx - 1].high : null,
      pePrevCandleHigh: peLastIdx >= 1 ? peSorted[peLastIdx - 1].high : null,
      ceAtr: ceLastIdx >= 0 ? ceAtr[ceLastIdx] : null,
      peAtr: peLastIdx >= 0 ? peAtr[peLastIdx] : null,
      ceSt: ceLastIdx >= 0 ? ceSt[ceLastIdx] : null,
      peSt: peLastIdx >= 0 ? peSt[peLastIdx] : null,
      ceVwap: ceLastIdx >= 0 ? ceVwap[ceLastIdx] : null,
      peVwap: peLastIdx >= 0 ? peVwap[peLastIdx] : null,
      ceLevels,
      peLevels,
      pairedCallLevels,
      ceBasketPct: basketSummary.cePriceChangePct,
      peBasketPct: basketSummary.pePriceChangePct,
      ce2Up: latestBasket?.ce2Up ?? false,
      pe2Dn: latestBasket?.pe2Dn ?? false,
      pe2Up: latestBasket?.pe2Up ?? false,
      ce2Dn: latestBasket?.ce2Dn ?? false,
      ceUpCount3: latestBasket?.ceUpCount3 ?? 0,
      peDnCount3: latestBasket?.peDnCount3 ?? 0,
      peUpCount3: latestBasket?.peUpCount3 ?? 0,
      ceDnCount3: latestBasket?.ceDnCount3 ?? 0,
      ceOiChange: basketSummary.ceOiChange,
      peOiChange: basketSummary.peOiChange,
      hasBaseData: basketSummary.hasBaseData,
      vix,
      config,
    });

    const tradeScan = scanIntradayTrades({
      ceStrike: evalCeStrike,
      peStrike: evalPeStrike,
      sessionDateIst,
      ceCandles: ceSorted,
      peCandles: peSorted,
      pairedCallCandles: pairedSorted,
      ceStrikePeCandles: ceStrikePeSorted,
      peStrikeCeCandles: peStrikeCeSorted,
      basketSeries: basketSummary.series,
      vix,
      config,
      maxTime: cursorTime,
    });

    const backtestStats = computeBacktestStats(
      tradeScan.events,
      tradeScan.activeCall,
      tradeScan.activePut,
    );

    const ceSellLtp =
      ceStrikePeSorted.length > 0
        ? ceStrikePeSorted[ceStrikePeSorted.length - 1].close
        : !isReplaying
          ? (chainByStrike.get(evalCeStrike)?.pe?.ltp ?? null)
          : null;
    const peSellLtp =
      peStrikeCeSorted.length > 0
        ? peStrikeCeSorted[peStrikeCeSorted.length - 1].close
        : !isReplaying
          ? (chainByStrike.get(evalPeStrike)?.ce?.ltp ?? null)
          : null;

    return { evaluated, tradeScan, backtestStats, ceSellLtp, peSellLtp };
  }, [
    ceCandles,
    peCandles,
    pairedCallCandles,
    ceStrikePeCandles,
    peStrikeCeCandles,
    evalCeStrike,
    evalPeStrike,
    basketSummary,
    vix,
    config,
    sessionDateIst,
    cursorTime,
    isReplaying,
    chainByStrike,
  ]);

  const resolveSecurityId = useCallback(
    (strike: number, side: "CE" | "PE"): string | undefined => {
      const row = chainByStrike.get(strike);
      const id = side === "CE" ? row?.ce?.securityId : row?.pe?.securityId;
      return id || undefined;
    },
    [chainByStrike],
  );

  const resolveQuoteLtp = useCallback(
    (strike: number, side: "CE" | "PE"): number | null => {
      const row = chainByStrike.get(strike);
      const ltp = side === "CE" ? row?.ce?.ltp : row?.pe?.ltp;
      return typeof ltp === "number" && Number.isFinite(ltp) && ltp > 0 ? ltp : null;
    },
    [chainByStrike],
  );

  const refreshAll = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["live-option-chain", "NIFTY"] });
    void queryClient.invalidateQueries({ queryKey: ["nifty-signals-index-5m"] });
    void queryClient.invalidateQueries({ queryKey: ["nifty-signals-atm-basis"] });
    void queryClient.invalidateQueries({ queryKey: ["nifty-signals-basket-tf"] });
    void queryClient.invalidateQueries({ queryKey: ["nifty-signals-basket-5m-base"] });
    void queryClient.invalidateQueries({ queryKey: ["nse-all-indices"] });
  }, [queryClient]);

  return {
    mode,
    setMode,
    sessionDateIst,
    selectedDate,
    setSelectedDate,
    availableDates,
    expiry: simData ? "REPLAY" : activeExpiry,
    setExpiry: setSelectedExpiry,
    expiries,
    vix,
    strikeInfo,
    manualCenter,
    setManualCenter,
    evalCeStrike,
    evalPeStrike,
    selectedStrikeOverride,
    setSelectedStrikeOverride,
    basketStrikes,
    basketSummary,
    baseMeta: simData
      ? { capturedAt: Date.now(), source: "Replay 09:15 Base", busy: false }
      : {
          capturedAt: isHistoricalDate ? null : (storedBase?.capturedAt ?? null),
          source: basketSummary.hasBaseData
            ? (isHistoricalDate ? "Historical 09:15 Base" : (storedBase?.captureSource ?? "09:15-candles"))
            : "pending",
          busy: capturingBase,
        },
    recaptureBase: () => captureBase(true),
    callEval: evaluation.evaluated.call,
    putEval: evaluation.evaluated.put,
    activeCallTrade: evaluation.tradeScan.activeCall,
    activePutTrade: evaluation.tradeScan.activePut,
    timeline: evaluation.tradeScan.events,
    backtestStats: evaluation.backtestStats,
    ceCandles,
    peCandles,
    ceSellLtp: evaluation.ceSellLtp,
    peSellLtp: evaluation.peSellLtp,
    sessionBarTimes,
    replayCursorIdx,
    setReplayCursorIdx,
    effectiveBarIdx,
    currentBarTimeIst,
    isReplaying,
    isHistoricalDate,
    resolveSecurityId,
    resolveQuoteLtp,
    isPlaying,
    togglePlay,
    stepReplay,
    resetReplayStart,
    exitReplay,
    playbackSpeedMs,
    setPlaybackSpeedMs,
    config,
    setConfig,
    isLoading: mode === "live" && (chainQuery.isLoading || index5mQuery.isLoading),
    isFetching:
      mode === "live" &&
      (chainQuery.isFetching ||
        index5mQuery.isFetching ||
        atmBasisQuery.isFetching ||
        basketCandlesQuery.isFetching ||
        basket5mBaseQuery.isFetching),
    chainSource: simData ? "replay" : (chainData?.source ?? "none"),
    candleSource: simData ? "replay" : (basketCandlesQuery.data?.source ?? "none"),
    refreshAll,
  };
}
