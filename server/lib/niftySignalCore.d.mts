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
 *     - CALL Window: 09:20–14:45 IST | PUT Window: 09:20–14:45 IST | Force Exit: 15:15 IST
 *     - CALL S/R distance: Floor(Min(ATR * VIXMult, 20)) across CE/PE PDH/PDL/PDC + PE Open
 *     - PUT S/R distance: Fixed 30 pts (PUT_SR_TargetCap) across active PE/Paired-CE levels
 *  4. 5-State Trade Engine (State 0 -> State 4 Next Candle Open Entry -> State 1 -> State 2/3):
 *     - BUY signal locks ATR/VIX multiplier on signal candle close; fill is NEXT candle OPEN.
 *     - Initial SL = Entry - (ATR * 1.50)
 *     - Auto Target = Entry + Floor(Min(ATR * VIXMult, 50))  (Target Cap = 50 pts)
 *     - Equal-Move TSL + 95%/90% Near-Target Profit Protection + Red-candle cooldown.
 */
export interface OptionLegData {
  ltp: number; oi: number; oiChange: number; volume: number; iv: number; delta: number; gamma: number; theta: number; vega: number; bidPrice: number; askPrice: number; change?: number; pChange?: number; prevClose?: number; bidQty?: number; askQty?: number; securityId?: string;
}
export interface OptionData { strikePrice: number; ce: OptionLegData; pe: OptionLegData; }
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
export type SignalTimeframe = "1m" | "3m" | "5m";
export type SignalTradeMode = "buy" | "sell";
export declare function timeframeMinutes(tf: SignalTimeframe): number;
export declare function timeframeSeconds(tf: SignalTimeframe): number;
export interface SignalConfig {
    /** Signal evaluation timeframe ("1m" | "3m" | "5m"); base data always remains the first 5m 09:15-09:20 candle */
    timeframe: SignalTimeframe;
    /** Execution mode: "buy" buys triggered CE/PE; "sell" checks same conditions and sells opposite leg of the same strike */
    tradeMode: SignalTradeMode;
    strikeInterval: number;
    strikesEachSide: number;
    exclude50StrikesInOi: boolean;
    tradeStartTime: string;
    putTradeStartTime: string;
    tradeEndTime: string;
    forceExitTime: string;
    tslEnable: boolean;
    tslExitMode: TslExitMode;
    nearTargetEnable: boolean;
    nearTargetActivationPct: number;
    nearTargetLockPct: number;
    /** Skip fixed Target exit & hold/trail via TSL while 5-strike PE OI[0] < PE OI[-2] && CE OI[0] < CE OI[-2] */
    extendTargetEnable: boolean;
    atrPeriod: number;
    stPeriod: number;
    stMultiplier: number;
    atrRangeMult: number;
    maxUpperWickPct: number;
    targetCapPoints: number;
    srFilterCapPoints: number;
    putSrFilterCapPoints: number;
    srCandlesBack: number;
    initialSlAtrMult: number;
    targetPercentage: number;
    putFallbackAtrMult: number;
    putTargetMode: PutTargetMode;
    putManualTargetPrice: number;
    callSrFilter: boolean;
    putSrFilter: boolean;
    minPremiumChangePct: number;
    oppMaxChangePct: number;
    /** Per-condition enable/disable switches (IDs 1..11) */
    enabledConditions: Record<number, boolean>;
}
export declare const DEFAULT_ENABLED_CONDITIONS: Record<number, boolean>;
export declare function isConditionEnabled(cfg: SignalConfig, id: number): boolean;
export declare const DEFAULT_SIGNAL_CONFIG: SignalConfig;
export interface IstParts {
    date: string;
    hh: number;
    mm: number;
    hhmm: string;
    hhmmNum: number;
}
/** Convert unix seconds to IST calendar date + hour/minute without relying on host TZ. */
export declare function toIstParts(unixSeconds: number): IstParts;
export declare function parseHhmmToNum(hhmm: string, fallbackNum: number): number;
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
export declare function roundToStrike(price: number, step?: number): number;
export declare function floorToStrike(price: number, step?: number): number;
export declare function ceilToStrike(price: number, step?: number): number;
/**
 * Derive CE Strike (Floor), PE Strike (Ceil), Paired PUT-SR CALL Strike (PE - interval),
 * and PC5 Synthetic Center Strike from the first 5-minute NIFTY close (09:15–09:20 IST).
 */
