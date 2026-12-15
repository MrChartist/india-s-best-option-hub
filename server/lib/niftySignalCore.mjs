export function timeframeMinutes(tf) {
    return tf === "1m" ? 1 : tf === "3m" ? 3 : 5;
}
export function timeframeSeconds(tf) {
    return timeframeMinutes(tf) * 60;
}
export const DEFAULT_ENABLED_CONDITIONS = {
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
export function isConditionEnabled(cfg, id) {
    return cfg.enabledConditions?.[id] !== false;
}
export const DEFAULT_SIGNAL_CONFIG = {
    timeframe: "5m",
    tradeMode: "buy",
    strikeInterval: 100,
    strikesEachSide: 2,
    exclude50StrikesInOi: true,
    tradeStartTime: "09:20",
    putTradeStartTime: "09:20",
    tradeEndTime: "14:45",
    forceExitTime: "15:15",
    tslEnable: true,
    tslExitMode: "candle-close",
    nearTargetEnable: true,
    nearTargetActivationPct: 95,
    nearTargetLockPct: 90,
    extendTargetEnable: false,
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
const IST_OFFSET_SEC = 19_800; // +05:30
/** Convert unix seconds to IST calendar date + hour/minute without relying on host TZ. */
export function toIstParts(unixSeconds) {
    const d = new Date((unixSeconds + IST_OFFSET_SEC) * 1000);
    const yyyy = d.getUTCFullYear();
    const mon = String(d.getUTCMonth() + 1).padStart(2, "0");
    const day = String(d.getUTCDate()).padStart(2, "0");
    const hh = d.getUTCHours();
    const mm = d.getUTCMinutes();
    const hhmm = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
    return { date: `${yyyy}-${mon}-${day}`, hh, mm, hhmm, hhmmNum: hh * 100 + mm };
}
export function parseHhmmToNum(hhmm, fallbackNum) {
    const m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm ?? "").trim());
    if (!m)
        return fallbackNum;
    return Number(m[1]) * 100 + Number(m[2]);
}
export function roundToStrike(price, step = 100) {
    if (!Number.isFinite(price) || price <= 0 || !(step > 0))
        return 0;
    return Math.round(price / step) * step;
}
export function floorToStrike(price, step = 100) {
    if (!Number.isFinite(price) || price <= 0 || !(step > 0))
        return 0;
    return Math.floor(price / step) * step;
}
export function ceilToStrike(price, step = 100) {
    if (!Number.isFinite(price) || price <= 0 || !(step > 0))
        return 0;
    return Math.ceil(price / step) * step;
}
/**
 * Derive CE Strike (Floor), PE Strike (Ceil), Paired PUT-SR CALL Strike (PE - interval),
 * and PC5 Synthetic Center Strike from the first 5-minute NIFTY close (09:15–09:20 IST).
 */
