/**
 * Pure NIFTY Options 5-Minute Signal Engine — aligned with:
 *   - OPTIONTRADINGCALLAUTO281126.afl (CALL side)
 *   - OPTIONTRADINGPUTAUTO281126.afl  (PUT side)
 *
 * Strategy rules implemented directly from both AFLs:
 *  1. Auto Strike Selection (09:15-09:20 IST first 5m NIFTY close, strikeInterval = 100):
 *     - CALL Strike = Floor(firstClose / 100) * 100
 *     - PUT Strike  = Ceil(firstClose / 100) * 100
 *     - PUT Paired S/R CALL Strike = PUT Strike - 100
 *     - 5-Strike Basket Center = Round((ATM + (ATM_CE_0915 - ATM_PE_0915)) / 100) * 100
 *     - 5-Strike Basket = [CSTRIKE - 200, CSTRIKE - 100, CSTRIKE, CSTRIKE + 100, CSTRIKE + 200]
 *  2. 5-Strike Basket Price Change % & Cumulative Intraday OI Engine:
 *     - Price Change % = Sum(Close_k - Close_k@09:15) / Sum(Close_k@09:15) * 100
 *     - 2-of-3 Bar Momentum = CE_PC_2UP / PE_PC_2DN (>= 2 bars in last 3)
 *     - Intraday OI Change = Cumulative intraday OI change across the 5 strikes
 *  3. 11 Core BUY Conditions + Trade Window + S/R Block Filters 1 & 2 (ON by default):
 *     - CALL Window: 09:20–14:45 IST | PUT Window: 09:35–14:45 IST | Force Exit: 15:15 IST
 *     - CALL S/R distance: Floor(Min(ATR * VIXMult, 20)) across CE/PE PDH/PDL/PDC + PE Open
 *     - PUT S/R distance: Fixed 30 pts (PUT_SR_TargetCap) across active PE/Paired-CE levels
 *  4. 5-State Trade Engine (State 0 -> State 4 Next Candle Open Entry -> State 1 -> State 2/3):
 *     - BUY signal locks ATR/VIX multiplier on signal candle close; fill is NEXT candle OPEN.
 *     - Initial SL = Entry - (ATR * 1.50)
 *     - Auto Target = Entry + Floor(Min(ATR * VIXMult, 50))  (Target Cap = 50 pts)
 *     - Equal-Move TSL + 95%/90% Near-Target Profit Protection + Red-candle cooldown.
 */
import type { OptionData } from "@/lib/mockData";

export interface OptionCandle {
  /** Unix timestamp in seconds (candle start time). */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  oi?: number;
}

export type TslExitMode = "candle-close" | "touch";
export type PutTargetMode = "auto" | "manual";

export interface SignalConfig {
  strikeInterval: number;
  strikesEachSide: number;
  exclude50StrikesInOi: boolean;
  tradeStartTime: string; // CALL Trade Start Time ("09:20")
  putTradeStartTime: string; // PUT Trade Start Time ("09:35")
  tradeEndTime: string; // "14:45"
  forceExitTime: string; // "15:15"
  tslEnable: boolean;
  tslExitMode: TslExitMode;
  nearTargetEnable: boolean;
  nearTargetActivationPct: number;
  nearTargetLockPct: number;
  atrPeriod: number;
  stPeriod: number;
  stMultiplier: number;
  atrRangeMult: number;
  maxUpperWickPct: number;
  targetCapPoints: number; // 50 pts in both CALL & PUT 281126 AFLs
  srFilterCapPoints: number; // CALL S/R Filter Cap Points (20)
  putSrFilterCapPoints: number; // PUT S/R Filter Cap Points (fixed 30)
  srCandlesBack: number; // DH/DL lookback candles (5)
  initialSlAtrMult: number; // 1.50
  targetPercentage: number; // 100%
  putFallbackAtrMult: number; // 1.50 when VIX <= 0 on PUT
  putTargetMode: PutTargetMode;
  putManualTargetPrice: number;
  callSrFilter: boolean; // ON (1) by default in 281126
  putSrFilter: boolean; // ON (1) by default in 281126
  minPremiumChangePct: number; // > +5%
  oppMaxChangePct: number; // < 0%
  /** Per-condition enable/disable switches (IDs 1..11) */
  enabledConditions: Record<number, boolean>;
}

export const DEFAULT_ENABLED_CONDITIONS: Record<number, boolean> = {
  1: true,
  2: true,
  3: true,
  4: true,
  5: true,
  6: true,
  7: true,
  8: true,
  9: true,
  10: true,
  11: true,
};

export function isConditionEnabled(cfg: SignalConfig, id: number): boolean {
  return cfg.enabledConditions?.[id] !== false;
}

export const DEFAULT_SIGNAL_CONFIG: SignalConfig = {
  strikeInterval: 100,
  strikesEachSide: 2,
  exclude50StrikesInOi: true,
  tradeStartTime: "09:20",
  putTradeStartTime: "09:35",
  tradeEndTime: "14:45",
  forceExitTime: "15:15",
  tslEnable: true,
  tslExitMode: "candle-close",
  nearTargetEnable: true,
  nearTargetActivationPct: 95,
  nearTargetLockPct: 90,
  atrPeriod: 14,
  stPeriod: 5,
  stMultiplier: 1.5,
  atrRangeMult: 1.5,
  maxUpperWickPct: 40,
  targetCapPoints: 50,
  srFilterCapPoints: 20,
  putSrFilterCapPoints: 30,
  srCandlesBack: 5,
  initialSlAtrMult: 1.5,
  targetPercentage: 100,
  putFallbackAtrMult: 1.5,
  putTargetMode: "auto",
  putManualTargetPrice: 100,
  callSrFilter: true,
  putSrFilter: true,
  minPremiumChangePct: 5,
  oppMaxChangePct: 0,
  enabledConditions: { ...DEFAULT_ENABLED_CONDITIONS },
};

export interface IstParts {
  date: string;
  hh: number;
  mm: number;
  hhmm: string;
  hhmmNum: number;
}

const IST_OFFSET_SEC = 19_800; // +05:30

/** Convert unix seconds to IST calendar date + hour/minute without relying on host TZ. */
export function toIstParts(unixSeconds: number): IstParts {
  const d = new Date((unixSeconds + IST_OFFSET_SEC) * 1000);
  const yyyy = d.getUTCFullYear();
  const mon = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  const hh = d.getUTCHours();
  const mm = d.getUTCMinutes();
  const hhmm = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  return { date: `${yyyy}-${mon}-${day}`, hh, mm, hhmm, hhmmNum: hh * 100 + mm };
}

export function parseHhmmToNum(hhmm: string, fallbackNum: number): number {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm ?? "").trim());
  if (!m) return fallbackNum;
  return Number(m[1]) * 100 + Number(m[2]);
}

export interface AutoStrikeSelection {
  firstCandleClose: number;
  candleTime: number | null;
  source: "first-5m" | "spot-fallback" | "manual";
  /** Floor(firstClose / interval) * interval */
  ceStrike: number;
  /** Ceil(firstClose / interval) * interval */
  peStrike: number;
  /** Paired CALL strike used by PUT S/R Filter: PUT_STRIKE - strikeInterval */
  putSrCallStrike: number;
  /** Round(firstClose / interval) * interval */
  rawAtmStrike: number;
  /** Synthetic futures center strike: Round((rawAtm + (CE_0915 - PE_0915)) / interval) * interval */
  centerStrike: number;
  syntheticBasis: number | null;
}

export function roundToStrike(price: number, step = 100): number {
  if (!Number.isFinite(price) || price <= 0 || !(step > 0)) return 0;
  return Math.round(price / step) * step;
}

export function floorToStrike(price: number, step = 100): number {
  if (!Number.isFinite(price) || price <= 0 || !(step > 0)) return 0;
  return Math.floor(price / step) * step;
}

export function ceilToStrike(price: number, step = 100): number {
  if (!Number.isFinite(price) || price <= 0 || !(step > 0)) return 0;
  return Math.ceil(price / step) * step;
}

/**
 * Derive CE Strike (Floor), PE Strike (Ceil), Paired PUT-SR CALL Strike (PE - interval),
 * and PC5 Synthetic Center Strike from the first 5-minute NIFTY close (09:15–09:20 IST).
 */
export function findNiftyAutoStrikes(
  indexCandles: OptionCandle[],
  sessionDateIst: string,
  spotFallback = 0,
  strikeInterval = 100,
  ce0915Close: number | null = null,
  pe0915Close: number | null = null,
): AutoStrikeSelection {
  const todayCandles = indexCandles
    .filter((c) => toIstParts(c.time).date === sessionDateIst && c.close > 0)
    .sort((a, b) => a.time - b.time);

  const exact0915 = todayCandles.find((c) => toIstParts(c.time).hhmmNum === 915);
  const firstMorning = exact0915 ?? todayCandles.find((c) => {
    const n = toIstParts(c.time).hhmmNum;
    return n >= 915 && n <= 925;
  });

  const firstClose = firstMorning?.close ?? (spotFallback > 0 ? spotFallback : 0);
  const source: AutoStrikeSelection["source"] = firstMorning ? "first-5m" : "spot-fallback";

  const ceStrike = floorToStrike(firstClose, strikeInterval);
  const peStrike = ceilToStrike(firstClose, strikeInterval);
  const putSrCallStrike = peStrike > strikeInterval ? peStrike - strikeInterval : peStrike;
  const rawAtmStrike = roundToStrike(firstClose, strikeInterval);

  let syntheticBasis: number | null = null;
  let centerStrike = rawAtmStrike;
  if (rawAtmStrike > 0 && ce0915Close != null && pe0915Close != null && ce0915Close > 0 && pe0915Close > 0) {
    syntheticBasis = ce0915Close - pe0915Close;
    centerStrike = roundToStrike(rawAtmStrike + syntheticBasis, strikeInterval);
  }

  return {
    firstCandleClose: firstClose,
    candleTime: firstMorning?.time ?? null,
    source,
    ceStrike,
    peStrike,
    putSrCallStrike,
    rawAtmStrike,
    centerStrike,
    syntheticBasis,
  };
}