export declare function findNiftyAutoStrikes(indexCandles: OptionCandle[], sessionDateIst: string, spotFallback?: number, strikeInterval?: number, ce0915Close?: number | null, pe0915Close?: number | null): AutoStrikeSelection;
export declare function getStrikeBand(centerStrike: number, countEachSide?: number, strikeInterval?: number): number[];
export declare function getOiStrikeBand(centerStrike: number, countEachSide?: number, exclude50?: boolean, strikeInterval?: number): number[];
export declare function computeAtr(candles: OptionCandle[], period?: number): Array<number | null>;
export interface SuperTrendPoint {
    value: number;
    direction: 1 | -1;
    upperBand: number;
    lowerBand: number;
}
export declare function computeSuperTrend(candles: OptionCandle[], period?: number, multiplier?: number): Array<SuperTrendPoint | null>;
export declare function computeSessionVwap(candles: OptionCandle[], sessionDateIst?: string): Array<number | null>;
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
export declare function computeDailyLevels(candles: OptionCandle[], sessionDateIst: string, srCandlesBack?: number): DailyLevels;
export declare function find0915Close(candles: OptionCandle[], sessionDateIst: string): number | null;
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
    perStrikeOi?: Record<number, {
        ceOiChange: number;
        peOiChange: number;
    }>;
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
export type BasketCandlesByStrike = Record<number, {
    ce: OptionCandle[];
    pe: OptionCandle[];
}>;
export declare function computeBasketSummary(params: {
    strikes: number[];
    centerStrike: number;
    sessionDateIst: string;
    candlesByStrike: BasketCandlesByStrike;
    /** Optional 5-minute option candles for strictly extracting the first 5m (09:15-09:20) base price & OI */
    baseCandlesByStrike?: BasketCandlesByStrike;
    baseOi?: BaseOiMap | null;
    chain?: OptionData[];
    /** Point-in-time unix seconds cutoff for Slide & Play time replay (disables live chain override). */
    maxTime?: number;
    /** Whether to prefer live option chain LTP/OI over the last candle close/OI (default true when no maxTime). */
    useLiveChain?: boolean;
}): BasketSummary;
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
/**
 * OPTIONTRADINGCALLAUTO281126: Max(0.50, Max(0, VIX - 10) * TargetPct / 100)
 * OPTIONTRADINGPUTAUTO281126: uses `fallbackMult` (1.50) if VIX <= 0 or missing.
 */
export declare function computeVixTargetMult(vix: number | null | undefined, targetPercentage?: number, fallbackMult?: number): number;
/** Evaluate CALL & PUT signals for a single snapshot / bar using 281126 CALL & PUT AFL rules. */
export declare function evaluateSignals(input: SnapshotEvalInput): {
    call: SideEvaluation;
    put: SideEvaluation;
};
export type TradeExitType = "TG" | "TSL" | "SL" | "FORCE";
export interface IntradayTradeEvent {
    id: string;
    time: number;
    timeIst: string;
    side: "CE" | "PE";
    action: "BUY" | "FILL" | "SELL";
    eventType?: "SIGNAL" | "FILL" | "EXIT";
    positionDirection?: "LONG" | "SHORT";
    /** Which option condition matrix triggered this trade ("CE" = CALL BUY conditions, "PE" = PUT BUY conditions) */
    triggeredBy?: "CE" | "PE";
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
    positionDirection?: "LONG" | "SHORT";
    triggeredBy?: "CE" | "PE";
    signalBarIdx: number;
    entryBarIdx: number;
    entryTimeIst: string;
    entryPrice: number;
    initialSl: number;
    target: number;
    tsl: number;
    highestHigh: number;
    lowestLow?: number;
    nearTargetActive: boolean;
    protectionTsl: number;
    /** True on bars where Extend Target skipped fixed Target exit and held via TSL */
    targetExtended?: boolean;
}
/**
 * Extend Target condition across the 5-strike basket OI series:
 * true when current bar's 5-strike PE OI < (current - 2) bar's PE OI
 * AND current bar's 5-strike CE OI < (current - 2) bar's CE OI.
 */
