import { describe, expect, it } from "vitest";
import {
  buildSimulatedSession,
  computeAtr,
  computeBacktestStats,
  computeBasketSummary,
  computeDailyLevels,
  computeSessionVwap,
  computeSuperTrend,
  computeVixTargetMult,
  DEFAULT_SIGNAL_CONFIG,
  evaluateSignals,
  extractSessionDates,
  find0915Close,
  findNiftyAutoStrikes,
  getOiStrikeBand,
  isFiveStrikeOiExtendTargetActive,
  scanIntradayTrades,
  type OptionCandle,
} from "./niftySignalEngine";

describe("NIFTY Options 5m Signal Engine (281126 CALL & PUT AFLs)", () => {
  it("computes Floor CE, Ceil PE, PUT Paired CE Strike (PE-100), Synthetic Center, and 5-strike band", () => {
    const t0915 = Math.floor(Date.parse("2026-12-02T09:15:00+05:30") / 1000);
    const t0920 = Math.floor(Date.parse("2026-12-02T09:20:00+05:30") / 1000);

    // NIFTY 09:15 close = 24835 -> Floor=24800 CE, Ceil=24900 PE, Paired PUT S/R CE=24800, ATM=24800
    // CE_0915 = 210, PE_0915 = 140 -> FPO1 = 24870 -> Center = 24900
    const strikes = findNiftyAutoStrikes(
      [
        { time: t0915, open: 24790, high: 24848, low: 24785, close: 24835 },
        { time: t0920, open: 24835, high: 24890, low: 24830, close: 24888 },
      ],
      "2026-12-02",
      0,
      100,
      210,
      140,
    );

    expect(strikes.ceStrike).toBe(24800);
    expect(strikes.peStrike).toBe(24900);
    expect(strikes.putSrCallStrike).toBe(24800);
    expect(strikes.centerStrike).toBe(24900);

    const band = getOiStrikeBand(strikes.centerStrike, 2, true, 100);
    expect(band).toEqual([24700, 24800, 24900, 25000, 25100]);
  });

  it("computes 5-strike Price Change %, 2-of-3 momentum (CE_PC_2UP / PE_PC_2DN), and Intraday OI", () => {
    const sim = buildSimulatedSession("call-buy", "2026-12-02");
    const basket = computeBasketSummary({
      strikes: sim.strikes,
      centerStrike: sim.centerStrike,
      sessionDateIst: "2026-12-02",
      candlesByStrike: sim.candlesByStrike,
      baseOi: sim.baseOi,
      chain: sim.chain,
    });

    expect(basket.hasBaseData).toBe(true);
    expect(basket.cePriceChangePct).toBeGreaterThan(5);
    expect(basket.pePriceChangePct).toBeLessThan(0);
    expect(basket.peOiChange).toBeGreaterThan(basket.ceOiChange);

    const latest = basket.series[basket.series.length - 1];
    expect(latest.ce2Up).toBe(true);
    expect(latest.pe2Dn).toBe(true);
  });

  it("computes indicators and VIX multiplier (with 0.50 CALL min and 1.50 PUT fallback)", () => {
    const sim = buildSimulatedSession("call-buy", "2026-12-02");
    const ceCandles = sim.candlesByStrike[sim.ceStrike].ce;

    expect(find0915Close(ceCandles, "2026-12-02")).toBe(142);
    const levels = computeDailyLevels(ceCandles, "2026-12-02", 5);
    expect(levels.prevDayHigh).toBe(66);
    expect(levels.dayOpen).toBe(139);
    expect(levels.dayHighNBack).toBeGreaterThan(140);

    expect(computeAtr(ceCandles, 14).at(-1)).toBeGreaterThan(0);
    expect(computeSuperTrend(ceCandles, 5, 1.5).at(-1)?.direction).toBe(1);
    expect(computeSessionVwap(ceCandles, "2026-12-02").at(-1)).toBeGreaterThan(140);

    expect(computeVixTargetMult(14.5, 100, 0.5)).toBeCloseTo(4.5, 4);
    expect(computeVixTargetMult(null, 100, 0.5)).toBe(0.5);
    expect(computeVixTargetMult(null, 100, 1.5)).toBe(1.5);
  });

  it("triggers 11/11 CALL BUY & 11/11 PUT BUY under default 281126 S/R ON settings", () => {
    for (const mode of ["call-buy", "put-buy"] as const) {
      const sim = buildSimulatedSession(mode, "2026-12-02");
      const basket = computeBasketSummary({
        strikes: sim.strikes,
        centerStrike: sim.centerStrike,
        sessionDateIst: "2026-12-02",
        candlesByStrike: sim.candlesByStrike,
        baseOi: sim.baseOi,
        chain: sim.chain,
      });

      const ceCandles = sim.candlesByStrike[sim.ceStrike].ce;
      const peCandles = sim.candlesByStrike[sim.peStrike].pe;
      const ceLast = ceCandles.length - 1;
      const peLast = peCandles.length - 1;
      const latestBasket = basket.series[basket.series.length - 1];

      const { call, put } = evaluateSignals({
        ceStrike: sim.ceStrike,
        peStrike: sim.peStrike,
        ceCandle: ceCandles[ceLast],
        peCandle: peCandles[peLast],
        pairedCallCandle: ceCandles[ceLast],
        cePrevCandleHigh: ceCandles[ceLast - 1].high,
        pePrevCandleHigh: peCandles[peLast - 1].high,
        ceAtr: computeAtr(ceCandles, 14)[ceLast],
        peAtr: computeAtr(peCandles, 14)[peLast],
        ceSt: computeSuperTrend(ceCandles, 5, 1.5)[ceLast],
        peSt: computeSuperTrend(peCandles, 5, 1.5)[peLast],
        ceVwap: computeSessionVwap(ceCandles, "2026-12-02")[ceLast],
        peVwap: computeSessionVwap(peCandles, "2026-12-02")[peLast],
        ceLevels: computeDailyLevels(ceCandles, "2026-12-02", 5),
        peLevels: computeDailyLevels(peCandles, "2026-12-02", 5),
        pairedCallLevels: computeDailyLevels(ceCandles, "2026-12-02", 5),
        ceBasketPct: basket.cePriceChangePct,
        peBasketPct: basket.pePriceChangePct,
        ce2Up: latestBasket.ce2Up,
        pe2Dn: latestBasket.pe2Dn,
        pe2Up: latestBasket.pe2Up,
        ce2Dn: latestBasket.ce2Dn,
        ceUpCount3: latestBasket.ceUpCount3,
        peDnCount3: latestBasket.peDnCount3,
        peUpCount3: latestBasket.peUpCount3,
        ceDnCount3: latestBasket.ceDnCount3,
        ceOiChange: basket.ceOiChange,
        peOiChange: basket.peOiChange,
        hasBaseData: basket.hasBaseData,
        vix: sim.vix,
      });

      if (mode === "call-buy") {
        expect(call.passedCount).toBe(11);
        expect(call.srOk).toBe(true);
        expect(call.tradeTimeAllowed).toBe(true);
        expect(call.action).toBe("BUY");
        expect(put.action).not.toBe("BUY");
      } else {
        expect(put.passedCount).toBe(11);
        expect(put.srOk).toBe(true);
        expect(put.tradeTimeAllowed).toBe(true);
        expect(put.action).toBe("BUY");
        expect(call.action).not.toBe("BUY");
      }
    }
  });

  it("enforces distinct CALL (09:20) vs PUT (09:20) windows and default S/R Block Filters (20pt CALL, 30pt fixed PUT)", () => {
    const sim = buildSimulatedSession("put-buy", "2026-12-02");
    const peCandles: OptionCandle[] = [...sim.candlesByStrike[sim.peStrike].pe];
    const ceCandles: OptionCandle[] = [...sim.candlesByStrike[sim.ceStrike].ce];
    const last = peCandles.length - 1;

    // 09:25 IST -> passes CALL window (>= 09:20) but CLOSED for PUT (< 09:20)
    const t0925 = Math.floor(Date.parse("2026-12-02T09:25:00+05:30") / 1000);
    const bar0925Ce = { ...ceCandles[last], time: t0925 };
    const bar0925Pe = { ...peCandles[last], time: t0925 };

    const peLevels = computeDailyLevels(peCandles, "2026-12-02", 5);
    const ceLevels = computeDailyLevels(ceCandles, "2026-12-02", 5);

    const earlyRes = evaluateSignals({
      ceStrike: sim.ceStrike,
      peStrike: sim.peStrike,
      ceCandle: bar0925Ce,
      peCandle: bar0925Pe,
      pairedCallCandle: bar0925Ce,
      cePrevCandleHigh: ceCandles[last - 1].high,
      pePrevCandleHigh: peCandles[last - 1].high,
      ceAtr: computeAtr(ceCandles, 14)[last],
      peAtr: computeAtr(peCandles, 14)[last],
      ceSt: computeSuperTrend(ceCandles, 5, 1.5)[last],
      peSt: computeSuperTrend(peCandles, 5, 1.5)[last],
      ceVwap: computeSessionVwap(ceCandles, "2026-12-02")[last],
      peVwap: computeSessionVwap(peCandles, "2026-12-02")[last],
      ceLevels,
      peLevels,
      pairedCallLevels: ceLevels,
      ceBasketPct: -8,
      peBasketPct: 12,
      ce2Up: false,
      pe2Dn: false,
      pe2Up: true,
      ce2Dn: true,
      ceUpCount3: 0,
      peDnCount3: 0,
      peUpCount3: 3,
      ceDnCount3: 3,
      ceOiChange: 500_000,
      peOiChange: 100_000,
      hasBaseData: true,
      vix: 14.5,
    });

    expect(earlyRes.call.tradeTimeAllowed).toBe(true);
    expect(earlyRes.put.tradeTimeAllowed).toBe(false);
    expect(earlyRes.put.action).not.toBe("BUY");

    // Fixed 30pt PUT S/R Filter blocks PUT BUY when pePDH sits 25 pts above PE Close
    const blockedLevels = { ...peLevels, prevDayHigh: peCandles[last].close + 25 };
    const blockedRes = evaluateSignals({
      ceStrike: sim.ceStrike,
      peStrike: sim.peStrike,
      ceCandle: ceCandles[last],
      peCandle: peCandles[last],
      pairedCallCandle: ceCandles[last],
      cePrevCandleHigh: ceCandles[last - 1].high,
      pePrevCandleHigh: peCandles[last - 1].high,
      ceAtr: computeAtr(ceCandles, 14)[last],
      peAtr: computeAtr(peCandles, 14)[last],
      ceSt: computeSuperTrend(ceCandles, 5, 1.5)[last],
      peSt: computeSuperTrend(peCandles, 5, 1.5)[last],
      ceVwap: computeSessionVwap(ceCandles, "2026-12-02")[last],
      peVwap: computeSessionVwap(peCandles, "2026-12-02")[last],
      ceLevels,
      peLevels: blockedLevels,
      pairedCallLevels: ceLevels,
      ceBasketPct: -8,
      peBasketPct: 12,
      ce2Up: false,
      pe2Dn: false,
      pe2Up: true,
      ce2Dn: true,
      ceUpCount3: 0,
      peDnCount3: 0,
      peUpCount3: 3,
      ceDnCount3: 3,
      ceOiChange: 500_000,
      peOiChange: 100_000,
      hasBaseData: true,
      vix: 14.5,
      config: DEFAULT_SIGNAL_CONFIG,
    });

    expect(blockedRes.put.srFilter1Passed).toBe(false);
    expect(blockedRes.put.sr1BlockedBy[0]).toContain("PE PDH");
    expect(blockedRes.put.action).not.toBe("BUY");
  });

  it("executes 5-state TradeState machine: BUY -> State 4 Next Candle OPEN FILL -> Exit (SL/TSL/TG)", () => {
    const sim = buildSimulatedSession("sell-exit", "2026-12-02");
    const basket = computeBasketSummary({
      strikes: sim.strikes,
      centerStrike: sim.centerStrike,
      sessionDateIst: "2026-12-02",
      candlesByStrike: sim.candlesByStrike,
      baseOi: sim.baseOi,
      chain: sim.chain,
    });

    const scan = scanIntradayTrades({
      ceStrike: sim.ceStrike,
      peStrike: sim.peStrike,
      sessionDateIst: "2026-12-02",
      ceCandles: sim.candlesByStrike[sim.ceStrike].ce,
      peCandles: sim.candlesByStrike[sim.peStrike].pe,
      pairedCallCandles: sim.candlesByStrike[sim.ceStrike].ce,
      basketSeries: basket.series,
      vix: sim.vix,
    });

    expect(scan.events.some((e) => e.side === "CE" && e.action === "BUY")).toBe(true);
    expect(scan.events.some((e) => e.side === "CE" && e.action === "FILL")).toBe(true);
    expect(scan.events.some((e) => e.side === "CE" && e.action === "SELL")).toBe(true);
  });

  it("bypasses disabled conditions when switched OFF in enabledConditions", () => {
    const sim = buildSimulatedSession("call-buy", "2026-12-02");
    const ceCandles = sim.candlesByStrike[sim.ceStrike].ce;
    const peCandles = sim.candlesByStrike[sim.peStrike].pe;
    const last = ceCandles.length - 1;

    // Force condition 11 (OI dominance) to fail and disable switch #11
    const baseInput = {
      ceStrike: sim.ceStrike,
      peStrike: sim.peStrike,
      ceCandle: ceCandles[last],
      peCandle: peCandles[last],
      pairedCallCandle: ceCandles[last],
      cePrevCandleHigh: ceCandles[last - 1].high,
      pePrevCandleHigh: peCandles[last - 1].high,
      ceAtr: computeAtr(ceCandles, 14)[last],
      peAtr: computeAtr(peCandles, 14)[last],
      ceSt: computeSuperTrend(ceCandles, 5, 1.5)[last],
      peSt: computeSuperTrend(peCandles, 5, 1.5)[last],
      ceVwap: computeSessionVwap(ceCandles, "2026-12-02")[last],
      peVwap: computeSessionVwap(peCandles, "2026-12-02")[last],
      ceLevels: computeDailyLevels(ceCandles, "2026-12-02", 5),
      peLevels: computeDailyLevels(peCandles, "2026-12-02", 5),
      pairedCallLevels: computeDailyLevels(ceCandles, "2026-12-02", 5),
      ceBasketPct: 12,
      peBasketPct: -6,
      ce2Up: true,
      pe2Dn: true,
      pe2Up: false,
      ce2Dn: false,
      ceUpCount3: 3,
      peDnCount3: 3,
      peUpCount3: 0,
      ceDnCount3: 0,
      ceOiChange: 500_000, // Fails PUT > CALL OI check #11
      peOiChange: 100_000,
      hasBaseData: true,
      vix: sim.vix,
    };

    const strict = evaluateSignals(baseInput);
    expect(strict.call.passedCount).toBe(10);
    expect(strict.call.totalCount).toBe(11);
    expect(strict.call.action).not.toBe("BUY");

    const bypassed = evaluateSignals({
      ...baseInput,
      config: {
        ...DEFAULT_SIGNAL_CONFIG,
        enabledConditions: { ...DEFAULT_SIGNAL_CONFIG.enabledConditions, 11: false },
      },
    });
    expect(bypassed.call.passedCount).toBe(10);
    expect(bypassed.call.totalCount).toBe(10);
    expect(bypassed.call.buyChecks[10].enabled).toBe(false);
    expect(bypassed.call.action).toBe("BUY");
  });

  it("supports point-in-time maxTime cutoff, session date extraction, and backtest performance stats", () => {
    const sim = buildSimulatedSession("sell-exit", "2026-12-02");
    const ceCandles = sim.candlesByStrike[sim.ceStrike].ce;
    const peCandles = sim.candlesByStrike[sim.peStrike].pe;

    const dates = extractSessionDates(ceCandles);
    expect(dates).toEqual(["2026-12-02", "2026-12-01"]);

    // Early cutoff at bar 2 (09:25 IST) -> no exit trades yet
    const earlyTime = ceCandles.filter((c) => c.time >= Math.floor(Date.parse("2026-12-02T09:15:00+05:30") / 1000))[2].time;
    const earlyBasket = computeBasketSummary({
      strikes: sim.strikes,
      centerStrike: sim.centerStrike,
      sessionDateIst: "2026-12-02",
      candlesByStrike: sim.candlesByStrike,
      baseOi: sim.baseOi,
      chain: sim.chain,
      maxTime: earlyTime,
    });
    expect(earlyBasket.series.every((pt) => pt.time <= earlyTime)).toBe(true);

    const earlyScan = scanIntradayTrades({
      ceStrike: sim.ceStrike,
      peStrike: sim.peStrike,
      sessionDateIst: "2026-12-02",
      ceCandles,
      peCandles,
      pairedCallCandles: ceCandles,
      basketSeries: earlyBasket.series,
      vix: sim.vix,
      maxTime: earlyTime,
    });
    const earlyStats = computeBacktestStats(earlyScan.events, earlyScan.activeCall, earlyScan.activePut);
    expect(earlyStats.completedTrades).toBe(0);

    // Full session -> closed trade & backtest metrics populated
    const fullBasket = computeBasketSummary({
      strikes: sim.strikes,
      centerStrike: sim.centerStrike,
      sessionDateIst: "2026-12-02",
      candlesByStrike: sim.candlesByStrike,
      baseOi: sim.baseOi,
      chain: sim.chain,
    });
    const fullScan = scanIntradayTrades({
      ceStrike: sim.ceStrike,
      peStrike: sim.peStrike,
      sessionDateIst: "2026-12-02",
      ceCandles,
      peCandles,
      pairedCallCandles: ceCandles,
      basketSeries: fullBasket.series,
      vix: sim.vix,
    });
    const fullStats = computeBacktestStats(fullScan.events, fullScan.activeCall, fullScan.activePut);
    expect(fullStats.totalSignals).toBeGreaterThanOrEqual(1);
    expect(fullStats.completedTrades).toBeGreaterThanOrEqual(1);
    expect(fullStats.wins + fullStats.losses).toBeLessThanOrEqual(fullStats.completedTrades);
  });

  it("supports 1m and 3m timeframes while keeping base prices & OI anchored to first 5m candle (09:15-09:20)", () => {
    const sim5m = buildSimulatedSession("call-buy", "2026-12-02", "5m");
    const sim3m = buildSimulatedSession("call-buy", "2026-12-02", "3m");
    const sim1m = buildSimulatedSession("call-buy", "2026-12-02", "1m");

    const dayStart = Math.floor(Date.parse("2026-12-02T09:15:00+05:30") / 1000);
    const bars1m = sim1m.candlesByStrike[sim1m.ceStrike].ce.filter((c) => c.time >= dayStart);
    const bars3m = sim3m.candlesByStrike[sim3m.ceStrike].ce.filter((c) => c.time >= dayStart);

    expect(bars1m[1].time - bars1m[0].time).toBe(60);
    expect(bars3m[1].time - bars3m[0].time).toBe(180);

    const basket5m = computeBasketSummary({
      strikes: sim5m.strikes,
      centerStrike: sim5m.centerStrike,
      sessionDateIst: "2026-12-02",
      candlesByStrike: sim5m.candlesByStrike,
      baseCandlesByStrike: sim5m.baseCandlesByStrike,
      baseOi: sim5m.baseOi,
      chain: sim5m.chain,
    });
    const basket3m = computeBasketSummary({
      strikes: sim3m.strikes,
      centerStrike: sim3m.centerStrike,
      sessionDateIst: "2026-12-02",
      candlesByStrike: sim3m.candlesByStrike,
      baseCandlesByStrike: sim3m.baseCandlesByStrike,
      baseOi: sim3m.baseOi,
      chain: sim3m.chain,
    });
    const basket1m = computeBasketSummary({
      strikes: sim1m.strikes,
      centerStrike: sim1m.centerStrike,
      sessionDateIst: "2026-12-02",
      candlesByStrike: sim1m.candlesByStrike,
      baseCandlesByStrike: sim1m.baseCandlesByStrike,
      baseOi: sim1m.baseOi,
      chain: sim1m.chain,
    });

    // Base price totals stay locked to the 09:15-09:20 5m close across all timeframes
    expect(basket3m.ceBasePriceTotal).toBeCloseTo(basket5m.ceBasePriceTotal, 4);
    expect(basket1m.ceBasePriceTotal).toBeCloseTo(basket5m.ceBasePriceTotal, 4);
    expect(basket1m.peBasePriceTotal).toBeCloseTo(basket5m.peBasePriceTotal, 4);

    // 1m and 3m scans evaluate trades cleanly on sell-exit scenario
    const exit1m = buildSimulatedSession("sell-exit", "2026-12-02", "1m");
    const exitBasket1m = computeBasketSummary({
      strikes: exit1m.strikes,
      centerStrike: exit1m.centerStrike,
      sessionDateIst: "2026-12-02",
      candlesByStrike: exit1m.candlesByStrike,
      baseCandlesByStrike: exit1m.baseCandlesByStrike,
      baseOi: exit1m.baseOi,
      chain: exit1m.chain,
    });
    const exitScan1m = scanIntradayTrades({
      ceStrike: exit1m.ceStrike,
      peStrike: exit1m.peStrike,
      sessionDateIst: "2026-12-02",
      ceCandles: exit1m.candlesByStrike[exit1m.ceStrike].ce,
      peCandles: exit1m.candlesByStrike[exit1m.peStrike].pe,
      pairedCallCandles: exit1m.candlesByStrike[exit1m.ceStrike].ce,
      basketSeries: exitBasket1m.series,
      vix: exit1m.vix,
      config: { ...DEFAULT_SIGNAL_CONFIG, timeframe: "1m" },
    });
    expect(exitScan1m.events.length).toBeGreaterThanOrEqual(1);
  });

  it("executes Option Sell mode: CALL BUY sells PE of same strike & PUT BUY sells CE of same strike with inverted SL/TG/TSL", () => {
    // 1) CALL BUY scenario -> triggers SELL PE on ceStrike (24800 PE)
    const callSim = buildSimulatedSession("call-buy", "2026-12-02");
    const callBasket = computeBasketSummary({
      strikes: callSim.strikes,
      centerStrike: callSim.centerStrike,
      sessionDateIst: "2026-12-02",
      candlesByStrike: callSim.candlesByStrike,
      baseCandlesByStrike: callSim.baseCandlesByStrike,
      baseOi: callSim.baseOi,
      chain: callSim.chain,
    });
    const callSellScan = scanIntradayTrades({
      ceStrike: callSim.ceStrike,
      peStrike: callSim.peStrike,
      sessionDateIst: "2026-12-02",
      ceCandles: callSim.candlesByStrike[callSim.ceStrike].ce,
      peCandles: callSim.candlesByStrike[callSim.peStrike].pe,
      pairedCallCandles: callSim.candlesByStrike[callSim.ceStrike].ce,
      ceStrikePeCandles: callSim.candlesByStrike[callSim.ceStrike].pe,
      peStrikeCeCandles: callSim.candlesByStrike[callSim.peStrike].ce,
      basketSeries: callBasket.series,
      vix: callSim.vix,
      config: { ...DEFAULT_SIGNAL_CONFIG, tradeMode: "sell" },
    });

    const peShortSig = callSellScan.events.find(
      (e) => e.eventType === "SIGNAL" && e.triggeredBy === "CE",
    );
    const peShortFill = callSellScan.events.find(
      (e) => e.eventType === "FILL" && e.triggeredBy === "CE",
    );
    expect(peShortSig).toBeDefined();
    expect(peShortSig?.side).toBe("PE");
    expect(peShortSig?.strike).toBe(callSim.ceStrike);
    expect(peShortSig?.action).toBe("SELL");
    expect(peShortSig?.positionDirection).toBe("SHORT");

    expect(peShortFill).toBeDefined();
    expect(peShortFill!.initialSl!).toBeGreaterThan(peShortFill!.entryPrice!);
    expect(peShortFill!.target!).toBeLessThan(peShortFill!.entryPrice!);

    // 2) PUT BUY scenario -> triggers SELL CE on peStrike (24900 CE) & earns positive short P&L as CE drops
    const putSim = buildSimulatedSession("put-buy", "2026-12-02");
    const putBasket = computeBasketSummary({
      strikes: putSim.strikes,
      centerStrike: putSim.centerStrike,
      sessionDateIst: "2026-12-02",
      candlesByStrike: putSim.candlesByStrike,
      baseCandlesByStrike: putSim.baseCandlesByStrike,
      baseOi: putSim.baseOi,
      chain: putSim.chain,
    });
    const putSellScan = scanIntradayTrades({
      ceStrike: putSim.ceStrike,
      peStrike: putSim.peStrike,
      sessionDateIst: "2026-12-02",
      ceCandles: putSim.candlesByStrike[putSim.ceStrike].ce,
      peCandles: putSim.candlesByStrike[putSim.peStrike].pe,
      pairedCallCandles: putSim.candlesByStrike[putSim.ceStrike].ce,
      ceStrikePeCandles: putSim.candlesByStrike[putSim.ceStrike].pe,
      peStrikeCeCandles: putSim.candlesByStrike[putSim.peStrike].ce,
      basketSeries: putBasket.series,
      vix: putSim.vix,
      config: { ...DEFAULT_SIGNAL_CONFIG, tradeMode: "sell" },
    });

    const ceShortSig = putSellScan.events.find(
      (e) => e.eventType === "SIGNAL" && e.triggeredBy === "PE",
    );
    expect(ceShortSig).toBeDefined();
    expect(ceShortSig?.side).toBe("CE");
    expect(ceShortSig?.strike).toBe(putSim.peStrike);
    expect(ceShortSig?.action).toBe("SELL");

    const sellStats = computeBacktestStats(
      putSellScan.events,
      putSellScan.activeCall,
      putSellScan.activePut,
    );
    expect(sellStats.totalSignals).toBeGreaterThanOrEqual(1);
    expect(sellStats.completedTrades + sellStats.openTrades).toBeGreaterThanOrEqual(1);
  });

  it("extends Target when enabled and 5-strike PE OI < OI[-2] and CE OI < OI[-2], skipping fixed TG to trail via TSL", () => {
    const sim = buildSimulatedSession("sell-exit", "2026-12-02", "5m");
    const basket = computeBasketSummary({
      strikes: sim.strikes,
      centerStrike: sim.centerStrike,
      sessionDateIst: "2026-12-02",
      candlesByStrike: sim.candlesByStrike,
      baseCandlesByStrike: sim.baseCandlesByStrike,
      baseOi: sim.baseOi,
      chain: sim.chain,
    });

    // Both 5-strike PE OI and CE OI drop strictly relative to (i - 2) while keeping PE OI > CE OI (#11)
    const fallingOiSeries = basket.series.map((pt, idx) => ({
      ...pt,
      ceOiChange: 50_000 - 10_000 * idx,
      peOiChange: 200_000 - 10_000 * idx,
    }));
    expect(isFiveStrikeOiExtendTargetActive(fallingOiSeries, 1)).toBe(false);
    expect(isFiveStrikeOiExtendTargetActive(fallingOiSeries, 2)).toBe(true);
    expect(
      isFiveStrikeOiExtendTargetActive(
        [
          fallingOiSeries[0],
          fallingOiSeries[1],
          { ...fallingOiSeries[2], ceOiChange: 60_000 }, // CE not lower than idx 0 -> false
        ],
        2,
      ),
    ).toBe(false);

    // Extend sell-exit after its 09:50 FILL (158.5, TG=163.5): rally to 180 at 09:55 then pull back at 10:00
    const rawCe = sim.candlesByStrike[sim.ceStrike].ce;
    const rawPe = sim.candlesByStrike[sim.peStrike].pe;
    const tLast = rawCe[rawCe.length - 1].time;
    const tExtra = tLast + 300;
    const ceCandles = [
      ...rawCe.slice(0, -2),
      { ...rawCe[rawCe.length - 2], open: 160, high: 182, low: 159, close: 180 }, // 09:55 -> crosses TG 163.5
      { ...rawCe[rawCe.length - 1], open: 178, high: 179, low: 150, close: 152 }, // 10:00 -> closed bar pullback below TSL (~159.3)
      { ...rawCe[rawCe.length - 1], time: tExtra, open: 152, high: 154, low: 148, close: 150 },
    ];
    const peCandles = [
      ...rawPe,
      { ...rawPe[rawPe.length - 1], time: tExtra },
    ];
    const extendedFallingOi = [
      ...fallingOiSeries,
      {
        ...fallingOiSeries[fallingOiSeries.length - 1],
        time: tExtra,
        ceOiChange: fallingOiSeries[fallingOiSeries.length - 1].ceOiChange - 10_000,
        peOiChange: fallingOiSeries[fallingOiSeries.length - 1].peOiChange - 10_000,
      },
    ];

    const cfgOff = { ...DEFAULT_SIGNAL_CONFIG, targetCapPoints: 5, extendTargetEnable: false };
    const offScan = scanIntradayTrades({
      ceStrike: sim.ceStrike,
      peStrike: sim.peStrike,
      sessionDateIst: "2026-12-02",
      ceCandles,
      peCandles,
      pairedCallCandles: ceCandles,
      basketSeries: extendedFallingOi,
      vix: sim.vix,
      config: cfgOff,
    });
    expect(offScan.events.some((e) => e.side === "CE" && e.exitType === "TG")).toBe(true);

    const cfgOn = { ...cfgOff, extendTargetEnable: true };
    const onScan = scanIntradayTrades({
      ceStrike: sim.ceStrike,
      peStrike: sim.peStrike,
      sessionDateIst: "2026-12-02",
      ceCandles,
      peCandles,
      pairedCallCandles: ceCandles,
      basketSeries: extendedFallingOi,
      vix: sim.vix,
      config: cfgOn,
    });
    // Fixed TG exit was skipped while OI condition held; trade trailed via TSL and exited via TSL on 10:00 pullback
    expect(onScan.events.some((e) => e.side === "CE" && e.exitType === "TG")).toBe(false);
    const tslExit = onScan.events.find((e) => e.side === "CE" && e.exitType === "TSL");
    expect(tslExit).toBeDefined();
  });
});