export function getStrikeBand(centerStrike: number, countEachSide = 2, strikeInterval = 100): number[] {
  if (!(centerStrike > 0) || !(strikeInterval > 0)) return [];
  const out: number[] = [];
  for (let i = -countEachSide; i <= countEachSide; i++) {
    out.push(centerStrike + i * strikeInterval);
  }
  return out;
}

export function getOiStrikeBand(
  centerStrike: number,
  countEachSide = 2,
  exclude50 = true,
  strikeInterval = 100,
): number[] {
  if (!(centerStrike > 0)) return [];
  if (strikeInterval % 100 === 0 || !exclude50) {
    return getStrikeBand(centerStrike, countEachSide, strikeInterval);
  }
  if (centerStrike % 100 === 0) {
    return getStrikeBand(centerStrike, countEachSide, 100);
  }
  const lowAnchor = Math.floor(centerStrike / 100) * 100;
  const highAnchor = Math.ceil(centerStrike / 100) * 100;
  const out: number[] = [];
  for (let i = countEachSide - 1; i >= 0; i--) out.push(lowAnchor - i * 100);
  for (let i = 0; i < countEachSide; i++) out.push(highAnchor + i * 100);
  return out;
}

// ── Technical Indicators ──

export function computeAtr(candles: OptionCandle[], period = 14): Array<number | null> {
  const n = candles.length;
  const out: Array<number | null> = new Array(n).fill(null);
  if (n === 0 || period < 1) return out;

  const tr: number[] = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    if (i === 0) {
      tr[i] = Math.max(0, c.high - c.low);
    } else {
      const pc = candles[i - 1].close;
      tr[i] = Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
    }
  }

  if (n < period) return out;

  let sum = 0;
  for (let i = 0; i < period; i++) sum += tr[i];
  let rma = sum / period;
  out[period - 1] = rma;

  for (let i = period; i < n; i++) {
    rma = (rma * (period - 1) + tr[i]) / period;
    out[i] = rma;
  }
  return out;
}

export interface SuperTrendPoint {
  value: number;
  direction: 1 | -1;
  upperBand: number;
  lowerBand: number;
}

export function computeSuperTrend(
  candles: OptionCandle[],
  period = 5,
  multiplier = 1.5,
): Array<SuperTrendPoint | null> {
  const n = candles.length;
  const out: Array<SuperTrendPoint | null> = new Array(n).fill(null);
  if (n === 0 || period < 1) return out;

  const atr = computeAtr(candles, period);
  const trendUp: number[] = new Array(n).fill(0);
  const trendDown: number[] = new Array(n).fill(0);
  const dir: Array<1 | -1> = new Array(n).fill(1);

  let initialized = false;
  for (let i = 0; i < n; i++) {
    const a = atr[i];
    if (a === null) continue;
    const hl2 = (candles[i].high + candles[i].low) / 2;
    const upperBand = hl2 + multiplier * a;
    const lowerBand = hl2 - multiplier * a;

    if (!initialized) {
      trendUp[i] = lowerBand;
      trendDown[i] = upperBand;
      dir[i] = 1;
      initialized = true;
    } else {
      const prevUp = trendUp[i - 1];
      const prevDn = trendDown[i - 1];
      const prevClose = candles[i - 1].close;

      trendUp[i] = prevClose > prevUp ? Math.max(lowerBand, prevUp) : lowerBand;
      trendDown[i] = prevClose < prevDn ? Math.min(upperBand, prevDn) : upperBand;

      let nextDir: 1 | -1 = dir[i - 1];
      if (candles[i].close > prevDn) nextDir = 1;
      if (candles[i].close < prevUp) nextDir = -1;
      dir[i] = nextDir;
    }

    out[i] = {
      value: dir[i] === 1 ? trendUp[i] : trendDown[i],
      direction: dir[i],
      upperBand: trendDown[i],
      lowerBand: trendUp[i],
    };
  }
  return out;
}

export function computeSessionVwap(candles: OptionCandle[], sessionDateIst?: string): Array<number | null> {
  const n = candles.length;
  const out: Array<number | null> = new Array(n).fill(null);
  let currentDay = "";
  let cumPV = 0;
  let cumVol = 0;
  let cumTP = 0;
  let count = 0;

  for (let i = 0; i < n; i++) {
    const c = candles[i];
    const { date } = toIstParts(c.time);
    if (date !== currentDay) {
      currentDay = date;
      cumPV = 0;
      cumVol = 0;
      cumTP = 0;
      count = 0;
    }
    if (sessionDateIst && date !== sessionDateIst) continue;

    const typical = (c.high + c.low + c.close) / 3;
    const vol = Math.max(0, Number(c.volume) || 0);
    cumPV += typical * vol;
    cumVol += vol;
    cumTP += typical;
    count += 1;
    out[i] = cumVol > 0 ? cumPV / cumVol : cumTP / count;
  }
  return out;
}

export interface DailyLevels {
  dayHigh: number | null;
  dayLow: number | null;
  dayOpen: number | null;
  dayHighNBack: number | null;
  dayLowNBack: number | null;
  prevDayHigh: number | null;
  prevDayLow: number | null;
  prevDayClose: number | null;
}

/**
 * Compute daily OHLC levels AND running `Ref(HighestSince(NewDay, H), -srCandlesBack)`
 * matching `CALL_SR_CE_DH` / `PUT_SR_CDH_UP` in the 281126 AFL scripts.
 */
export function computeDailyLevels(
  candles: OptionCandle[],
  sessionDateIst: string,
  srCandlesBack = 5,
): DailyLevels {
  const sorted = [...candles].sort((a, b) => a.time - b.time);
  const runningDH: Array<number | null> = new Array(sorted.length).fill(null);
  const runningDL: Array<number | null> = new Array(sorted.length).fill(null);

  let curDay = "";
  let curH = -Infinity;
  let curL = Infinity;
  for (let i = 0; i < sorted.length; i++) {
    const d = toIstParts(sorted[i].time).date;
    if (d !== curDay) {
      curDay = d;
      curH = sorted[i].high;
      curL = sorted[i].low;
    } else {
      curH = Math.max(curH, sorted[i].high);
      curL = Math.min(curL, sorted[i].low);
    }
    runningDH[i] = curH;
    runningDL[i] = curL;
  }

  let todayLastIdx = -1;
  let latestPrevDate = "";
  const today: OptionCandle[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const d = toIstParts(sorted[i].time).date;
    if (d === sessionDateIst) {
      today.push(sorted[i]);
      todayLastIdx = i;
    } else if (d < sessionDateIst && d > latestPrevDate) {
      latestPrevDate = d;
    }
  }

  const dayHigh = todayLastIdx >= 0 ? runningDH[todayLastIdx] : null;
  const dayLow = todayLastIdx >= 0 ? runningDL[todayLastIdx] : null;
  const dayOpen = today[0]?.open ?? null;
  const backIdx = todayLastIdx - Math.max(1, srCandlesBack);
  const dayHighNBack = backIdx >= 0 ? runningDH[backIdx] : null;
  const dayLowNBack = backIdx >= 0 ? runningDL[backIdx] : null;

  let prevDayHigh: number | null = null;
  let prevDayLow: number | null = null;
  let prevDayClose: number | null = null;
  if (latestPrevDate) {
    const prev = sorted.filter((c) => toIstParts(c.time).date === latestPrevDate);
    for (const c of prev) {
      prevDayHigh = prevDayHigh === null ? c.high : Math.max(prevDayHigh, c.high);
      prevDayLow = prevDayLow === null ? c.low : Math.min(prevDayLow, c.low);
    }
    prevDayClose = prev[prev.length - 1]?.close ?? null;
  }

  return { dayHigh, dayLow, dayOpen, dayHighNBack, dayLowNBack, prevDayHigh, prevDayLow, prevDayClose };
}

/** Running `Ref(HighestSince(NewDay, H), -srCandlesBack)` array aligned 1:1 with sorted `candles`. */
function computeRunningDayHighNBack(sorted: OptionCandle[], srCandlesBack = 5): Array<number | null> {
  const out: Array<number | null> = new Array(sorted.length).fill(null);
  const dh: number[] = new Array(sorted.length).fill(0);
  let curDay = "";
  let curH = -Infinity;
  for (let i = 0; i < sorted.length; i++) {
    const d = toIstParts(sorted[i].time).date;
    if (d !== curDay) {
      curDay = d;
      curH = sorted[i].high;
    } else {
      curH = Math.max(curH, sorted[i].high);
    }
    dh[i] = curH;
    const b = i - Math.max(1, srCandlesBack);
    out[i] = b >= 0 ? dh[b] : null;
  }
  return out;
}

export function find0915Close(candles: OptionCandle[], sessionDateIst: string): number | null {
  const dayCandles = candles
    .filter((c) => toIstParts(c.time).date === sessionDateIst && c.close > 0)
    .sort((a, b) => a.time - b.time);

  const c0915 = dayCandles.find((c) => toIstParts(c.time).hhmmNum === 915);
  if (c0915) return c0915.close;

  const c0920 = dayCandles.find((c) => toIstParts(c.time).hhmmNum === 920);
  if (c0920) return c0920.open;

  return dayCandles[0]?.close ?? null;
}

// ── 5-Strike Basket Price Change % & Cumulative OI Series ──

export interface BaseOiEntry {
  ceBaseOi: number;
  peBaseOi: number;
  ceBasePrice?: number;
  peBasePrice?: number;
}

export type BaseOiMap = Record<number, BaseOiEntry>;

export interface BasketBarPoint {
  time: number;
  cePriceChangePct: number;
  pePriceChangePct: number;
  priceChangeDiff: number;
  ceOiChange: number;
  peOiChange: number;
  ce2Up: boolean;
  pe2Dn: boolean;
  pe2Up: boolean;
  ce2Dn: boolean;
  ceUpCount3: number;
  peDnCount3: number;
  peUpCount3: number;
  ceDnCount3: number;
}

export interface StrikeBasketRow {
  strike: number;
  isCenter: boolean;
  ceBasePrice: number;
  ceLtp: number;
  cePriceChangePct: number;
  peBasePrice: number;
  peLtp: number;
  pePriceChangePct: number;
  ceBaseOi: number;
  ceCurrentOi: number;
  ceOiChange: number;
  peBaseOi: number;
  peCurrentOi: number;
  peOiChange: number;
}