export declare function isFiveStrikeOiExtendTargetActive(basketSeries: BasketBarPoint[], barIndex: number): boolean;
/**
 * Scan today's 5m CE & PE bars sequentially using the exact 281126 AFL 5-state machine:
 *  - State 0/3 -> signal confirmed -> enters State 4 (`FINAL_*_BUY = 1`, locks ATR & VIX multiplier)
 *  - State 4 -> on next bar enters at `Open[i]` (`TradeEntry`), calculates SL & Target from `Open[i]`, sets State 1
 *  - State 1 -> entry candle excluded from exits/TSL; later candles track Equal-Move TSL, 95%/90% Near-Target
 *               Protection, Target (50-pt cap / Manual on PUT), Force Exit (15:15 IST), Initial SL
 *  - State 2/3 -> red-candle cooldown before re-entry
 */
export declare function scanIntradayTrades(params: {
    ceStrike: number;
    peStrike: number;
    sessionDateIst: string;
    ceCandles: OptionCandle[];
    peCandles: OptionCandle[];
    /** Paired CALL candles for PUT S/R filter (PUT_STRIKE - 100 CE); defaults to ceCandles if omitted */
    pairedCallCandles?: OptionCandle[];
    /** Opposite PUT candles at ceStrike for Option Sell mode (CALL BUY triggered -> SELL ceStrike PE) */
    ceStrikePeCandles?: OptionCandle[];
    /** Opposite CE candles at peStrike for Option Sell mode (PUT BUY triggered -> SELL peStrike CE) */
    peStrikeCeCandles?: OptionCandle[];
    basketSeries: BasketBarPoint[];
    vix: number | null;
    config?: SignalConfig;
    /** Optional point-in-time cutoff for Slide/Play replay (excludes candles after maxTime). */
    maxTime?: number;
}): {
    events: IntradayTradeEvent[];
    activeCall: ActiveTradeState | null;
    activePut: ActiveTradeState | null;
};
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
export declare function computeBacktestStats(events: IntradayTradeEvent[], activeCall?: ActiveTradeState | null, activePut?: ActiveTradeState | null): BacktestStats;
/** Return unique IST dates (YYYY-MM-DD) sorted newest-first from candles. */
export declare function extractSessionDates(candles: OptionCandle[]): string[];
export type ReplayScenario = "call-buy" | "put-buy" | "sell-exit";
export interface SimulatedSessionData {
    sessionDateIst: string;
    timeframe: SignalTimeframe;
    vix: number;
    indexCandles: OptionCandle[];
    strikes: number[];
    centerStrike: number;
    ceStrike: number;
    peStrike: number;
    candlesByStrike: BasketCandlesByStrike;
    /** First 5-minute (09:15-09:20) base candles for every strike regardless of selected signal timeframe */
    baseCandlesByStrike: BasketCandlesByStrike;
    baseOi: BaseOiMap;
    chain: OptionData[];
}
/**
 * Deterministic 5-strike session replay fixture implementing 281126 CALL & PUT AFL rules
 * for any signal timeframe (1m, 3m, 5m) while keeping base data anchored to 09:15-09:20 5m close & OI.
 */
export declare function buildSimulatedSession(scenario: ReplayScenario, sessionDateIst: string, timeframe?: SignalTimeframe): SimulatedSessionData;