export function findNiftyAutoStrikes(indexCandles, sessionDateIst, spotFallback = 0, strikeInterval = 100, ce0915Close = null, pe0915Close = null) {
    const todayCandles = indexCandles
        .filter((c) => toIstParts(c.time).date === sessionDateIst && c.close > 0)
        .sort((a, b) => a.time - b.time);
    const exact0915 = todayCandles.find((c) => toIstParts(c.time).hhmmNum === 915);
    const firstMorning = exact0915 ?? todayCandles.find((c) => {
        const n = toIstParts(c.time).hhmmNum;
        return n >= 915 && n <= 925;
    });
    const firstClose = firstMorning?.close ?? (spotFallback > 0 ? spotFallback : 0);
    const source = firstMorning ? "first-5m" : "spot-fallback";
    const ceStrike = floorToStrike(firstClose, strikeInterval);
    const peStrike = ceilToStrike(firstClose, strikeInterval);
    const putSrCallStrike = peStrike > strikeInterval ? peStrike - strikeInterval : peStrike;
    const rawAtmStrike = roundToStrike(firstClose, strikeInterval);
    let syntheticBasis = null;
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
export function getStrikeBand(centerStrike, countEachSide = 2, strikeInterval = 100) {
    if (!(centerStrike > 0) || !(strikeInterval > 0))
        return [];
    const out = [];
    for (let i = -countEachSide; i <= countEachSide; i++) {
        out.push(centerStrike + i * strikeInterval);
    }
    return out;
}
export function getOiStrikeBand(centerStrike, countEachSide = 2, exclude50 = true, strikeInterval = 100) {
    if (!(centerStrike > 0))
        return [];
    if (strikeInterval % 100 === 0 || !exclude50) {
        return getStrikeBand(centerStrike, countEachSide, strikeInterval);
    }
    if (centerStrike % 100 === 0) {
        return getStrikeBand(centerStrike, countEachSide, 100);
    }
    const lowAnchor = Math.floor(centerStrike / 100) * 100;
    const highAnchor = Math.ceil(centerStrike / 100) * 100;
    const out = [];
    for (let i = countEachSide - 1; i >= 0; i--)
        out.push(lowAnchor - i * 100);
    for (let i = 0; i < countEachSide; i++)
        out.push(highAnchor + i * 100);
    return out;
}
// ── Technical Indicators ──
export function computeAtr(candles, period = 14) {
    const n = candles.length;
    const out = new Array(n).fill(null);
    if (n === 0 || period < 1)
        return out;
    const tr = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
        const c = candles[i];
        if (i === 0) {
            tr[i] = Math.max(0, c.high - c.low);
        }
        else {
            const pc = candles[i - 1].close;
            tr[i] = Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
        }
    }
    if (n < period)
        return out;
    let sum = 0;
    for (let i = 0; i < period; i++)
        sum += tr[i];
    let rma = sum / period;
    out[period - 1] = rma;
    for (let i = period; i < n; i++) {
        rma = (rma * (period - 1) + tr[i]) / period;
        out[i] = rma;
    }
    return out;
}
export function computeSuperTrend(candles, period = 5, multiplier = 1.5) {
    const n = candles.length;
    const out = new Array(n).fill(null);
    if (n === 0 || period < 1)
        return out;
    const atr = computeAtr(candles, period);
    const trendUp = new Array(n).fill(0);
    const trendDown = new Array(n).fill(0);
    const dir = new Array(n).fill(1);
    let initialized = false;
    for (let i = 0; i < n; i++) {
        const a = atr[i];
        if (a === null)
            continue;
        const hl2 = (candles[i].high + candles[i].low) / 2;
        const upperBand = hl2 + multiplier * a;
        const lowerBand = hl2 - multiplier * a;
        if (!initialized) {
            trendUp[i] = lowerBand;
            trendDown[i] = upperBand;
            dir[i] = 1;
            initialized = true;
        }
        else {
            const prevUp = trendUp[i - 1];
            const prevDn = trendDown[i - 1];
            const prevClose = candles[i - 1].close;
            trendUp[i] = prevClose > prevUp ? Math.max(lowerBand, prevUp) : lowerBand;
            trendDown[i] = prevClose < prevDn ? Math.min(upperBand, prevDn) : upperBand;
            let nextDir = dir[i - 1];
            if (candles[i].close > prevDn)
                nextDir = 1;
            if (candles[i].close < prevUp)
                nextDir = -1;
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
export function computeSessionVwap(candles, sessionDateIst) {
    const n = candles.length;
    const out = new Array(n).fill(null);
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
        if (sessionDateIst && date !== sessionDateIst)
            continue;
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
/**
 * Compute daily OHLC levels AND running `Ref(HighestSince(NewDay, H), -srCandlesBack)`
 * matching `CALL_SR_CE_DH` / `PUT_SR_CDH_UP` in the 281126 AFL scripts.
 */
export function computeDailyLevels(candles, sessionDateIst, srCandlesBack = 5) {
    const sorted = [...candles].sort((a, b) => a.time - b.time);
    const runningDH = new Array(sorted.length).fill(null);
    const runningDL = new Array(sorted.length).fill(null);
    let curDay = "";
    let curH = -Infinity;
    let curL = Infinity;
    for (let i = 0; i < sorted.length; i++) {
        const d = toIstParts(sorted[i].time).date;
        if (d !== curDay) {
            curDay = d;
            curH = sorted[i].high;
            curL = sorted[i].low;
        }
        else {
            curH = Math.max(curH, sorted[i].high);
            curL = Math.min(curL, sorted[i].low);
        }
        runningDH[i] = curH;
        runningDL[i] = curL;
    }
    let todayLastIdx = -1;
    let latestPrevDate = "";
    const today = [];
    for (let i = 0; i < sorted.length; i++) {
        const d = toIstParts(sorted[i].time).date;
        if (d === sessionDateIst) {
            today.push(sorted[i]);
            todayLastIdx = i;
        }
        else if (d < sessionDateIst && d > latestPrevDate) {
            latestPrevDate = d;
        }
    }
    const dayHigh = todayLastIdx >= 0 ? runningDH[todayLastIdx] : null;
    const dayLow = todayLastIdx >= 0 ? runningDL[todayLastIdx] : null;
    const dayOpen = today[0]?.open ?? null;
    const backIdx = todayLastIdx - Math.max(1, srCandlesBack);
    const dayHighNBack = backIdx >= 0 ? runningDH[backIdx] : null;
    const dayLowNBack = backIdx >= 0 ? runningDL[backIdx] : null;
    let prevDayHigh = null;
    let prevDayLow = null;
    let prevDayClose = null;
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
function computeRunningDayHighNBack(sorted, srCandlesBack = 5) {
    const out = new Array(sorted.length).fill(null);
    const dh = new Array(sorted.length).fill(0);
    let curDay = "";
    let curH = -Infinity;
    for (let i = 0; i < sorted.length; i++) {
        const d = toIstParts(sorted[i].time).date;
        if (d !== curDay) {
            curDay = d;
            curH = sorted[i].high;
        }
        else {
            curH = Math.max(curH, sorted[i].high);
        }
        dh[i] = curH;
        const b = i - Math.max(1, srCandlesBack);
        out[i] = b >= 0 ? dh[b] : null;
    }
    return out;
}
export function find0915Close(candles, sessionDateIst) {
    const dayCandles = candles
        .filter((c) => toIstParts(c.time).date === sessionDateIst && c.close > 0)
        .sort((a, b) => a.time - b.time);
    const c0915 = dayCandles.find((c) => toIstParts(c.time).hhmmNum === 915);
    if (c0915)
        return c0915.close;
    const c0920 = dayCandles.find((c) => toIstParts(c.time).hhmmNum === 920);
    if (c0920)
        return c0920.open;
    return dayCandles[0]?.close ?? null;
}
function extractMorningBaseline(candles, sessionDateIst, maxTime) {
    const day = candles
        .filter((c) => toIstParts(c.time).date === sessionDateIst && (maxTime === undefined || c.time <= maxTime))
        .sort((a, b) => a.time - b.time);
    const c0915 = day.find((c) => toIstParts(c.time).hhmmNum === 915);
    const c0920 = day.find((c) => toIstParts(c.time).hhmmNum === 920);
    const basePrice = c0915?.close ?? c0920?.open ?? day[0]?.close ?? 0;
    const baseOi = c0915?.oi ?? c0920?.oi ?? day.find((b) => (b.oi ?? 0) > 0)?.oi ?? 0;
    return { day, basePrice, baseOi };
}
export function computeBasketSummary(params) {
    const { strikes, centerStrike, sessionDateIst, candlesByStrike, baseCandlesByStrike, baseOi, chain = [], maxTime, useLiveChain = maxTime === undefined, } = params;
    const chainByStrike = new Map(chain.map((r) => [r.strikePrice, r]));
    const allTimesSet = new Set();
    const strikeMeta = strikes.map((strike) => {
        const entry = candlesByStrike[strike];
        const baseEntry = baseCandlesByStrike?.[strike] ?? entry;
        const ceInfo = extractMorningBaseline(entry?.ce ?? [], sessionDateIst, maxTime);
        const peInfo = extractMorningBaseline(entry?.pe ?? [], sessionDateIst, maxTime);
        const ceBaseInfo = baseCandlesByStrike
            ? extractMorningBaseline(baseEntry?.ce ?? [], sessionDateIst)
            : ceInfo;
        const peBaseInfo = baseCandlesByStrike
            ? extractMorningBaseline(baseEntry?.pe ?? [], sessionDateIst)
            : peInfo;
        const stored = baseOi?.[strike];
        const opt = chainByStrike.get(strike);
        for (const c of ceInfo.day)
            allTimesSet.add(c.time);
        for (const c of peInfo.day)
            allTimesSet.add(c.time);
        const ceByTime = new Map(ceInfo.day.map((c) => [c.time, c]));
        const peByTime = new Map(peInfo.day.map((c) => [c.time, c]));
        const ceBasePrice = ceBaseInfo.basePrice > 0 ? ceBaseInfo.basePrice : (stored?.ceBasePrice ?? 0);
        const peBasePrice = peBaseInfo.basePrice > 0 ? peBaseInfo.basePrice : (stored?.peBasePrice ?? 0);
        const ceBaseOi = ceBaseInfo.baseOi > 0 ? ceBaseInfo.baseOi : (stored?.ceBaseOi ?? 0);
        const peBaseOi = peBaseInfo.baseOi > 0 ? peBaseInfo.baseOi : (stored?.peBaseOi ?? 0);
        return { strike, ceByTime, peByTime, ceBasePrice, peBasePrice, ceBaseOi, peBaseOi, opt };
    });
    const sortedTimes = [...allTimesSet].sort((a, b) => a - b);
    const lastCeClose = new Map();
    const lastPeClose = new Map();
    const lastCeOi = new Map();
    const lastPeOi = new Map();
    const cePcts = [];
    const pePcts = [];
    const rawSeries = [];
    for (const t of sortedTimes) {
        let totalCeDiff = 0;
        let totalCeBase = 0;
        let totalPeDiff = 0;
        let totalPeBase = 0;
        let totalCeOiDiff = 0;
        let totalPeOiDiff = 0;
        const perStrikeOi = {};
        for (const m of strikeMeta) {
            const ceBar = m.ceByTime.get(t);
            const peBar = m.peByTime.get(t);
            if (ceBar && ceBar.close > 0)
                lastCeClose.set(m.strike, ceBar.close);
            if (peBar && peBar.close > 0)
                lastPeClose.set(m.strike, peBar.close);
            if (ceBar && (ceBar.oi ?? 0) > 0)
                lastCeOi.set(m.strike, ceBar.oi);
            if (peBar && (peBar.oi ?? 0) > 0)
                lastPeOi.set(m.strike, peBar.oi);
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
            const ceStrikeOiDiff = m.ceBaseOi > 0 && ceO !== undefined ? ceO - m.ceBaseOi : 0;
            const peStrikeOiDiff = m.peBaseOi > 0 && peO !== undefined ? peO - m.peBaseOi : 0;
            totalCeOiDiff += ceStrikeOiDiff;
            totalPeOiDiff += peStrikeOiDiff;
            perStrikeOi[m.strike] = { ceOiChange: ceStrikeOiDiff, peOiChange: peStrikeOiDiff };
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
            perStrikeOi,
        });
    }
    const ceUpFlags = cePcts.map((v, i) => (i > 0 && v > cePcts[i - 1] ? 1 : 0));
    const ceDnFlags = cePcts.map((v, i) => (i > 0 && v < cePcts[i - 1] ? 1 : 0));
    const peUpFlags = pePcts.map((v, i) => (i > 0 && v > pePcts[i - 1] ? 1 : 0));
    const peDnFlags = pePcts.map((v, i) => (i > 0 && v < pePcts[i - 1] ? 1 : 0));
    const sum3 = (arr, i) => (arr[i] ?? 0) + (i - 1 >= 0 ? arr[i - 1] : 0) + (i - 2 >= 0 ? arr[i - 2] : 0);
    const series = rawSeries.map((pt, i) => {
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
    const rows = strikeMeta.map((m) => {
        const ceLtp = useLiveChain && m.opt?.ce.ltp && m.opt.ce.ltp > 0 ? m.opt.ce.ltp : (lastCeClose.get(m.strike) ?? 0);
        const peLtp = useLiveChain && m.opt?.pe.ltp && m.opt.pe.ltp > 0 ? m.opt.pe.ltp : (lastPeClose.get(m.strike) ?? 0);
        const ceCurOi = useLiveChain && m.opt?.ce.oi && m.opt.ce.oi > 0 ? m.opt.ce.oi : (lastCeOi.get(m.strike) ?? 0);
        const peCurOi = useLiveChain && m.opt?.pe.oi && m.opt.pe.oi > 0 ? m.opt.pe.oi : (lastPeOi.get(m.strike) ?? 0);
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
    const cePriceChangePct = ceBasePriceTotal > 0.0001 && ceCurrentPriceTotal > 0
        ? ((ceCurrentPriceTotal - ceBasePriceTotal) / ceBasePriceTotal) * 100
        : (latestBar?.cePriceChangePct ?? 0);
    const pePriceChangePct = peBasePriceTotal > 0.0001 && peCurrentPriceTotal > 0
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
const fmtPrice = (v) => (v !== null && v !== undefined && Number.isFinite(v) ? `₹${v.toFixed(2)}` : "—");
const fmtPctSigned = (v) => v !== null && v !== undefined && Number.isFinite(v) ? `${v >= 0 ? "+" : ""}${v.toFixed(2)}%` : "—";
const fmtOiLakhs = (v) => {
    const lakhs = v / 100_000;
    return `${lakhs >= 0 ? "+" : ""}${lakhs.toFixed(2)}L`;
};
/**
 * OPTIONTRADINGCALLAUTO281126: Max(0.50, Max(0, VIX - 10) * TargetPct / 100)
 * OPTIONTRADINGPUTAUTO281126: uses `fallbackMult` (1.50) if VIX <= 0 or missing.
 */
export function computeVixTargetMult(vix, targetPercentage = 100, fallbackMult = 0.5) {
    if (vix === null || vix === undefined || !(vix > 0)) {
        return fallbackMult;
    }
    const baseMult = Math.max(0, vix - 10);
    return Math.max(0.5, (baseMult * targetPercentage) / 100);
}
function findBlockingLevelsAbove(entry, upper, levels) {
    const hits = [];
    for (const lv of levels) {
        if (lv.value !== null && Number.isFinite(lv.value) && lv.value > entry && lv.value <= upper) {
            hits.push(`${lv.label} ₹${lv.value.toFixed(1)}`);
        }
    }
    return hits;
}
function findBlockingLevelsBelow(price, lower, levels) {
    const hits = [];
    for (const lv of levels) {
        if (lv.value !== null && Number.isFinite(lv.value) && lv.value < price && lv.value >= lower) {
            hits.push(`${lv.label} ₹${lv.value.toFixed(1)}`);
        }
    }
    return hits;
}
function evaluateOneSide(params) {
    const { side, strike, candle, oppCandleForSr, prevCandleHigh, atr, st, vwap, ownLevels, ceLevels, peLevels, pairedCallLevels, ownBasketPct, oppBasketPct, own2Up, opp2Dn, ownUpCount3, oppDnCount3, ceOiChange, peOiChange, hasBaseData, vix, cfg, } = params;
    const isCe = side === "CE";
    const label = isCe ? "CALL" : "PUT";
    const oppLabel = isCe ? "PUT" : "CALL";
    const oppSide = isCe ? "PE" : "CE";
    const range = candle ? Math.max(0, candle.high - candle.low) : null;
    const upperShadow = candle ? candle.high - Math.max(candle.open, candle.close) : null;
    const upperWickPct = range && range > 0 && upperShadow !== null ? (upperShadow / range) * 100 : null;
    const oiPassed = hasBaseData && (isCe ? peOiChange > ceOiChange : ceOiChange > peOiChange);
    const rawChecks = [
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
            actual: range !== null && atr !== null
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
    const buyChecks = rawChecks.map((c) => ({
        ...c,
        enabled: isConditionEnabled(cfg, c.id),
    }));
    // Dynamic VIX/ATR multipliers
    const atrSafe = Math.max(0.01, atr ?? 0.01);
    const targetAtrMult = computeVixTargetMult(vix, cfg.targetPercentage, isCe ? 0.5 : cfg.putFallbackAtrMult);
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
    const filter1Levels = isCe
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
    const filter2Levels = isCe
        ? filter1Levels
        : [
            { label: "CE PDH", value: pairedCallLevels.prevDayHigh },
            { label: "CE PDL", value: pairedCallLevels.prevDayLow },
            { label: "CE PDC", value: pairedCallLevels.prevDayClose },
            { label: "PE PDH", value: peLevels.prevDayHigh },
            { label: "PE PDL", value: peLevels.prevDayLow },
        ];
    const sr1BlockedBy = entryPrice !== null && srTargetDist > 0
        ? findBlockingLevelsAbove(entryPrice, entryPrice + srTargetDist, filter1Levels)
        : [];
    const sr2BlockedBy = oppClose !== null && srTargetDist > 0
        ? findBlockingLevelsBelow(oppClose, oppClose - srTargetDist, filter2Levels)
        : [];
    // Own primary S/R filter switch + opposite leg S/R filter switch
    const ownSrEnabled = isCe ? cfg.callSrFilter : cfg.putSrFilter;
    const oppSrEnabled = isCe ? cfg.putSrFilter : cfg.callSrFilter;
    const srFilter1Passed = !ownSrEnabled || sr1BlockedBy.length === 0;
    const srFilter2Passed = !oppSrEnabled || oppClose === null || sr2BlockedBy.length === 0;
    const srOk = srFilter1Passed && srFilter2Passed;
    // Trade Window: CALL starts 09:20, PUT starts 09:20 (both end 14:45)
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
    const sellChecks = [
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
    const action = buyTriggered ? "BUY" : sellTriggered ? "SELL" : "WAIT";
    const projectedSl = entryPrice !== null && atr !== null ? Math.max(0.05, entryPrice - atrSafe * cfg.initialSlAtrMult) : null;
    const projectedTg = entryPrice !== null && atr !== null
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
export function evaluateSignals(input) {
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
/**
 * Extend Target condition across the 5-strike basket OI series:
 * true when current bar's 5-strike PE OI < (current - 2) bar's PE OI
 * AND current bar's 5-strike CE OI < (current - 2) bar's CE OI.
 */
export function isFiveStrikeOiExtendTargetActive(basketSeries, barIndex) {
    if (barIndex < 2 || barIndex >= basketSeries.length)
        return false;
    const cur = basketSeries[barIndex];
    const prev2 = basketSeries[barIndex - 2];
    if (!cur || !prev2)
        return false;
    return cur.peOiChange < prev2.peOiChange && cur.ceOiChange < prev2.ceOiChange;
}
/**
 * Scan today's 5m CE & PE bars sequentially using the exact 281126 AFL 5-state machine:
 *  - State 0/3 -> signal confirmed -> enters State 4 (`FINAL_*_BUY = 1`, locks ATR & VIX multiplier)
 *  - State 4 -> on next bar enters at `Open[i]` (`TradeEntry`), calculates SL & Target from `Open[i]`, sets State 1
 *  - State 1 -> entry candle excluded from exits/TSL; later candles track Equal-Move TSL, 95%/90% Near-Target
 *               Protection, Target (50-pt cap / Manual on PUT), Force Exit (15:15 IST), Initial SL
 *  - State 2/3 -> red-candle cooldown before re-entry
 */
export function scanIntradayTrades(params) {
    const cfg = params.config ?? DEFAULT_SIGNAL_CONFIG;
    const isSellMode = cfg.tradeMode === "sell";
    const maxTime = params.maxTime;
    const filterAndSort = (candles) => [...candles].filter((c) => maxTime === undefined || c.time <= maxTime).sort((a, b) => a.time - b.time);
    const ceSorted = filterAndSort(params.ceCandles);
    const peSorted = filterAndSort(params.peCandles);
    const pairedSorted = filterAndSort(params.pairedCallCandles ?? params.ceCandles);
    const ceStrikePeSorted = params.ceStrikePeCandles
        ? filterAndSort(params.ceStrikePeCandles)
        : params.ceStrike === params.peStrike
            ? peSorted
            : [];
    const peStrikeCeSorted = params.peStrikeCeCandles
        ? filterAndSort(params.peStrikeCeCandles)
        : params.peStrike === params.ceStrike
            ? ceSorted
            : [];
    const ceAtrArr = computeAtr(ceSorted, cfg.atrPeriod);
    const peAtrArr = computeAtr(peSorted, cfg.atrPeriod);
    const ceStrikePeAtrArr = isSellMode ? computeAtr(ceStrikePeSorted, cfg.atrPeriod) : [];
    const peStrikeCeAtrArr = isSellMode ? computeAtr(peStrikeCeSorted, cfg.atrPeriod) : [];
    const ceStArr = computeSuperTrend(ceSorted, cfg.stPeriod, cfg.stMultiplier);
    const peStArr = computeSuperTrend(peSorted, cfg.stPeriod, cfg.stMultiplier);
    const ceVwapArr = computeSessionVwap(ceSorted, params.sessionDateIst);
    const peVwapArr = computeSessionVwap(peSorted, params.sessionDateIst);
    const baseCeLevels = computeDailyLevels(ceSorted, params.sessionDateIst, cfg.srCandlesBack);
    const basePeLevels = computeDailyLevels(peSorted, params.sessionDateIst, cfg.srCandlesBack);
    const basePairedLevels = computeDailyLevels(pairedSorted, params.sessionDateIst, cfg.srCandlesBack);
    const pairedDhNBackArr = computeRunningDayHighNBack(pairedSorted, cfg.srCandlesBack);
    const ceByTime = new Map();
    const peByTime = new Map();
    const pairedByTime = new Map();
    const ceStrikePeByTime = new Map();
    const peStrikeCeByTime = new Map();
    ceSorted.forEach((c, i) => ceByTime.set(c.time, i));
    peSorted.forEach((c, i) => peByTime.set(c.time, i));
    pairedSorted.forEach((c, i) => pairedByTime.set(c.time, i));
    ceStrikePeSorted.forEach((c, i) => ceStrikePeByTime.set(c.time, i));
    peStrikeCeSorted.forEach((c, i) => peStrikeCeByTime.set(c.time, i));
    const basketByTime = new Map();
    const basketIdxByTime = new Map();
    params.basketSeries.forEach((b, idx) => {
        basketByTime.set(b.time, b);
        basketIdxByTime.set(b.time, idx);
    });
    const timesSet = new Set();
    for (const c of ceSorted)
        if (toIstParts(c.time).date === params.sessionDateIst)
            timesSet.add(c.time);
    for (const p of peSorted)
        if (toIstParts(p.time).date === params.sessionDateIst)
            timesSet.add(p.time);
    const sessionTimes = [...timesSet].sort((a, b) => a - b);
    const callMult = computeVixTargetMult(params.vix, cfg.targetPercentage, 0.5);
    const putMult = computeVixTargetMult(params.vix, cfg.targetPercentage, cfg.putFallbackAtrMult);
    const forceExitNum = parseHhmmToNum(cfg.forceExitTime, 1515);
    const ceMachine = { tradeState: 0, pending: null, active: null };
    const peMachine = { tradeState: 0, pending: null, active: null };
    const events = [];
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
        const curBasketIdx = basketIdxByTime.get(t);
        const extendTargetActive = cfg.extendTargetEnable &&
            curBasketIdx !== undefined &&
            isFiveStrikeOiExtendTargetActive(params.basketSeries, curBasketIdx);
        const pairedLevelsAtBar = {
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
        const updateTrailingStop = (st, bar, barIdx, bars, isShort) => {
            const prevBar = barIdx > st.entryBarIdx + 1 ? bars[barIdx - 1] : undefined;
            if (isShort) {
                if (prevBar) {
                    st.lowestLow = Math.min(st.lowestLow ?? st.entryPrice, prevBar.low);
                }
                const favorableMove = Math.max(0, st.entryPrice - (st.lowestLow ?? st.entryPrice));
                st.tsl = Math.min(st.tsl, st.initialSl - favorableMove);
                const tDist = st.entryPrice - st.target;
                if (barIdx > st.entryBarIdx &&
                    cfg.nearTargetEnable &&
                    !st.nearTargetActive &&
                    tDist > 0 &&
                    bar.low <= st.entryPrice - (tDist * cfg.nearTargetActivationPct) / 100) {
                    st.nearTargetActive = true;
                    st.protectionTsl = st.entryPrice - (tDist * cfg.nearTargetLockPct) / 100;
                    st.tsl = Math.min(st.tsl, st.protectionTsl);
                }
                else if (st.nearTargetActive) {
                    st.tsl = Math.min(st.tsl, st.protectionTsl);
                }
                return;
            }
            if (prevBar) {
                st.highestHigh = Math.max(st.highestHigh, prevBar.high);
            }
            const favorableMove = Math.max(0, st.highestHigh - st.entryPrice);
            st.tsl = Math.max(st.tsl, st.initialSl + favorableMove);
            const tDist = st.target - st.entryPrice;
            if (barIdx > st.entryBarIdx &&
                cfg.nearTargetEnable &&
                !st.nearTargetActive &&
                tDist > 0 &&
                bar.high >= st.entryPrice + (tDist * cfg.nearTargetActivationPct) / 100) {
                st.nearTargetActive = true;
                st.protectionTsl = st.entryPrice + (tDist * cfg.nearTargetLockPct) / 100;
                st.tsl = Math.max(st.tsl, st.protectionTsl);
            }
            else if (st.nearTargetActive) {
                st.tsl = Math.max(st.tsl, st.protectionTsl);
            }
        };
        const resolveActiveExit = (st, bar, isClosedBar, isShort, skipTargetExit) => {
            if (parts.hhmmNum >= forceExitNum) {
                return { exitType: "FORCE", exitPrice: bar.close, reason: `Force Exit (${cfg.forceExitTime} IST)` };
            }
            const tslActive = cfg.tslEnable || skipTargetExit;
            if (isShort) {
                if (!skipTargetExit && bar.low <= st.target) {
                    return { exitType: "TG", exitPrice: st.target, reason: `Target ₹${st.target.toFixed(1)} hit` };
                }
                const nearHit = st.nearTargetActive && bar.high >= st.tsl;
                const tslTriggered = nearHit ||
                    (tslActive &&
                        st.tsl < st.initialSl &&
                        ((cfg.tslExitMode === "candle-close" && isClosedBar && bar.close > st.tsl) ||
                            (cfg.tslExitMode === "touch" && bar.high >= st.tsl)));
                if (tslTriggered) {
                    const exitPrice = nearHit || cfg.tslExitMode === "touch" ? st.tsl : bar.close;
                    return {
                        exitType: "TSL",
                        exitPrice,
                        reason: nearHit
                            ? `Near-Target Protection TSL (₹${st.tsl.toFixed(1)})`
                            : `Equal-Move TSL (₹${st.tsl.toFixed(1)})`,
                    };
                }
                if (bar.high >= st.initialSl) {
                    return { exitType: "SL", exitPrice: st.initialSl, reason: `Initial SL ₹${st.initialSl.toFixed(1)} hit` };
                }
                return null;
            }
            if (!skipTargetExit && bar.high >= st.target) {
                return { exitType: "TG", exitPrice: st.target, reason: `Target ₹${st.target.toFixed(1)} hit` };
            }
            const nearHit = st.nearTargetActive && bar.low <= st.tsl;
            const tslTriggered = nearHit ||
                (tslActive &&
                    st.tsl > st.initialSl &&
                    ((cfg.tslExitMode === "candle-close" && isClosedBar && bar.close < st.tsl) ||
                        (cfg.tslExitMode === "touch" && bar.low <= st.tsl)));
            if (tslTriggered) {
                const exitPrice = nearHit || cfg.tslExitMode === "touch" ? st.tsl : bar.close;
                return {
                    exitType: "TSL",
                    exitPrice,
                    reason: nearHit
                        ? `Near-Target Protection TSL (₹${st.tsl.toFixed(1)})`
                        : `Equal-Move TSL (₹${st.tsl.toFixed(1)})`,
                };
            }
            if (bar.low <= st.initialSl) {
                return { exitType: "SL", exitPrice: st.initialSl, reason: `Initial SL ₹${st.initialSl.toFixed(1)} hit` };
            }
            return null;
        };
        const stepSide = (signalSide, execSide, strike, machine, signalBar, execBar, execBarIdx, execBars, execAtrVal, signalAtrVal, vixMultVal, sideEval) => {
            if (!signalBar || !execBar || execBarIdx === undefined)
                return;
            const isShort = isSellMode;
            const posDir = isShort ? "SHORT" : "LONG";
            const isRed = signalBar.close < signalBar.open;
            // STATE 0 / STATE 3 -> Confirm signal -> STATE 4 (Pending next-candle OPEN)
            if (machine.tradeState === 0 || machine.tradeState === 3) {
                if (sideEval.action === "BUY") {
                    const tAtr = Math.max(0.01, execAtrVal ?? signalAtrVal ?? 0.01);
                    machine.pending = {
                        signalBarIdx: execBarIdx,
                        signalTime: t,
                        signalTimeIst: parts.hhmm,
                        atr: tAtr,
                        targetMult: vixMultVal,
                        initialSlMult: cfg.initialSlAtrMult,
                        targetCap: cfg.targetCapPoints,
                    };
                    machine.tradeState = 4;
                    const sigLabel = signalSide === "CE" ? "CALL" : "PUT";
                    events.push({
                        id: `${execSide}-${isShort ? "SELL-SIG" : "BUY"}-${t}`,
                        time: t,
                        timeIst: parts.hhmm,
                        side: execSide,
                        action: isShort ? "SELL" : "BUY",
                        eventType: "SIGNAL",
                        positionDirection: posDir,
                        triggeredBy: signalSide,
                        strike,
                        price: execBar.close,
                        reason: isShort
                            ? `${sideEval.passedCount}/${sideEval.totalCount} ${sigLabel} BUY on ${strike} ${signalSide} → SELL ${strike} ${execSide} (enter next OPEN)`
                            : `${sideEval.passedCount}/${sideEval.totalCount} ${sigLabel} Signal confirmed (enter next candle OPEN)`,
                    });
                }
                return;
            }
            // STATE 4 -> Enter at NEXT candle OPEN -> STATE 1
            if (machine.tradeState === 4 && machine.pending) {
                const p = machine.pending;
                if (execBar.open > 0) {
                    const entry = execBar.open;
                    const move = Math.floor(Math.min(p.atr * p.targetMult, p.targetCap));
                    const sl = isShort ? entry + p.atr * p.initialSlMult : entry - p.atr * p.initialSlMult;
                    const tg = isShort
                        ? Math.max(0.05, entry - move)
                        : execSide === "PE" && cfg.putTargetMode === "manual"
                            ? cfg.putManualTargetPrice
                            : entry + move;
                    machine.active = {
                        side: execSide,
                        strike,
                        status: "OPEN",
                        positionDirection: posDir,
                        triggeredBy: signalSide,
                        signalBarIdx: p.signalBarIdx,
                        entryBarIdx: execBarIdx,
                        entryTimeIst: parts.hhmm,
                        entryPrice: entry,
                        initialSl: sl,
                        target: tg,
                        tsl: sl,
                        highestHigh: entry,
                        lowestLow: entry,
                        nearTargetActive: false,
                        protectionTsl: sl,
                    };
                    machine.pending = null;
                    machine.tradeState = 1;
                    events.push({
                        id: `${execSide}-FILL-${t}`,
                        time: t,
                        timeIst: parts.hhmm,
                        side: execSide,
                        action: "FILL",
                        eventType: "FILL",
                        positionDirection: posDir,
                        triggeredBy: signalSide,
                        strike,
                        price: entry,
                        entryPrice: entry,
                        initialSl: sl,
                        target: tg,
                        tsl: sl,
                        reason: `${isShort ? "Short filled" : "Filled"} at OPEN ₹${entry.toFixed(2)} (SL ₹${sl.toFixed(1)}, TG ₹${tg.toFixed(1)})`,
                    });
                }
                return;
            }
            // STATE 1 -> Trade Active (entry bar excluded from TSL advancement & exits)
            if (machine.tradeState === 1 && machine.active) {
                const st = machine.active;
                updateTrailingStop(st, execBar, execBarIdx, execBars, isShort);
                st.targetExtended = extendTargetActive;
                if (execBarIdx > st.entryBarIdx) {
                    const isClosedBar = barStep < sessionTimes.length - 1;
                    const exitRes = resolveActiveExit(st, execBar, isClosedBar, isShort, extendTargetActive);
                    if (exitRes) {
                        const pnlPoints = isShort ? st.entryPrice - exitRes.exitPrice : exitRes.exitPrice - st.entryPrice;
                        const pnlPct = st.entryPrice > 0 ? (pnlPoints / st.entryPrice) * 100 : 0;
                        events.push({
                            id: `${execSide}-${exitRes.exitType}-${t}`,
                            time: t,
                            timeIst: parts.hhmm,
                            side: execSide,
                            action: isShort ? "BUY" : "SELL",
                            eventType: "EXIT",
                            positionDirection: posDir,
                            triggeredBy: signalSide,
                            exitType: exitRes.exitType,
                            strike,
                            price: exitRes.exitPrice,
                            entryPrice: st.entryPrice,
                            initialSl: st.initialSl,
                            target: st.target,
                            tsl: st.tsl,
                            pnlPoints,
                            pnlPct,
                            reason: exitRes.reason,
                        });
                        machine.active = null;
                        machine.tradeState = isRed ? 3 : 2;
                    }
                }
                return;
            }
            // STATE 2 -> Wait for one RED option candle before permitting next entry
            if (machine.tradeState === 2) {
                if (isRed)
                    machine.tradeState = 3;
            }
        };
        const callExecIdx = isSellMode ? ceStrikePeByTime.get(t) : ceIdx;
        const callExecBar = isSellMode
            ? callExecIdx !== undefined
                ? ceStrikePeSorted[callExecIdx]
                : null
            : ceBar;
        const callExecBars = isSellMode ? ceStrikePeSorted : ceSorted;
        const callExecAtr = isSellMode
            ? callExecIdx !== undefined
                ? ceStrikePeAtrArr[callExecIdx]
                : null
            : ceIdx !== undefined
                ? ceAtrArr[ceIdx]
                : null;
        stepSide("CE", isSellMode ? "PE" : "CE", params.ceStrike, ceMachine, ceBar, callExecBar, callExecIdx, callExecBars, callExecAtr, ceIdx !== undefined ? ceAtrArr[ceIdx] : null, callMult, evalRes.call);
        const putExecIdx = isSellMode ? peStrikeCeByTime.get(t) : peIdx;
        const putExecBar = isSellMode
            ? putExecIdx !== undefined
                ? peStrikeCeSorted[putExecIdx]
                : null
            : peBar;
        const putExecBars = isSellMode ? peStrikeCeSorted : peSorted;
        const putExecAtr = isSellMode
            ? putExecIdx !== undefined
                ? peStrikeCeAtrArr[putExecIdx]
                : null
            : peIdx !== undefined
                ? peAtrArr[peIdx]
                : null;
        stepSide("PE", isSellMode ? "CE" : "PE", params.peStrike, peMachine, peBar, putExecBar, putExecIdx, putExecBars, putExecAtr, peIdx !== undefined ? peAtrArr[peIdx] : null, putMult, evalRes.put);
    }
    const pendingToActive = (m, signalSide, strike) => {
        if (m.active)
            return m.active;
        if (m.tradeState === 4 && m.pending) {
            const est = m.pending;
            const execSide = isSellMode ? (signalSide === "CE" ? "PE" : "CE") : signalSide;
            return {
                side: execSide,
                strike,
                status: "PENDING_NEXT_OPEN",
                positionDirection: isSellMode ? "SHORT" : "LONG",
                triggeredBy: signalSide,
                signalBarIdx: est.signalBarIdx,
                entryBarIdx: est.signalBarIdx + 1,
                entryTimeIst: est.signalTimeIst,
                entryPrice: 0,
                initialSl: 0,
                target: 0,
                tsl: 0,
                highestHigh: 0,
                lowestLow: 0,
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
/**
 * Compute session backtest performance metrics from chronological trade events.
 * Uses only closed trades (action === "SELL") for realized P&L, win rate, profit factor, and drawdown.
 */
export function computeBacktestStats(events, activeCall = null, activePut = null) {
    const chronological = [...events].reverse();
    const closed = chronological.filter((e) => (e.eventType ? e.eventType === "EXIT" : e.action === "SELL") && typeof e.pnlPoints === "number");
    const buySignals = chronological.filter((e) => (e.eventType ? e.eventType === "SIGNAL" : e.action === "BUY"));
    let wins = 0;
    let losses = 0;
    let netPnlPoints = 0;
    let sumPnlPct = 0;
    let grossProfitPoints = 0;
    let grossLossPoints = 0;
    let peak = 0;
    let maxDrawdownPoints = 0;
    let bestTradePoints = null;
    let worstTradePoints = null;
    let callTrades = 0;
    let putTrades = 0;
    const exitCounts = {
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
        }
        else if (pts < 0) {
            losses += 1;
            grossLossPoints += Math.abs(pts);
        }
        if ((t.triggeredBy ?? t.side) === "CE")
            callTrades += 1;
        else
            putTrades += 1;
        if (t.exitType)
            exitCounts[t.exitType] += 1;
        if (bestTradePoints === null || pts > bestTradePoints)
            bestTradePoints = pts;
        if (worstTradePoints === null || pts < worstTradePoints)
            worstTradePoints = pts;
        if (netPnlPoints > peak)
            peak = netPnlPoints;
        const dd = peak - netPnlPoints;
        if (dd > maxDrawdownPoints)
            maxDrawdownPoints = dd;
    }
    const completedTrades = closed.length;
    const openTrades = (activeCall?.status === "OPEN" ? 1 : 0) + (activePut?.status === "OPEN" ? 1 : 0);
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
        profitFactor: grossLossPoints > 0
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
export function extractSessionDates(candles) {
    const dates = new Set();
    for (const c of candles) {
        const d = toIstParts(c.time).date;
        if (d)
            dates.add(d);
    }
    return [...dates].sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
}
/**
 * Deterministic 5-strike session replay fixture implementing 281126 CALL & PUT AFL rules
 * for any signal timeframe (1m, 3m, 5m) while keeping base data anchored to 09:15-09:20 5m close & OI.
 */
export function buildSimulatedSession(scenario, sessionDateIst, timeframe = "5m") {
    const today0915 = Math.floor(Date.parse(`${sessionDateIst}T09:15:00+05:30`) / 1000);
    const prevDay0915 = today0915 - 86_400;
    const vix = 14.5;
    const stepSec = timeframeSeconds(timeframe);
    // Base NIFTY index 5-minute candles (always 5m for 09:15-09:20 ATM discovery)
    const indexCandles = [
        { time: today0915, open: 24790, high: 24848, low: 24785, close: 24835, volume: 110000 },
        { time: today0915 + 300, open: 24835, high: 24870, low: 24825, close: 24860, volume: 125000 },
    ];
    const centerStrike = 24800;
    const ceStrike = 24800;
    const peStrike = 24900;
    const strikes = getOiStrikeBand(centerStrike, 2, true, 100); // [24600, 24700, 24800, 24900, 25000]
    const candlesByStrike = {};
    const baseCandlesByStrike = {};
    const baseOi = {};
    const chain = [];
    // Span 45 minutes (09:15 -> 10:00 IST) at the selected timeframe resolution
    const totalMinutes = 45;
    const tfMins = timeframeMinutes(timeframe);
    const intradayBars = Math.floor(totalMinutes / tfMins) + 1; // 46 (1m), 16 (3m), 10 (5m)
    for (const s of strikes) {
        const dist = (s - centerStrike) / 100;
        const ceCandles = [];
        const peCandles = [];
        for (let i = 0; i < 16; i++) {
            const t = prevDay0915 + i * stepSec;
            ceCandles.push({ time: t, open: 58, high: 66, low: 52, close: 60, volume: 45000, oi: 15_00_000 });
            peCandles.push({ time: t, open: 56, high: 64, low: 50, close: 58, volume: 44000, oi: 15_50_000 });
        }
        const baseCeOi = 18_00_000 + Math.max(0, dist) * 2_00_000;
        const basePeOi = 18_50_000 + Math.max(0, -dist) * 2_00_000;
        const scale = Math.max(0.55, 1 - dist * 0.16);
        const pScale = Math.max(0.55, 1 + dist * 0.16);
        // Base data from first 5-minute candle (09:15-09:20)
        const ceBasePrice = Number((142 * scale).toFixed(2));
        const peBasePrice = Number((140 * pScale).toFixed(2));
        baseCandlesByStrike[s] = {
            ce: [{ time: today0915, open: Number((139 * scale).toFixed(2)), high: Number((144 * scale).toFixed(2)), low: Number((138 * scale).toFixed(2)), close: ceBasePrice, volume: 85000, oi: baseCeOi }],
            pe: [{ time: today0915, open: Number((142 * pScale).toFixed(2)), high: Number((144 * pScale).toFixed(2)), low: Number((138 * pScale).toFixed(2)), close: peBasePrice, volume: 82000, oi: basePeOi }],
        };
        for (let i = 0; i < intradayBars; i++) {
            const t = today0915 + i * stepSec;
            // Normalized session progress u in [0..9] so 1m, 3m, and 5m share the same price/OI trajectory
            const u = (i / Math.max(1, intradayBars - 1)) * 9;
            const dtScale = tfMins / 5;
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
                const stepC = 142 + u * 2.8;
                ceO = i === 0 ? 139 : stepC - 2.2 * dtScale;
                ceC = i === 0 ? 142 : stepC + 1.2 * dtScale;
                ceH = ceC + 0.8 * dtScale;
                ceL = ceO - 1.5 * dtScale;
                const stepP = 140 - u * 2.4;
                peO = i === 0 ? 142 : stepP + 1.5 * dtScale;
                peC = i === 0 ? 140 : stepP - 1.2 * dtScale;
                peH = peO + 1.2 * dtScale;
                peL = peC - 1.0 * dtScale;
                ceOi = Math.round(baseCeOi + u * 14_000);
                peOi = Math.round(basePeOi + u * 58_000);
            }
            else if (scenario === "put-buy") {
                const stepC = 142 - u * 2.5;
                ceO = i === 0 ? 144 : stepC + 1.5 * dtScale;
                ceC = i === 0 ? 142 : stepC - 1.2 * dtScale;
                ceH = ceO + 1.2 * dtScale;
                ceL = ceC - 1.0 * dtScale;
                const stepP = 140 + u * 2.9;
                peO = i === 0 ? 137 : stepP - 2.2 * dtScale;
                peC = i === 0 ? 140 : stepP + 1.3 * dtScale;
                peH = peC + 0.8 * dtScale;
                peL = peO - 1.5 * dtScale;
                ceOi = Math.round(baseCeOi + u * 56_000);
                peOi = Math.round(basePeOi + u * 12_000);
            }
            else {
                const cPeak = u <= 6 ? 142 + u * 3.8 : 164 - (u - 6) * 9.5;
                ceO = i === 0 ? 139 : u <= 6 ? cPeak - 2.4 * dtScale : cPeak + 4 * dtScale;
                ceC = i === 0 ? 142 : cPeak;
                ceH = Math.max(ceO, ceC) + 0.8 * dtScale;
                ceL = Math.min(ceO, ceC) - 1.5 * dtScale;
                const pVal = u <= 6 ? 140 - u * 2.0 : 128 + (u - 6) * 3.5;
                peO = i === 0 ? 142 : pVal - 1.0 * dtScale;
                peC = i === 0 ? 140 : pVal;
                peH = Math.max(peO, peC) + 1.5 * dtScale;
                peL = Math.min(peO, peC) - 1.5 * dtScale;
                ceOi = Math.round(baseCeOi + (u <= 6 ? u * 12_000 : 72_000 + (u - 6) * 85_000));
                peOi = Math.round(basePeOi + (u <= 6 ? u * 50_000 : 3_00_000 - (u - 6) * 30_000));
            }
            ceO = Number((ceO * scale).toFixed(2));
            ceH = Number((ceH * scale).toFixed(2));
            ceL = Number((ceL * scale).toFixed(2));
            ceC = Number((ceC * scale).toFixed(2));
            peO = Number((peO * pScale).toFixed(2));
            peH = Number((peH * pScale).toFixed(2));
            peL = Number((peL * pScale).toFixed(2));
            peC = Number((peC * pScale).toFixed(2));
            ceCandles.push({ time: t, open: ceO, high: ceH, low: ceL, close: ceC, volume: 85000 + i * 2000, oi: ceOi });
            peCandles.push({ time: t, open: peO, high: peH, low: peL, close: peC, volume: 82000 + i * 2000, oi: peOi });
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
        timeframe,
        vix,
        indexCandles,
        strikes,
        centerStrike,
        ceStrike,
        peStrike,
        candlesByStrike,
        baseCandlesByStrike,
        baseOi,
        chain,
    };
}