export interface BasketSummary {
  strikes: number[];
  rows: StrikeBasketRow[];
  ceBasePriceTotal: number;
  ceCurrentPriceTotal: number;
  cePriceChangePct: number;
  peBasePriceTotal: number;
  peCurrentPriceTotal: number;
  pePriceChangePct: number;
  priceChangeDiff: number;
  ceBaseOiTotal: number;
  ceCurrentOiTotal: number;
  ceOiChange: number;
  peBaseOiTotal: number;
  peCurrentOiTotal: number;
  peOiChange: number;
  hasBaseData: boolean;
  series: BasketBarPoint[];
}

export type BasketCandlesByStrike = Record<number, { ce: OptionCandle[]; pe: OptionCandle[] }>;

function extractMorningBaseline(candles: OptionCandle[], sessionDateIst: string, maxTime?: number) {
  const day = candles
    .filter((c) => toIstParts(c.time).date === sessionDateIst && (maxTime === undefined || c.time <= maxTime))
    .sort((a, b) => a.time - b.time);
  const c0915 = day.find((c) => toIstParts(c.time).hhmmNum === 915);
  const c0920 = day.find((c) => toIstParts(c.time).hhmmNum === 920);
  const basePrice = c0915?.close ?? c0920?.open ?? day[0]?.close ?? 0;
  const baseOi = c0915?.oi ?? c0920?.oi ?? day.find((b) => (b.oi ?? 0) > 0)?.oi ?? 0;
  return { day, basePrice, baseOi };
}

export function computeBasketSummary(params: {
  strikes: number[];
  centerStrike: number;
  sessionDateIst: string;
  candlesByStrike: BasketCandlesByStrike;
  baseOi?: BaseOiMap | null;
  chain?: OptionData[];
  /** Point-in-time unix seconds cutoff for Slide & Play time replay (disables live chain override). */
  maxTime?: number;
  /** Whether to prefer live option chain LTP/OI over the last candle close/OI (default true when no maxTime). */
  useLiveChain?: boolean;
}): BasketSummary {
  const {
    strikes,
    centerStrike,
    sessionDateIst,
    candlesByStrike,
    baseOi,
    chain = [],
    maxTime,
    useLiveChain = maxTime === undefined,
  } = params;
  const chainByStrike = new Map<number, OptionData>(chain.map((r) => [r.strikePrice, r]));

  const allTimesSet = new Set<number>();
  const strikeMeta = strikes.map((strike) => {
    const entry = candlesByStrike[strike];
    const ceInfo = extractMorningBaseline(entry?.ce ?? [], sessionDateIst, maxTime);
    const peInfo = extractMorningBaseline(entry?.pe ?? [], sessionDateIst, maxTime);
    const stored = baseOi?.[strike];
    const opt = chainByStrike.get(strike);

    for (const c of ceInfo.day) allTimesSet.add(c.time);
    for (const c of peInfo.day) allTimesSet.add(c.time);

    const ceByTime = new Map(ceInfo.day.map((c) => [c.time, c]));
    const peByTime = new Map(peInfo.day.map((c) => [c.time, c]));

    const ceBasePrice = ceInfo.basePrice > 0 ? ceInfo.basePrice : (stored?.ceBasePrice ?? 0);
    const peBasePrice = peInfo.basePrice > 0 ? peInfo.basePrice : (stored?.peBasePrice ?? 0);
    const ceBaseOi = ceInfo.baseOi > 0 ? ceInfo.baseOi : (stored?.ceBaseOi ?? 0);
    const peBaseOi = peInfo.baseOi > 0 ? peInfo.baseOi : (stored?.peBaseOi ?? 0);

    return { strike, ceByTime, peByTime, ceBasePrice, peBasePrice, ceBaseOi, peBaseOi, opt };
  });

  const sortedTimes = [...allTimesSet].sort((a, b) => a - b);

  const lastCeClose = new Map<number, number>();
  const lastPeClose = new Map<number, number>();
  const lastCeOi = new Map<number, number>();
  const lastPeOi = new Map<number, number>();

  const cePcts: number[] = [];
  const pePcts: number[] = [];
  const rawSeries: Array<
    Omit<
      BasketBarPoint,
      "ce2Up" | "pe2Dn" | "pe2Up" | "ce2Dn" | "ceUpCount3" | "peDnCount3" | "peUpCount3" | "ceDnCount3"
    >
  > = [];

  for (const t of sortedTimes) {
    let totalCeDiff = 0;
    let totalCeBase = 0;
    let totalPeDiff = 0;
    let totalPeBase = 0;
    let totalCeOiDiff = 0;
    let totalPeOiDiff = 0;

    for (const m of strikeMeta) {
      const ceBar = m.ceByTime.get(t);
      const peBar = m.peByTime.get(t);
      if (ceBar && ceBar.close > 0) lastCeClose.set(m.strike, ceBar.close);
      if (peBar && peBar.close > 0) lastPeClose.set(m.strike, peBar.close);
      if (ceBar && (ceBar.oi ?? 0) > 0) lastCeOi.set(m.strike, ceBar.oi!);
      if (peBar && (peBar.oi ?? 0) > 0) lastPeOi.set(m.strike, peBar.oi!);

      const ceC = lastCeClose.get(m.strike);
      const peC = lastPeClose.get(m.strike);
      const ceO = lastCeOi.get(m.strike);
      const peO = lastPeOi.get(m.strike);

      if (m.ceBasePrice > 0 && ceC !== undefined) {
        totalCeDiff += ceC - m.ceBasePrice;
        totalCeBase += m.ceBasePrice;
      }
      if (m.peBasePrice > 0 && peC !== undefined) {
        totalPeDiff += peC - m.peBasePrice;
        totalPeBase += m.peBasePrice;
      }
      if (m.ceBaseOi > 0 && ceO !== undefined) {
        totalCeOiDiff += ceO - m.ceBaseOi;
      }
      if (m.peBaseOi > 0 && peO !== undefined) {
        totalPeOiDiff += peO - m.peBaseOi;
      }
    }

    const cePct = totalCeBase > 0.0001 ? (totalCeDiff / totalCeBase) * 100 : 0;
    const pePct = totalPeBase > 0.0001 ? (totalPeDiff / totalPeBase) * 100 : 0;
    cePcts.push(cePct);
    pePcts.push(pePct);

    rawSeries.push({
      time: t,
      cePriceChangePct: cePct,
      pePriceChangePct: pePct,
      priceChangeDiff: cePct - pePct,
      ceOiChange: totalCeOiDiff,
      peOiChange: totalPeOiDiff,
    });
  }

  const ceUpFlags = cePcts.map((v, i) => (i > 0 && v > cePcts[i - 1] ? 1 : 0));
  const ceDnFlags = cePcts.map((v, i) => (i > 0 && v < cePcts[i - 1] ? 1 : 0));
  const peUpFlags = pePcts.map((v, i) => (i > 0 && v > pePcts[i - 1] ? 1 : 0));
  const peDnFlags = pePcts.map((v, i) => (i > 0 && v < pePcts[i - 1] ? 1 : 0));

  const sum3 = (arr: number[], i: number) =>
    (arr[i] ?? 0) + (i - 1 >= 0 ? arr[i - 1] : 0) + (i - 2 >= 0 ? arr[i - 2] : 0);

  const series: BasketBarPoint[] = rawSeries.map((pt, i) => {
    const ceUpCount3 = sum3(ceUpFlags, i);
    const peDnCount3 = sum3(peDnFlags, i);
    const peUpCount3 = sum3(peUpFlags, i);
    const ceDnCount3 = sum3(ceDnFlags, i);
    return {
      ...pt,
      ceUpCount3,
      peDnCount3,
      peUpCount3,
      ceDnCount3,
      ce2Up: ceUpCount3 >= 2,
      pe2Dn: peDnCount3 >= 2,
      pe2Up: peUpCount3 >= 2,
      ce2Dn: ceDnCount3 >= 2,
    };
  });

  let ceBasePriceTotal = 0;
  let ceCurrentPriceTotal = 0;
  let peBasePriceTotal = 0;
  let peCurrentPriceTotal = 0;
  let ceBaseOiTotal = 0;
  let ceCurrentOiTotal = 0;
  let peBaseOiTotal = 0;
  let peCurrentOiTotal = 0;
  let hasBaseData = false;

  const rows: StrikeBasketRow[] = strikeMeta.map((m) => {
    const ceLtp =
      useLiveChain && m.opt?.ce.ltp && m.opt.ce.ltp > 0 ? m.opt.ce.ltp : (lastCeClose.get(m.strike) ?? 0);
    const peLtp =
      useLiveChain && m.opt?.pe.ltp && m.opt.pe.ltp > 0 ? m.opt.pe.ltp : (lastPeClose.get(m.strike) ?? 0);
    const ceCurOi =
      useLiveChain && m.opt?.ce.oi && m.opt.ce.oi > 0 ? m.opt.ce.oi : (lastCeOi.get(m.strike) ?? 0);
    const peCurOi =
      useLiveChain && m.opt?.pe.oi && m.opt.pe.oi > 0 ? m.opt.pe.oi : (lastPeOi.get(m.strike) ?? 0);

    if (m.ceBaseOi > 0 || m.peBaseOi > 0 || m.ceBasePrice > 0 || m.peBasePrice > 0) {
      hasBaseData = true;
    }

    ceBasePriceTotal += m.ceBasePrice;
    ceCurrentPriceTotal += ceLtp;
    peBasePriceTotal += m.peBasePrice;
    peCurrentPriceTotal += peLtp;
    ceBaseOiTotal += m.ceBaseOi;
    ceCurrentOiTotal += ceCurOi;
    peBaseOiTotal += m.peBaseOi;
    peCurrentOiTotal += peCurOi;

    const cePct = m.ceBasePrice > 0.0001 ? ((ceLtp - m.ceBasePrice) / m.ceBasePrice) * 100 : 0;
    const pePct = m.peBasePrice > 0.0001 ? ((peLtp - m.peBasePrice) / m.peBasePrice) * 100 : 0;

    return {
      strike: m.strike,
      isCenter: m.strike === centerStrike,
      ceBasePrice: m.ceBasePrice,
      ceLtp,
      cePriceChangePct: cePct,
      peBasePrice: m.peBasePrice,
      peLtp,
      pePriceChangePct: pePct,
      ceBaseOi: m.ceBaseOi,
      ceCurrentOi: ceCurOi,
      ceOiChange: m.ceBaseOi > 0 ? ceCurOi - m.ceBaseOi : 0,
      peBaseOi: m.peBaseOi,
      peCurrentOi: peCurOi,
      peOiChange: m.peBaseOi > 0 ? peCurOi - m.peBaseOi : 0,
    };
  });

  const latestBar = series[series.length - 1];
  const cePriceChangePct =
    ceBasePriceTotal > 0.0001 && ceCurrentPriceTotal > 0
      ? ((ceCurrentPriceTotal - ceBasePriceTotal) / ceBasePriceTotal) * 100
      : (latestBar?.cePriceChangePct ?? 0);
  const pePriceChangePct =
    peBasePriceTotal > 0.0001 && peCurrentPriceTotal > 0
      ? ((peCurrentPriceTotal - peBasePriceTotal) / peBasePriceTotal) * 100
      : (latestBar?.pePriceChangePct ?? 0);

  const ceOiChange = hasBaseData && ceCurrentOiTotal > 0 ? ceCurrentOiTotal - ceBaseOiTotal : (latestBar?.ceOiChange ?? 0);
  const peOiChange = hasBaseData && peCurrentOiTotal > 0 ? peCurrentOiTotal - peBaseOiTotal : (latestBar?.peOiChange ?? 0);

  return {
    strikes,
    rows,
    ceBasePriceTotal,
    ceCurrentPriceTotal,
    cePriceChangePct,
    peBasePriceTotal,
    peCurrentPriceTotal,
    pePriceChangePct,
    priceChangeDiff: cePriceChangePct - pePriceChangePct,
    ceBaseOiTotal,
    ceCurrentOiTotal,
    ceOiChange,
    peBaseOiTotal,
    peCurrentOiTotal,
    peOiChange,
    hasBaseData,
    series,
  };
}

// ── Condition Evaluation (11 Buy Rules + Side-Specific Time & S/R Filters) ──

export interface ConditionCheck {
  id: number;
  name: string;
  requirement: string;
  actual: string;
  passed: boolean;
  enabled: boolean;
}

export type SignalAction = "BUY" | "SELL" | "WAIT";

export interface SideEvaluation {
  side: "CE" | "PE";
  strike: number;
  action: SignalAction;
  passedCount: number;
  totalCount: number;
  baseBuyPassed: boolean;
  srOk: boolean;
  tradeTimeAllowed: boolean;
  srFilter1Passed: boolean;
  srFilter2Passed: boolean;
  sr1BlockedBy: string[];
  sr2BlockedBy: string[];
  tradeWindowStr: string;
  buyChecks: ConditionCheck[];
  sellChecks: ConditionCheck[];
  sellTriggered: boolean;
  projectedLevels: {
    entry: number | null;
    initialSl: number | null;
    target: number | null;
    targetAtrMult: number;
    srTargetDist: number;
  };
  metrics: {
    ltp: number;
    open: number | null;
    prevCandleHigh: number | null;
    atr: number | null;
    superTrend: number | null;
    superTrendDir: 1 | -1 | null;
    vwap: number | null;
    upperWickPct: number | null;
    candleRange: number | null;
    ownBasketPct: number;
    oppBasketPct: number;
    ownUpCount3: number;
    oppDnCount3: number;
    dailyLevels: DailyLevels;
  };
}

export interface SnapshotEvalInput {
  ceStrike: number;
  peStrike: number;
  ceCandle: OptionCandle | null;
  peCandle: OptionCandle | null;
  pairedCallCandle?: OptionCandle | null;
  cePrevCandleHigh: number | null;
  pePrevCandleHigh: number | null;
  ceAtr: number | null;
  peAtr: number | null;
  ceSt: SuperTrendPoint | null;
  peSt: SuperTrendPoint | null;
  ceVwap: number | null;
  peVwap: number | null;
  ceLevels: DailyLevels;
  peLevels: DailyLevels;
  /** Levels from PUT_SR_CALL_SYMBOL (PUT_STRIKE - 100 CE) for PUT S/R Filter */
  pairedCallLevels?: DailyLevels | null;
  ceBasketPct: number;
  peBasketPct: number;
  ce2Up: boolean;
  pe2Dn: boolean;
  pe2Up: boolean;
  ce2Dn: boolean;
  ceUpCount3: number;
  peDnCount3: number;
  peUpCount3: number;
  ceDnCount3: number;
  ceOiChange: number;
  peOiChange: number;
  hasBaseData: boolean;
  vix: number | null;
  config?: SignalConfig;
}

const fmtPrice = (v: number | null | undefined) => (v !== null && v !== undefined && Number.isFinite(v) ? `₹${v.toFixed(2)}` : "—");
const fmtPctSigned = (v: number | null | undefined) =>
  v !== null && v !== undefined && Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${v.toFixed(2)}%` : "—";
const fmtOiLakhs = (v: number) => {
  const lakhs = v / 100_000;
  return `${lakhs >= 0 ? "+" : ""}${lakhs.toFixed(2)}L`;
};

/**
 * OPTIONTRADINGCALLAUTO281126: Max(0.50, Max(0, VIX - 10) * TargetPct / 100)
 * OPTIONTRADINGPUTAUTO281126: uses `fallbackMult` (1.50) if VIX <= 0 or missing.
 */
export function computeVixTargetMult(
  vix: number | null | undefined,
  targetPercentage = 100,
  fallbackMult = 0.5,
): number {
  if (vix === null || vix === undefined || !(vix > 0)) {
    return fallbackMult;
  }
  const baseMult = Math.max(0, vix - 10);
  return Math.max(0.5, (baseMult * targetPercentage) / 100);
}

interface NamedLevel {
  label: string;
  value: number | null;
}

function findBlockingLevelsAbove(entry: number, upper: number, levels: NamedLevel[]): string[] {
  const hits: string[] = [];
  for (const lv of levels) {
    if (lv.value !== null && Number.isFinite(lv.value) && lv.value > entry && lv.value <= upper) {
      hits.push(`${lv.label} ₹${lv.value.toFixed(1)}`);
    }
  }
  return hits;
}

function findBlockingLevelsBelow(price: number, lower: number, levels: NamedLevel[]): string[] {
  const hits: string[] = [];
  for (const lv of levels) {
    if (lv.value !== null && Number.isFinite(lv.value) && lv.value < price && lv.value >= lower) {
      hits.push(`${lv.label} ₹${lv.value.toFixed(1)}`);
    }
  }
  return hits;
}

function evaluateOneSide(params: {
  side: "CE" | "PE";
  strike: number;
  candle: OptionCandle | null;
  oppCandleForSr: OptionCandle | null;
  prevCandleHigh: number | null;
  atr: number | null;
  st: SuperTrendPoint | null;
  vwap: number | null;
  ownLevels: DailyLevels;
  ceLevels: DailyLevels;
  peLevels: DailyLevels;
  pairedCallLevels: DailyLevels;
  ownBasketPct: number;
  oppBasketPct: number;
  own2Up: boolean;
  opp2Dn: boolean;
  ownUpCount3: number;
  oppDnCount3: number;
  ceOiChange: number;
  peOiChange: number;
  hasBaseData: boolean;
  vix: number | null;
  cfg: SignalConfig;
}): SideEvaluation {
  const {
    side,
    strike,
    candle,
    oppCandleForSr,
    prevCandleHigh,
    atr,
    st,
    vwap,
    ownLevels,
    ceLevels,
    peLevels,
    pairedCallLevels,
    ownBasketPct,
    oppBasketPct,
    own2Up,
    opp2Dn,
    ownUpCount3,
    oppDnCount3,
    ceOiChange,
    peOiChange,
    hasBaseData,
    vix,
    cfg,
  } = params;

  const isCe = side === "CE";
  const label = isCe ? "CALL" : "PUT";
  const oppLabel = isCe ? "PUT" : "CALL";
  const oppSide = isCe ? "PE" : "CE";

  const range = candle ? Math.max(0, candle.high - candle.low) : null;
  const upperShadow = candle ? candle.high - Math.max(candle.open, candle.close) : null;
  const upperWickPct = range && range > 0 && upperShadow !== null ? (upperShadow / range) * 100 : null;
  const oiPassed = hasBaseData && (isCe ? peOiChange > ceOiChange : ceOiChange > peOiChange);

  const rawChecks: Array<Omit<ConditionCheck, "enabled">> = [
    {
      id: 1,
      name: "Green candle",
      requirement: `${label} close > ${label} open`,
      actual: candle ? `${fmtPrice(candle.close)} vs ${fmtPrice(candle.open)}` : "No 5m candle",
      passed: !!candle && candle.close > candle.open,
    },
    {
      id: 2,
      name: "Upper wick",
      requirement: `≤ ${cfg.maxUpperWickPct}% of range`,
      actual: upperWickPct !== null ? `${upperWickPct.toFixed(1)}%` : "—",
      passed: upperWickPct !== null && upperWickPct <= cfg.maxUpperWickPct,
    },
    {
      id: 3,
      name: "Candle range",
      requirement: `> 0 & < ${cfg.atrRangeMult} × ATR(${cfg.atrPeriod})`,
      actual:
        range !== null && atr !== null
          ? `${range.toFixed(2)} vs ${(cfg.atrRangeMult * atr).toFixed(2)} (ATR ${atr.toFixed(2)})`
          : "Need ATR warmup",
      passed: range !== null && range > 0 && atr !== null && atr > 0 && range < cfg.atrRangeMult * atr,
    },
    {
      id: 4,
      name: `SuperTrend (${cfg.stPeriod}, ${cfg.stMultiplier})`,
      requirement: `${label} close > ST`,
      actual: candle && st ? `${fmtPrice(candle.close)} vs ${fmtPrice(st.value)}` : "Need ST warmup",
      passed: !!candle && !!st && candle.close > st.value,
    },
    {
      id: 5,
      name: "VWAP",
      requirement: `${label} close > VWAP`,
      actual: candle && vwap !== null ? `${fmtPrice(candle.close)} vs ${fmtPrice(vwap)}` : "—",
      passed: !!candle && vwap !== null && candle.close > vwap,
    },
    {
      id: 6,
      name: "Previous candle high",
      requirement: `${label} close > Ref(H, -1)`,
      actual: candle && prevCandleHigh !== null ? `${fmtPrice(candle.close)} vs ${fmtPrice(prevCandleHigh)}` : "—",
      passed: !!candle && prevCandleHigh !== null && candle.close > prevCandleHigh,
    },
    {
      id: 7,
      name: `5-strike ${side} basket %`,
      requirement: `> +${cfg.minPremiumChangePct}%`,
      actual: hasBaseData ? fmtPctSigned(ownBasketPct) : "Awaiting 09:15 base",
      passed: hasBaseData && ownBasketPct > cfg.minPremiumChangePct,
    },
    {
      id: 8,
      name: `5-strike ${oppSide} basket %`,
      requirement: `< ${cfg.oppMaxChangePct}%`,
      actual: hasBaseData ? fmtPctSigned(oppBasketPct) : "Awaiting 09:15 base",
      passed: hasBaseData && oppBasketPct < cfg.oppMaxChangePct,
    },
    {
      id: 9,
      name: `${side} basket 2-of-3 rising`,
      requirement: `${side}_PC_2UP ≥ 2 of last 3 bars`,
      actual: `${ownUpCount3}/3 bars up`,
      passed: hasBaseData && own2Up,
    },
    {
      id: 10,
      name: `${oppSide} basket 2-of-3 falling`,
      requirement: `${oppSide}_PC_2DN ≥ 2 of last 3 bars`,
      actual: `${oppDnCount3}/3 bars down`,
      passed: hasBaseData && opp2Dn,
    },
    {
      id: 11,
      name: "Intraday OI dominance (5 strikes)",
      requirement: isCe ? "PUT OI chg > CALL OI chg" : "CALL OI chg > PUT OI chg",
      actual: hasBaseData ? `PE ${fmtOiLakhs(peOiChange)} vs CE ${fmtOiLakhs(ceOiChange)}` : "Awaiting base OI",
      passed: oiPassed,
    },
  ];
  const buyChecks: ConditionCheck[] = rawChecks.map((c) => ({
    ...c,
    enabled: isConditionEnabled(cfg, c.id),
  }));

  // Dynamic VIX/ATR multipliers
  const atrSafe = Math.max(0.01, atr ?? 0.01);
  const targetAtrMult = computeVixTargetMult(
    vix,
    cfg.targetPercentage,
    isCe ? 0.5 : cfg.putFallbackAtrMult,
  );

  // S/R Filter Distance & Exact Active Levels per 281126 CALL vs PUT AFLs:
  // - CALL S/R distance = Floor(Min(ATR * Mult, srFilterCapPoints)) [cap 20]
  //   Filter 1 levels (CALL_SR_BLOCK, lines 2745-2757): CE PDH/PDL/PDC, PE PDH/PDL/PDC, PE OP
  //   Filter 2 levels (CALL_SR_PUT_BLOCK, lines 2902-2914): CE PDH/PDL/PDC, PE PDH/PDL/PDC, PE OP
  // - PUT S/R distance = FIXED putSrFilterCapPoints [cap 30, line 2566]
  //   Filter 1 levels (PUT_SR_PUT_BLOCK, lines 2693-2703): PE PDH/PDL/PDC, Paired-CE PDL/PDC, Paired-CE DH(N-back)
  //   Filter 2 levels (PUT_SR_CALL_BLOCK, lines 2874-2882): Paired-CE PDH/PDL/PDC, PE PDH/PDL
  const srTargetDist = isCe
    ? Math.floor(Math.min(atrSafe * targetAtrMult, cfg.srFilterCapPoints))
    : cfg.putSrFilterCapPoints;

  const entryPrice = candle?.close ?? null;
  const oppClose = oppCandleForSr?.close ?? null;

  const filter1Levels: NamedLevel[] = isCe
    ? [
        { label: "CE PDH", value: ceLevels.prevDayHigh },
        { label: "CE PDL", value: ceLevels.prevDayLow },
        { label: "CE PDC", value: ceLevels.prevDayClose },
        { label: "PE PDH", value: peLevels.prevDayHigh },
        { label: "PE PDL", value: peLevels.prevDayLow },
        { label: "PE PDC", value: peLevels.prevDayClose },
        { label: "PE OP", value: peLevels.dayOpen },
      ]
    : [
        { label: "PE PDH", value: peLevels.prevDayHigh },
        { label: "PE PDL", value: peLevels.prevDayLow },
        { label: "PE PDC", value: peLevels.prevDayClose },
        { label: "CE PDL", value: pairedCallLevels.prevDayLow },
        { label: "CE PDC", value: pairedCallLevels.prevDayClose },
        { label: "CE DH", value: pairedCallLevels.dayHighNBack },
      ];

  const filter2Levels: NamedLevel[] = isCe
    ? filter1Levels
    : [
        { label: "CE PDH", value: pairedCallLevels.prevDayHigh },
        { label: "CE PDL", value: pairedCallLevels.prevDayLow },
        { label: "CE PDC", value: pairedCallLevels.prevDayClose },
        { label: "PE PDH", value: peLevels.prevDayHigh },
        { label: "PE PDL", value: peLevels.prevDayLow },
      ];

  const sr1BlockedBy =
    entryPrice !== null && srTargetDist > 0
      ? findBlockingLevelsAbove(entryPrice, entryPrice + srTargetDist, filter1Levels)
      : [];
  const sr2BlockedBy =
    oppClose !== null && srTargetDist > 0
      ? findBlockingLevelsBelow(oppClose, oppClose - srTargetDist, filter2Levels)
      : [];

  // Own primary S/R filter switch + opposite leg S/R filter switch
  const ownSrEnabled = isCe ? cfg.callSrFilter : cfg.putSrFilter;
  const oppSrEnabled = isCe ? cfg.putSrFilter : cfg.callSrFilter;
  const srFilter1Passed = !ownSrEnabled || sr1BlockedBy.length === 0;
  const srFilter2Passed = !oppSrEnabled || oppClose === null || sr2BlockedBy.length === 0;
  const srOk = srFilter1Passed && srFilter2Passed;

  // Trade Window: CALL starts 09:20, PUT starts 09:35 (both end 14:45)
  const startStr = isCe ? cfg.tradeStartTime : cfg.putTradeStartTime;
  const startNum = parseHhmmToNum(startStr, isCe ? 920 : 935);
  const endNum = parseHhmmToNum(cfg.tradeEndTime, 1445);
  const candleTimeNum = candle ? toIstParts(candle.time).hhmmNum : 0;
  const tradeTimeAllowed = !!candle && candleTimeNum >= startNum && candleTimeNum <= endNum;

  const enabledChecks = buyChecks.filter((c) => c.enabled);
  const passedCount = enabledChecks.filter((c) => c.passed).length;
  const totalCount = enabledChecks.length;
  const baseBuyPassed = totalCount > 0 && passedCount === totalCount;
  const buyTriggered = baseBuyPassed && srOk && tradeTimeAllowed;

  const stBearish = !!candle && !!st && (candle.close < st.value || st.direction === -1);
  const redCandle = !!candle && candle.close < candle.open;
  const belowVwap = !!candle && vwap !== null && candle.close < vwap;
  const oiReversed = hasBaseData && (isCe ? ceOiChange > peOiChange : peOiChange > ceOiChange);

  const sellChecks: ConditionCheck[] = [
    {
      id: 1,
      name: `SuperTrend (${cfg.stPeriod}, ${cfg.stMultiplier}) Bearish`,
      requirement: `${label} close < ST`,
      actual: candle && st ? `${fmtPrice(candle.close)} vs ${fmtPrice(st.value)}` : "—",
      passed: stBearish,
      enabled: true,
    },
    {
      id: 2,
      name: "Red candle (cooldown reset)",
      requirement: `${label} close < ${label} open`,
      actual: candle ? `${fmtPrice(candle.close)} vs ${fmtPrice(candle.open)}` : "—",
      passed: redCandle,
      enabled: true,
    },
    {
      id: 3,
      name: "Below VWAP",
      requirement: `${label} close < VWAP`,
      actual: candle && vwap !== null ? `${fmtPrice(candle.close)} vs ${fmtPrice(vwap)}` : "—",
      passed: belowVwap,
      enabled: true,
    },
    {
      id: 4,
      name: `${oppLabel} OI dominance lost`,
      requirement: isCe ? "CE OI chg > PE OI chg" : "PE OI chg > CE OI chg",
      actual: hasBaseData ? `PE ${fmtOiLakhs(peOiChange)} vs CE ${fmtOiLakhs(ceOiChange)}` : "—",
      passed: oiReversed,
      enabled: true,
    },
  ];

  const sellTriggered = !buyTriggered && stBearish && (redCandle || belowVwap);
  const action: SignalAction = buyTriggered ? "BUY" : sellTriggered ? "SELL" : "WAIT";

  const projectedSl = entryPrice !== null && atr !== null ? Math.max(0.05, entryPrice - atrSafe * cfg.initialSlAtrMult) : null;
  const projectedTg =
    entryPrice !== null && atr !== null
      ? !isCe && cfg.putTargetMode === "manual"
        ? cfg.putManualTargetPrice
        : entryPrice + Math.floor(Math.min(atrSafe * targetAtrMult, cfg.targetCapPoints))
      : null;

  return {
    side,
    strike,
    action,
    passedCount,
    totalCount,
    baseBuyPassed,
    srOk,
    tradeTimeAllowed,
    srFilter1Passed,
    srFilter2Passed,
    sr1BlockedBy,
    sr2BlockedBy,
    tradeWindowStr: `${startStr}–${cfg.tradeEndTime}`,
    buyChecks,
    sellChecks,
    sellTriggered,
    projectedLevels: {
      entry: entryPrice,
      initialSl: projectedSl,
      target: projectedTg,
      targetAtrMult,
      srTargetDist,
    },
    metrics: {
      ltp: candle?.close ?? 0,
      open: candle?.open ?? null,
      prevCandleHigh,
      atr,
      superTrend: st?.value ?? null,
      superTrendDir: st?.direction ?? null,
      vwap,
      upperWickPct,
      candleRange: range,
      ownBasketPct,
      oppBasketPct,
      ownUpCount3,
      oppDnCount3,
      dailyLevels: ownLevels,
    },
  };
}

/** Evaluate CALL & PUT signals for a single snapshot / bar using 281126 CALL & PUT AFL rules. */
export function evaluateSignals(input: SnapshotEvalInput): { call: SideEvaluation; put: SideEvaluation } {
  const cfg = input.config ?? DEFAULT_SIGNAL_CONFIG;
  const pairedCallLv = input.pairedCallLevels ?? input.ceLevels;
  const oppCallForPut = input.pairedCallCandle !== undefined ? input.pairedCallCandle : input.ceCandle;

  const call = evaluateOneSide({
    side: "CE",
    strike: input.ceStrike,
    candle: input.ceCandle,
    oppCandleForSr: input.peCandle,
    prevCandleHigh: input.cePrevCandleHigh,
    atr: input.ceAtr,
    st: input.ceSt,
    vwap: input.ceVwap,
    ownLevels: input.ceLevels,
    ceLevels: input.ceLevels,
    peLevels: input.peLevels,
    pairedCallLevels: pairedCallLv,
    ownBasketPct: input.ceBasketPct,
    oppBasketPct: input.peBasketPct,
    own2Up: input.ce2Up,
    opp2Dn: input.pe2Dn,
    ownUpCount3: input.ceUpCount3,
    oppDnCount3: input.peDnCount3,
    ceOiChange: input.ceOiChange,
    peOiChange: input.peOiChange,
    hasBaseData: input.hasBaseData,
    vix: input.vix,
    cfg,
  });

  const put = evaluateOneSide({
    side: "PE",
    strike: input.peStrike,
    candle: input.peCandle,
    oppCandleForSr: oppCallForPut,
    prevCandleHigh: input.pePrevCandleHigh,
    atr: input.peAtr,
    st: input.peSt,
    vwap: input.peVwap,
    ownLevels: input.peLevels,
    ceLevels: input.ceLevels,
    peLevels: input.peLevels,
    pairedCallLevels: pairedCallLv,
    ownBasketPct: input.peBasketPct,
    oppBasketPct: input.ceBasketPct,
    own2Up: input.pe2Up,
    opp2Dn: input.ce2Dn,
    ownUpCount3: input.peUpCount3,
    oppDnCount3: input.ceDnCount3,
    ceOiChange: input.ceOiChange,
    peOiChange: input.peOiChange,
    hasBaseData: input.hasBaseData,
    vix: input.vix,
    cfg,
  });

  return { call, put };
}

// ── 5-State Trade State Machine (exact port of CALL & PUT 281126 State 0 -> 4 -> 1 -> 2/3) ──

export type TradeExitType = "TG" | "TSL" | "SL" | "FORCE";

export interface IntradayTradeEvent {
  id: string;
  time: number;
  timeIst: string;
  side: "CE" | "PE";
  action: "BUY" | "FILL" | "SELL";
  exitType?: TradeExitType;
  strike: number;
  price: number;
  entryPrice?: number;
  initialSl?: number;
  target?: number;
  tsl?: number;
  pnlPoints?: number;
  pnlPct?: number;
  reason: string;
}

export interface ActiveTradeState {
  side: "CE" | "PE";
  strike: number;
  status: "OPEN" | "PENDING_NEXT_OPEN";
  signalBarIdx: number;
  entryBarIdx: number;
  entryTimeIst: string;
  entryPrice: number;
  initialSl: number;
  target: number;
  tsl: number;
  highestHigh: number;
  nearTargetActive: boolean;
  protectionTsl: number;
}

interface PendingOrderSpec {
  signalBarIdx: number;
  signalTime: number;
  signalTimeIst: string;
  atr: number;
  targetMult: number;
  initialSlMult: number;
  targetCap: number;
}

interface SideScannerState {
  tradeState: 0 | 1 | 2 | 3 | 4; // 0=idle, 1=open, 2=cooldown(wait red), 3=ready, 4=pending next candle OPEN
  pending: PendingOrderSpec | null;
  active: ActiveTradeState | null;
}

/**
 * Scan today's 5m CE & PE bars sequentially using the exact 281126 AFL 5-state machine:
 *  - State 0/3 -> signal confirmed -> enters State 4 (`FINAL_*_BUY = 1`, locks ATR & VIX multiplier)
 *  - State 4 -> on next bar enters at `Open[i]` (`TradeEntry`), calculates SL & Target from `Open[i]`, sets State 1
 *  - State 1 -> entry candle excluded from exits/TSL; later candles track Equal-Move TSL, 95%/90% Near-Target
 *               Protection, Target (50-pt cap / Manual on PUT), Force Exit (15:15 IST), Initial SL
 *  - State 2/3 -> red-candle cooldown before re-entry
 */
export function scanIntradayTrades(params: {
  ceStrike: number;
  peStrike: number;
  sessionDateIst: string;
  ceCandles: OptionCandle[];
  peCandles: OptionCandle[];
  /** Paired CALL candles for PUT S/R filter (PUT_STRIKE - 100 CE); defaults to ceCandles if omitted */
  pairedCallCandles?: OptionCandle[];
  basketSeries: BasketBarPoint[];
  vix: number | null;
  config?: SignalConfig;
  /** Optional point-in-time cutoff for Slide/Play replay (excludes candles after maxTime). */
  maxTime?: number;
}): { events: IntradayTradeEvent[]; activeCall: ActiveTradeState | null; activePut: ActiveTradeState | null } {
  const cfg = params.config ?? DEFAULT_SIGNAL_CONFIG;
  const maxTime = params.maxTime;
  const ceSorted = [...params.ceCandles]
    .filter((c) => maxTime === undefined || c.time <= maxTime)
    .sort((a, b) => a.time - b.time);
  const peSorted = [...params.peCandles]
    .filter((c) => maxTime === undefined || c.time <= maxTime)
    .sort((a, b) => a.time - b.time);
  const pairedSorted = [...(params.pairedCallCandles ?? params.ceCandles)]
    .filter((c) => maxTime === undefined || c.time <= maxTime)
    .sort((a, b) => a.time - b.time);

  const ceAtrArr = computeAtr(ceSorted, cfg.atrPeriod);
  const peAtrArr = computeAtr(peSorted, cfg.atrPeriod);
  const ceStArr = computeSuperTrend(ceSorted, cfg.stPeriod, cfg.stMultiplier);
  const peStArr = computeSuperTrend(peSorted, cfg.stPeriod, cfg.stMultiplier);
  const ceVwapArr = computeSessionVwap(ceSorted, params.sessionDateIst);
  const peVwapArr = computeSessionVwap(peSorted, params.sessionDateIst);

  const baseCeLevels = computeDailyLevels(ceSorted, params.sessionDateIst, cfg.srCandlesBack);
  const basePeLevels = computeDailyLevels(peSorted, params.sessionDateIst, cfg.srCandlesBack);
  const basePairedLevels = computeDailyLevels(pairedSorted, params.sessionDateIst, cfg.srCandlesBack);
  const pairedDhNBackArr = computeRunningDayHighNBack(pairedSorted, cfg.srCandlesBack);

  const ceByTime = new Map<number, number>();
  const peByTime = new Map<number, number>();
  const pairedByTime = new Map<number, number>();
  ceSorted.forEach((c, i) => ceByTime.set(c.time, i));
  peSorted.forEach((c, i) => peByTime.set(c.time, i));
  pairedSorted.forEach((c, i) => pairedByTime.set(c.time, i));

  const basketByTime = new Map<number, BasketBarPoint>(params.basketSeries.map((b) => [b.time, b]));
  const timesSet = new Set<number>();
  for (const c of ceSorted) if (toIstParts(c.time).date === params.sessionDateIst) timesSet.add(c.time);
  for (const p of peSorted) if (toIstParts(p.time).date === params.sessionDateIst) timesSet.add(p.time);
  const sessionTimes = [...timesSet].sort((a, b) => a - b);

  const callMult = computeVixTargetMult(params.vix, cfg.targetPercentage, 0.5);
  const putMult = computeVixTargetMult(params.vix, cfg.targetPercentage, cfg.putFallbackAtrMult);
  const forceExitNum = parseHhmmToNum(cfg.forceExitTime, 1515);

  const ceMachine: SideScannerState = { tradeState: 0, pending: null, active: null };
  const peMachine: SideScannerState = { tradeState: 0, pending: null, active: null };
  const events: IntradayTradeEvent[] = [];

  for (let barStep = 0; barStep < sessionTimes.length; barStep++) {
    const t = sessionTimes[barStep];
    const parts = toIstParts(t);
    const ceIdx = ceByTime.get(t);
    const peIdx = peByTime.get(t);
    const pairedIdx = pairedByTime.get(t);
    const ceBar = ceIdx !== undefined ? ceSorted[ceIdx] : null;
    const peBar = peIdx !== undefined ? peSorted[peIdx] : null;
    const pairedBar = pairedIdx !== undefined ? pairedSorted[pairedIdx] : ceBar;
    const basket = basketByTime.get(t);

    const pairedLevelsAtBar: DailyLevels = {
      ...basePairedLevels,
      dayHighNBack: pairedIdx !== undefined ? pairedDhNBackArr[pairedIdx] : basePairedLevels.dayHighNBack,
    };

    const evalRes = evaluateSignals({
      ceStrike: params.ceStrike,
      peStrike: params.peStrike,
      ceCandle: ceBar,
      peCandle: peBar,
      pairedCallCandle: pairedBar,
      cePrevCandleHigh: ceIdx !== undefined && ceIdx > 0 ? ceSorted[ceIdx - 1].high : null,
      pePrevCandleHigh: peIdx !== undefined && peIdx > 0 ? peSorted[peIdx - 1].high : null,
      ceAtr: ceIdx !== undefined ? ceAtrArr[ceIdx] : null,
      peAtr: peIdx !== undefined ? peAtrArr[peIdx] : null,
      ceSt: ceIdx !== undefined ? ceStArr[ceIdx] : null,
      peSt: peIdx !== undefined ? peStArr[peIdx] : null,
      ceVwap: ceIdx !== undefined ? ceVwapArr[ceIdx] : null,
      peVwap: peIdx !== undefined ? peVwapArr[peIdx] : null,
      ceLevels: baseCeLevels,
      peLevels: basePeLevels,
      pairedCallLevels: pairedLevelsAtBar,
      ceBasketPct: basket?.cePriceChangePct ?? 0,
      peBasketPct: basket?.pePriceChangePct ?? 0,
      ce2Up: basket?.ce2Up ?? false,
      pe2Dn: basket?.pe2Dn ?? false,
      pe2Up: basket?.pe2Up ?? false,
      ce2Dn: basket?.ce2Dn ?? false,
      ceUpCount3: basket?.ceUpCount3 ?? 0,
      peDnCount3: basket?.peDnCount3 ?? 0,
      peUpCount3: basket?.peUpCount3 ?? 0,
      ceDnCount3: basket?.ceDnCount3 ?? 0,
      ceOiChange: basket?.ceOiChange ?? 0,
      peOiChange: basket?.peOiChange ?? 0,
      hasBaseData: !!basket,
      vix: params.vix,
      config: cfg,
    });

    const stepSide = (
      side: "CE" | "PE",
      strike: number,
      machine: SideScannerState,
      bar: OptionCandle | null,
      barIdx: number | undefined,
      bars: OptionCandle[],
      atrVal: number | null,
      vixMultVal: number,
      sideEval: SideEvaluation,
    ) => {
      if (!bar || barIdx === undefined) return;
      const isRed = bar.close < bar.open;

      // STATE 0 / STATE 3 -> Confirm signal -> STATE 4 (Pending next-candle OPEN)
      if (machine.tradeState === 0 || machine.tradeState === 3) {
        if (sideEval.action === "BUY") {
          const tAtr = Math.max(0.01, atrVal ?? 0.01);
          machine.pending = {
            signalBarIdx: barIdx,
            signalTime: t,
            signalTimeIst: parts.hhmm,
            atr: tAtr,
            targetMult: vixMultVal,
            initialSlMult: cfg.initialSlAtrMult,
            targetCap: cfg.targetCapPoints,
          };
          machine.tradeState = 4;
          events.push({
            id: `${side}-BUY-${t}`,
            time: t,
            timeIst: parts.hhmm,
            side,
            action: "BUY",
            strike,
            price: bar.close,
            reason: `${sideEval.passedCount}/${sideEval.totalCount} ${side === "CE" ? "CALL" : "PUT"} Signal confirmed (enter next candle OPEN)`,
          });
        }
        return;
      }

      // STATE 4 -> Enter at NEXT candle OPEN -> STATE 1
      if (machine.tradeState === 4 && machine.pending) {
        const p = machine.pending;
        if (bar.open > 0) {
          const entry = bar.open;
          const sl = entry - p.atr * p.initialSlMult;
          const tg =
            side === "PE" && cfg.putTargetMode === "manual"
              ? cfg.putManualTargetPrice
              : entry + Math.floor(Math.min(p.atr * p.targetMult, p.targetCap));

          machine.active = {
            side,
            strike,
            status: "OPEN",
            signalBarIdx: p.signalBarIdx,
            entryBarIdx: barIdx,
            entryTimeIst: parts.hhmm,
            entryPrice: entry,
            initialSl: sl,
            target: tg,
            tsl: sl,
            highestHigh: entry,
            nearTargetActive: false,
            protectionTsl: sl,
          };
          machine.pending = null;
          machine.tradeState = 1;

          events.push({
            id: `${side}-FILL-${t}`,
            time: t,
            timeIst: parts.hhmm,
            side,
            action: "FILL",
            strike,
            price: entry,
            entryPrice: entry,
            initialSl: sl,
            target: tg,
            tsl: sl,
            reason: `Filled at OPEN ₹${entry.toFixed(2)} (SL ₹${sl.toFixed(1)}, TG ₹${tg.toFixed(1)})`,
          });
        }
        return;
      }

      // STATE 1 -> Trade Active (entry bar excluded from TSL advancement & exits)
      if (machine.tradeState === 1 && machine.active) {
        const st = machine.active;
        if (barIdx > st.entryBarIdx + 1 && bars[barIdx - 1]) {
          st.highestHigh = Math.max(st.highestHigh, bars[barIdx - 1].high);
        }
        const favorableMove = Math.max(0, st.highestHigh - st.entryPrice);
        st.tsl = Math.max(st.tsl, st.initialSl + favorableMove);

        const tDist = st.target - st.entryPrice;
        if (
          barIdx > st.entryBarIdx &&
          cfg.nearTargetEnable &&
          !st.nearTargetActive &&
          tDist > 0 &&
          bar.high >= st.entryPrice + (tDist * cfg.nearTargetActivationPct) / 100
        ) {
          st.nearTargetActive = true;
          st.protectionTsl = st.entryPrice + (tDist * cfg.nearTargetLockPct) / 100;
          st.tsl = Math.max(st.tsl, st.protectionTsl);
        } else if (st.nearTargetActive) {
          st.tsl = Math.max(st.tsl, st.protectionTsl);
        }

        if (barIdx > st.entryBarIdx) {
          const isClosedBar = barStep < sessionTimes.length - 1;
          const tslTriggered =
            (cfg.tslEnable &&
              st.tsl > st.initialSl &&
              ((cfg.tslExitMode === "candle-close" && isClosedBar && bar.close < st.tsl) ||
                (cfg.tslExitMode === "touch" && bar.low <= st.tsl))) ||
            (st.nearTargetActive && bar.low <= st.tsl);

          let exitType: TradeExitType | null = null;
          let exitPrice = bar.close;
          let reason = "";

          if (parts.hhmmNum >= forceExitNum) {
            exitType = "FORCE";
            exitPrice = bar.close;
            reason = `Force Exit (${cfg.forceExitTime} IST)`;
          } else if (bar.high >= st.target) {
            exitType = "TG";
            exitPrice = st.target;
            reason = `Target ₹${st.target.toFixed(1)} hit`;
          } else if (tslTriggered) {
            exitType = "TSL";
            const nearHit = st.nearTargetActive && bar.low <= st.tsl;
            exitPrice = nearHit || cfg.tslExitMode === "touch" ? st.tsl : bar.close;
            reason = nearHit
              ? `Near-Target Protection TSL (₹${st.tsl.toFixed(1)})`
              : `Equal-Move TSL (₹${st.tsl.toFixed(1)})`;
          } else if (bar.low <= st.initialSl) {
            exitType = "SL";
            exitPrice = st.initialSl;
            reason = `Initial SL ₹${st.initialSl.toFixed(1)} hit`;
          }

          if (exitType) {
            const pnlPoints = exitPrice - st.entryPrice;
            const pnlPct = st.entryPrice > 0 ? (pnlPoints / st.entryPrice) * 100 : 0;
            events.push({
              id: `${side}-${exitType}-${t}`,
              time: t,
              timeIst: parts.hhmm,
              side,
              action: "SELL",
              exitType,
              strike,
              price: exitPrice,
              entryPrice: st.entryPrice,
              initialSl: st.initialSl,
              target: st.target,
              tsl: st.tsl,
              pnlPoints,
              pnlPct,
              reason,
            });
            machine.active = null;
            machine.tradeState = isRed ? 3 : 2;
          }
        }
        return;
      }

      // STATE 2 -> Wait for one RED option candle before permitting next BUY
      if (machine.tradeState === 2) {
        if (isRed) machine.tradeState = 3;
      }
    };

    stepSide(
      "CE",
      params.ceStrike,
      ceMachine,
      ceBar,
      ceIdx,
      ceSorted,
      ceIdx !== undefined ? ceAtrArr[ceIdx] : null,
      callMult,
      evalRes.call,
    );
    stepSide(
      "PE",
      params.peStrike,
      peMachine,
      peBar,
      peIdx,
      peSorted,
      peIdx !== undefined ? peAtrArr[peIdx] : null,
      putMult,
      evalRes.put,
    );
  }

  const pendingToActive = (m: SideScannerState, side: "CE" | "PE", strike: number): ActiveTradeState | null => {
    if (m.active) return m.active;
    if (m.tradeState === 4 && m.pending) {
      const est = m.pending;
      return {
        side,
        strike,
        status: "PENDING_NEXT_OPEN",
        signalBarIdx: est.signalBarIdx,
        entryBarIdx: est.signalBarIdx + 1,
        entryTimeIst: est.signalTimeIst,
        entryPrice: 0,
        initialSl: 0,
        target: 0,
        tsl: 0,
        highestHigh: 0,
        nearTargetActive: false,
        protectionTsl: 0,
      };
    }
    return null;
  };

  return {
    events: events.reverse(),
    activeCall: pendingToActive(ceMachine, "CE", params.ceStrike),
    activePut: pendingToActive(peMachine, "PE", params.peStrike),
  };
}

// ── Backtest Analytics & Session Date Helpers ──

export interface BacktestStats {
  totalSignals: number;
  completedTrades: number;
  openTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnlPoints: number;
  avgPnlPct: number;
  grossProfitPoints: number;
  grossLossPoints: number;
  profitFactor: number | null;
  maxDrawdownPoints: number;
  bestTradePoints: number | null;
  worstTradePoints: number | null;
  callTrades: number;
  putTrades: number;
  exitCounts: Record<TradeExitType, number>;
}

/**
 * Compute session backtest performance metrics from chronological trade events.
 * Uses only closed trades (action === "SELL") for realized P&L, win rate, profit factor, and drawdown.
 */
export function computeBacktestStats(
  events: IntradayTradeEvent[],
  activeCall: ActiveTradeState | null = null,
  activePut: ActiveTradeState | null = null,
): BacktestStats {
  const chronological = [...events].reverse();
  const closed = chronological.filter((e) => e.action === "SELL" && typeof e.pnlPoints === "number");
  const buySignals = chronological.filter((e) => e.action === "BUY");

  let wins = 0;
  let losses = 0;
  let netPnlPoints = 0;
  let sumPnlPct = 0;
  let grossProfitPoints = 0;
  let grossLossPoints = 0;
  let peak = 0;
  let maxDrawdownPoints = 0;
  let bestTradePoints: number | null = null;
  let worstTradePoints: number | null = null;
  let callTrades = 0;
  let putTrades = 0;

  const exitCounts: Record<TradeExitType, number> = {
    TG: 0,
    TSL: 0,
    SL: 0,
    FORCE: 0,
  };

  for (const t of closed) {
    const pts = t.pnlPoints ?? 0;
    const pct = t.pnlPct ?? 0;
    netPnlPoints += pts;
    sumPnlPct += pct;

    if (pts > 0) {
      wins += 1;
      grossProfitPoints += pts;
    } else if (pts < 0) {
      losses += 1;
      grossLossPoints += Math.abs(pts);
    }

    if (t.side === "CE") callTrades += 1;
    else putTrades += 1;

    if (t.exitType) exitCounts[t.exitType] += 1;

    if (bestTradePoints === null || pts > bestTradePoints) bestTradePoints = pts;
    if (worstTradePoints === null || pts < worstTradePoints) worstTradePoints = pts;

    if (netPnlPoints > peak) peak = netPnlPoints;
    const dd = peak - netPnlPoints;
    if (dd > maxDrawdownPoints) maxDrawdownPoints = dd;
  }

  const completedTrades = closed.length;
  const openTrades =
    (activeCall?.status === "OPEN" ? 1 : 0) + (activePut?.status === "OPEN" ? 1 : 0);

  return {
    totalSignals: buySignals.length,
    completedTrades,
    openTrades,
    wins,
    losses,
    winRatePct: completedTrades > 0 ? (wins / completedTrades) * 100 : 0,
    netPnlPoints,
    avgPnlPct: completedTrades > 0 ? sumPnlPct / completedTrades : 0,
    grossProfitPoints,
    grossLossPoints,
    profitFactor:
      grossLossPoints > 0
        ? grossProfitPoints / grossLossPoints
        : grossProfitPoints > 0
          ? Infinity
          : null,
    maxDrawdownPoints,
    bestTradePoints,
    worstTradePoints,
    callTrades,
    putTrades,
    exitCounts,
  };
}

/** Return unique IST dates (YYYY-MM-DD) sorted newest-first from candles. */
export function extractSessionDates(candles: OptionCandle[]): string[] {
  const dates = new Set<string>();
  for (const c of candles) {
    const d = toIstParts(c.time).date;
    if (d) dates.add(d);
  }
  return [...dates].sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
}

// ── Simulated Replay Session (for offline / after-hours testing) ──

export type ReplayScenario = "call-buy" | "put-buy" | "sell-exit";

export interface SimulatedSessionData {
  sessionDateIst: string;
  vix: number;
  indexCandles: OptionCandle[];
  strikes: number[];
  centerStrike: number;
  ceStrike: number;
  peStrike: number;
  candlesByStrike: BasketCandlesByStrike;
  baseOi: BaseOiMap;
  chain: OptionData[];
}

/** Deterministic 5-strike session replay fixture implementing 281126 CALL & PUT AFL rules. */
export function buildSimulatedSession(scenario: ReplayScenario, sessionDateIst: string): SimulatedSessionData {
  const today0915 = Math.floor(Date.parse(`${sessionDateIst}T09:15:00+05:30`) / 1000);
  const prevDay0915 = today0915 - 86_400;
  const vix = 14.5;

  // NIFTY 09:15 close = 24835 -> Floor(100) = 24800 CE, Ceil(100) = 24900 PE, Paired PUT S/R CALL = 24800 CE
  const indexCandles: OptionCandle[] = [
    { time: today0915, open: 24790, high: 24848, low: 24785, close: 24835, volume: 110000 },
    { time: today0915 + 300, open: 24835, high: 24870, low: 24825, close: 24860, volume: 125000 },
  ];

  const centerStrike = 24800;
  const ceStrike = 24800;
  const peStrike = 24900;
  const strikes = getOiStrikeBand(centerStrike, 2, true, 100); // [24600, 24700, 24800, 24900, 25000]

  const candlesByStrike: BasketCandlesByStrike = {};
  const baseOi: BaseOiMap = {};
  const chain: OptionData[] = [];

  for (const s of strikes) {
    const dist = (s - centerStrike) / 100;
    const ceCandles: OptionCandle[] = [];
    const peCandles: OptionCandle[] = [];

    // 16 prior-day bars kept cleanly below current & opposite leg - 30 S/R buffer so S/R filters pass cleanly
    for (let i = 0; i < 16; i++) {
      const t = prevDay0915 + i * 300;
      ceCandles.push({ time: t, open: 58, high: 66, low: 52, close: 60, volume: 45000, oi: 15_00_000 });
      peCandles.push({ time: t, open: 56, high: 64, low: 50, close: 58, volume: 44000, oi: 15_50_000 });
    }

    const baseCeOi = 18_00_000 + Math.max(0, dist) * 2_00_000;
    const basePeOi = 18_50_000 + Math.max(0, -dist) * 2_00_000;
    let ceBasePrice = 0;
    let peBasePrice = 0;

    // 10 intraday bars: bar 0 = 09:15 .. bar 9 = 10:00 IST (passes both CALL >=09:20 and PUT >=09:35 windows)
    for (let i = 0; i < 10; i++) {
      const t = today0915 + i * 300;
      const scale = Math.max(0.55, 1 - dist * 0.16);
      const pScale = Math.max(0.55, 1 + dist * 0.16);

      let ceO = 140;
      let ceH = 144;
      let ceL = 138;
      let ceC = 142;
      let peO = 140;
      let peH = 144;
      let peL = 138;
      let peC = 140;
      let ceOi = baseCeOi;
      let peOi = basePeOi;

      if (scenario === "call-buy") {
        // Day Open kept near 139, prior-day levels near 98..112 so no S/R blocks 165 -> 185
        const stepC = 142 + i * 2.8;
        ceO = i === 0 ? 139 : stepC - 2.2;
        ceC = i === 0 ? 142 : stepC + 1.2;
        ceH = ceC + 0.8;
        ceL = ceO - 1.5;

        const stepP = 140 - i * 2.4;
        peO = i === 0 ? 142 : stepP + 1.5;
        peC = i === 0 ? 140 : stepP - 1.2;
        peH = peO + 1.2;
        peL = peC - 1.0;

        ceOi = baseCeOi + i * 14_000;
        peOi = basePeOi + i * 58_000;
      } else if (scenario === "put-buy") {
        const stepC = 142 - i * 2.5;
        ceO = i === 0 ? 144 : stepC + 1.5;
        ceC = i === 0 ? 142 : stepC - 1.2;
        ceH = ceO + 1.2;
        ceL = ceC - 1.0;

        const stepP = 140 + i * 2.9;
        peO = i === 0 ? 137 : stepP - 2.2;
        peC = i === 0 ? 140 : stepP + 1.3;
        peH = peC + 0.8;
        peL = peO - 1.5;

        ceOi = baseCeOi + i * 56_000;
        peOi = basePeOi + i * 12_000;
      } else {
        // sell-exit: CE confirms BUY at bar 5 -> enters at bar 6 OPEN (State 4 -> State 1) -> reverses & exits on bar 8/9
        const cPeak = i <= 6 ? 142 + i * 3.8 : 164 - (i - 6) * 9.5;
        ceO = i === 0 ? 139 : i <= 6 ? cPeak - 2.4 : cPeak + 4;
        ceC = i === 0 ? 142 : cPeak;
        ceH = Math.max(ceO, ceC) + 0.8;
        ceL = Math.min(ceO, ceC) - 1.5;

        const pVal = i <= 6 ? 140 - i * 2.0 : 128 + (i - 6) * 3.5;
        peO = i === 0 ? 142 : pVal - 1.0;
        peC = i === 0 ? 140 : pVal;
        peH = Math.max(peO, peC) + 1.5;
        peL = Math.min(peO, peC) - 1.5;

        ceOi = baseCeOi + (i <= 6 ? i * 12_000 : 72_000 + (i - 6) * 85_000);
        peOi = basePeOi + (i <= 6 ? i * 50_000 : 3_00_000 - (i - 6) * 30_000);
      }

      ceO = Number((ceO * scale).toFixed(2));
      ceH = Number((ceH * scale).toFixed(2));
      ceL = Number((ceL * scale).toFixed(2));
      ceC = Number((ceC * scale).toFixed(2));
      peO = Number((peO * pScale).toFixed(2));
      peH = Number((peH * pScale).toFixed(2));
      peL = Number((peL * pScale).toFixed(2));
      peC = Number((peC * pScale).toFixed(2));

      if (i === 0) {
        ceBasePrice = ceC;
        peBasePrice = peC;
      }

      ceCandles.push({ time: t, open: ceO, high: ceH, low: ceL, close: ceC, volume: 85000 + i * 9000, oi: ceOi });
      peCandles.push({ time: t, open: peO, high: peH, low: peL, close: peC, volume: 82000 + i * 8000, oi: peOi });
    }

    candlesByStrike[s] = { ce: ceCandles, pe: peCandles };
    const lastCe = ceCandles[ceCandles.length - 1];
    const lastPe = peCandles[peCandles.length - 1];
    baseOi[s] = { ceBaseOi: baseCeOi, peBaseOi: basePeOi, ceBasePrice, peBasePrice };

    chain.push({
      strikePrice: s,
      ce: {
        ltp: lastCe.close,
        oi: lastCe.oi ?? baseCeOi,
        oiChange: (lastCe.oi ?? baseCeOi) - baseCeOi,
        volume: 950000,
        iv: 13.5,
        delta: 0.5,
        gamma: 0.01,
        theta: -12,
        vega: 9,
        bidPrice: Number((lastCe.close - 0.1).toFixed(2)),
        askPrice: Number((lastCe.close + 0.1).toFixed(2)),
      },
      pe: {
        ltp: lastPe.close,
        oi: lastPe.oi ?? basePeOi,
        oiChange: (lastPe.oi ?? basePeOi) - basePeOi,
        volume: 920000,
        iv: 13.8,
        delta: -0.5,
        gamma: 0.01,
        theta: -12,
        vega: 9,
        bidPrice: Number((lastPe.close - 0.1).toFixed(2)),
        askPrice: Number((lastPe.close + 0.1).toFixed(2)),
      },
    });
  }

  return {
    sessionDateIst,
    vix,
    indexCandles,
    strikes,
    centerStrike,
    ceStrike,
    peStrike,
    candlesByStrike,
    baseOi,
    chain,
  };
}
