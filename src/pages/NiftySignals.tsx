/**
 * NIFTY Option Signals: 5-Minute Call & Put Buy/Sell Scanner (CALL.afl Logic).
 *
 * Implements:
 *  - Auto Strike Selection: Floor CE Strike, Ceil PE Strike & Synthetic-Futures 5-Strike Center
 *  - 5-Strike Basket Engine: Aggregate CE%/PE% price change, 2-of-3 bar momentum, Intraday OI (L)
 *  - 11-Condition BUY Checklist + Trade Time Gate + S/R Block Filters 1 & 2
 *  - Dynamic VIX/ATR Initial SL, Target Cap, Equal-Move TSL & Near-Target Protection state machine
 */
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Calendar,
  CheckCircle2,
  Clock,
  FlaskConical,
  Pause,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  TrendingDown,
  TrendingUp,
  Volume2,
  VolumeX,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/PageHeader";
import { paperTradingUrl } from "@/components/option-chain/basket";
import { AlgoOrderPanel } from "@/components/signals/AlgoOrderPanel";
import { SignalIndicatorChart } from "@/components/signals/SignalIndicatorChart";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useNiftySignals, type SignalMode } from "@/hooks/useNiftySignals";
import { useSignalAlgoOrder } from "@/hooks/useSignalAlgoOrder";
import { formatCompactIN, formatTimeIST } from "@/lib/options";
import {
  computeVixTargetMult,
  DEFAULT_ENABLED_CONDITIONS,
  DEFAULT_SIGNAL_CONFIG,
  isFiveStrikeOiExtendTargetActive,
  timeframeMinutes,
  type ActiveTradeState,
  type PutTargetMode,
  type SideEvaluation,
  type SignalConfig,
  type SignalTimeframe,
  type SignalTradeMode,
  type TslExitMode,
} from "@/lib/signals/niftySignalEngine";
import { cn } from "@/lib/utils";

function playSignalTone(action: "BUY" | "SELL") {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const freqs = action === "BUY" ? [587.33, 880] : [523.25, 392];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = f;
      gain.gain.setValueAtTime(0.08, ctx.currentTime + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.14 + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + idx * 0.14);
      osc.stop(ctx.currentTime + idx * 0.14 + 0.26);
    });
  } catch {
    /* audio blocked */
  }
}

function fmtSignedOi(v: number): string {
  const sign = v > 0 ? "+" : v < 0 ? "-" : "";
  return `${sign}${formatCompactIN(Math.abs(v))}`;
}

function fmtLakhs(v: number, digits = 2): string {
  const lakhs = v / 100_000;
  return `${lakhs >= 0 ? "+" : ""}${lakhs.toFixed(digits)}L`;
}

function fmtNum(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return v.toFixed(digits);
}

function SignalSideCard({
  evaluation,
  activeTrade,
  sellOppositeLtp,
  expiry,
  config,
  onToggleCondition,
  onEnableAllConditions,
}: {
  evaluation: SideEvaluation;
  activeTrade: ActiveTradeState | null;
  sellOppositeLtp: number | null;
  expiry: string;
  config: SignalConfig;
  onToggleCondition: (id: number, enabled: boolean) => void;
  onEnableAllConditions: () => void;
}) {
  const isCall = evaluation.side === "CE";
  const sideLabel = isCall ? "CALL (CE)" : "PUT (PE)";
  const isSellMode = config.tradeMode === "sell";
  const execSide: "CE" | "PE" = isSellMode ? (isCall ? "PE" : "CE") : evaluation.side;
  const {
    strike,
    action,
    passedCount,
    totalCount,
    srOk,
    tradeTimeAllowed,
    srFilter1Passed,
    srFilter2Passed,
    sr1BlockedBy,
    sr2BlockedBy,
    tradeWindowStr,
    buyChecks,
    sellChecks,
    projectedLevels,
    metrics,
  } = evaluation;

  const badgeVariant = action === "BUY" ? "bullish" : action === "SELL" ? "bearish" : "outline";
  const badgeText =
    action === "BUY"
      ? isSellMode
        ? `SELL ${execSide} ← ${isCall ? "CALL" : "PUT"} (${passedCount}/${totalCount})`
        : `${isCall ? "CALL" : "PUT"} BUY (${passedCount}/${totalCount})`
      : action === "SELL"
        ? `${isCall ? "CALL" : "PUT"} SELL / EXIT`
        : `WAIT (${passedCount}/${totalCount})`;

  const legUrl = paperTradingUrl([
    {
      symbol: "NIFTY",
      expiry: expiry || "2026-12-03",
      strike: strike || 24800,
      type: execSide,
      side: isSellMode || action === "SELL" ? "SELL" : "BUY",
      lots: 1,
      premium: (isSellMode ? sellOppositeLtp : metrics.ltp) || metrics.ltp || 0,
      iv: null,
    },
  ]);

  return (
    <Card
      className={cn(
        "border transition-colors",
        action === "BUY" && "border-bullish/60 bg-bullish/[0.03]",
        action === "SELL" && "border-bearish/60 bg-bearish/[0.03]",
      )}
    >
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {isCall ? (
              <TrendingUp className="h-4 w-4 text-bullish" aria-hidden="true" />
            ) : (
              <TrendingDown className="h-4 w-4 text-bearish" aria-hidden="true" />
            )}
            <CardTitle className="text-base">
              NIFTY {strike > 0 ? strike : "—"} {sideLabel}
            </CardTitle>
          </div>
          <div className="flex items-center gap-1.5">
            {activeTrade && (
              <>
                <Badge variant={activeTrade.status === "OPEN" ? "bullish" : "warning"} className="text-[10px]">
                  {activeTrade.status === "OPEN"
                    ? activeTrade.positionDirection === "SHORT"
                      ? `SHORT ${activeTrade.strike} ${activeTrade.side} @ ₹${activeTrade.entryPrice.toFixed(1)}`
                      : `OPEN @ ₹${activeTrade.entryPrice.toFixed(1)}`
                    : activeTrade.positionDirection === "SHORT"
                      ? `NEXT OPEN SELL ${activeTrade.strike} ${activeTrade.side}`
                      : "NEXT OPEN FILL PENDING"}
                </Badge>
                {activeTrade.status === "OPEN" && activeTrade.targetExtended && (
                  <Badge variant="warning" className="text-[10px]">
                    TG Extended (TSL)
                  </Badge>
                )}
              </>
            )}
            <Badge variant={badgeVariant} className="font-semibold">
              {badgeText}
            </Badge>
          </div>
        </div>
        <CardDescription className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 font-num text-xs">
          <span>
            Close: <strong className="text-foreground">₹{fmtNum(metrics.ltp)}</strong>
          </span>
          {isSellMode && (
            <span>
              Sell {execSide} LTP: <strong className="text-foreground">₹{fmtNum(sellOppositeLtp)}</strong>
            </span>
          )}
          <span>VWAP: ₹{fmtNum(metrics.vwap)}</span>
          <span>ST({config.stPeriod},{config.stMultiplier}): ₹{fmtNum(metrics.superTrend)}</span>
          <span>Ref(H,-1): ₹{fmtNum(metrics.prevCandleHigh)}</span>
          <span>ATR({config.atrPeriod}): {fmtNum(metrics.atr)}</span>
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* 11 Buy Conditions with per-condition ON/OFF switches */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-label text-muted-foreground">
              Buy Conditions ({passedCount}/{totalCount})
              {totalCount < buyChecks.length && (
                <span className="ml-1.5 text-[10px] text-amber-500">
                  ({buyChecks.length - totalCount} OFF)
                </span>
              )}
            </p>
            {totalCount < buyChecks.length && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-5 px-1.5 text-[10px]"
                onClick={onEnableAllConditions}
              >
                Enable All 11
              </Button>
            )}
          </div>
          <ul className="divide-y divide-border/60 rounded-md border border-border/70">
            {buyChecks.map((c) => (
              <li
                key={c.id}
                className={cn(
                  "flex items-center justify-between gap-2 px-2.5 py-1.5 text-body-sm transition-opacity",
                  !c.enabled && "bg-muted/25 opacity-60",
                )}
              >
                <div className="flex min-w-0 items-center gap-2">
                  {!c.enabled ? (
                    <Badge variant="outline" className="h-4 px-1 text-[9px] font-semibold">
                      OFF
                    </Badge>
                  ) : c.passed ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-bullish" aria-hidden="true" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50" aria-hidden="true" />
                  )}
                  <div className="min-w-0">
                    <span
                      className={cn(
                        "font-medium",
                        !c.enabled && "line-through text-muted-foreground",
                        c.enabled && (c.passed ? "text-foreground" : "text-muted-foreground"),
                      )}
                    >
                      {c.id}. {c.name}
                    </span>
                    <span className="ml-1.5 text-xs text-muted-foreground">({c.requirement})</span>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span
                    className={cn(
                      "font-num text-xs tabular-nums",
                      !c.enabled
                        ? "text-muted-foreground"
                        : c.passed
                          ? "font-semibold text-bullish"
                          : "text-muted-foreground",
                    )}
                  >
                    {c.actual}
                  </span>
                  <Switch
                    checked={c.enabled}
                    onCheckedChange={(checked) => onToggleCondition(c.id, checked)}
                    aria-label={`${evaluation.side} Condition ${c.id}: ${c.name}`}
                    className="scale-75 origin-right"
                  />
                </div>
              </li>
            ))}
          </ul>
        </div>

        {/* Execution Gates + Active/Projected Risk Levels */}
        <div className="grid gap-2 sm:grid-cols-3 text-xs">
          <div className={cn("rounded-md border px-2.5 py-1.5", tradeTimeAllowed ? "border-bullish/40 bg-bullish/5" : "border-border/60")}>
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Trade Window</div>
            <div className="font-num font-semibold">
              {tradeWindowStr} ({tradeTimeAllowed ? "PASS" : "CLOSED"})
            </div>
          </div>
          <div
            className={cn("rounded-md border px-2.5 py-1.5", srOk ? "border-bullish/40 bg-bullish/5" : "border-bearish/40 bg-bearish/10")}
            title={[...sr1BlockedBy, ...sr2BlockedBy].join(", ") || "No S/R levels inside cap distance"}
          >
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
              S/R Filters (cap {projectedLevels.srTargetDist} pts)
            </div>
            <div className="font-num font-semibold">
              SR1:{(isCall ? config.callSrFilter : config.putSrFilter) ? (srFilter1Passed ? "OK" : `BLK (${sr1BlockedBy[0] ?? ""})`) : "OFF"} · SR2:
              {(isCall ? config.putSrFilter : config.callSrFilter) ? (srFilter2Passed ? "OK" : `BLK (${sr2BlockedBy[0] ?? ""})`) : "OFF"}
            </div>
          </div>
          <div className="rounded-md border border-border/70 px-2.5 py-1.5">
            <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
              {activeTrade?.status === "OPEN"
                ? activeTrade.positionDirection === "SHORT"
                  ? "Short SL / TSL / TG"
                  : "Active SL / TSL / TG"
                : isSellMode
                  ? `Short Rule (${execSide} · ${strike || "—"})`
                  : `Proj SL / TG (mult ${projectedLevels.targetAtrMult.toFixed(2)})`}
            </div>
            <div className="font-num font-semibold">
              {activeTrade?.status === "OPEN"
                ? `₹${activeTrade.initialSl.toFixed(1)} / ₹${activeTrade.tsl.toFixed(1)} / ₹${activeTrade.target.toFixed(1)}`
                : isSellMode
                  ? `SL +${config.initialSlAtrMult.toFixed(1)}×ATR · TG −${projectedLevels.targetAtrMult.toFixed(2)}×ATR`
                  : projectedLevels.initialSl !== null && projectedLevels.target !== null
                    ? `₹${projectedLevels.initialSl.toFixed(1)} / ₹${projectedLevels.target.toFixed(1)}`
                    : "Need ATR warmup"}
            </div>
          </div>
        </div>

        {/* Sell / Bearish Monitor */}
        <div className="space-y-1.5">
          <p className="text-label text-muted-foreground">Sell / Bearish Conditions</p>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {sellChecks.map((c) => (
              <div
                key={c.id}
                className={cn(
                  "flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs",
                  c.passed ? "border-bearish/40 bg-bearish/10 text-foreground" : "border-border/60 text-muted-foreground",
                )}
              >
                <span className="truncate font-medium">{c.name}</span>
                <span className="shrink-0 font-num">{c.passed ? "TRIGGERED" : "OK"}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Action Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="font-num text-[11px] text-muted-foreground">
            Range: {fmtNum(metrics.candleRange)} · Wick:{" "}
            {metrics.upperWickPct !== null ? `${metrics.upperWickPct.toFixed(1)}%` : "—"} · PDH:{" "}
            {fmtNum(metrics.dailyLevels.prevDayHigh, 1)} · Open: {fmtNum(metrics.dailyLevels.dayOpen, 1)}
          </div>
          <Button asChild size="sm" variant={action === "WAIT" ? "outline" : "default"}>
            <Link to={legUrl}>
              {isSellMode || action === "SELL" ? (
                <ArrowDownRight className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {isSellMode
                ? `Stage SELL ${strike > 0 ? `${strike} ` : ""}${execSide} in Paper`
                : `Stage ${action === "SELL" ? "SELL" : "BUY"} ${evaluation.side} in Paper`}
            </Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export default function NiftySignals() {
  useDocumentTitle("NIFTY Signals");
  const {
    mode,
    setMode,
    sessionDateIst,
    selectedDate,
    setSelectedDate,
    availableDates,
    expiry,
    setExpiry,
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
    baseMeta,
    recaptureBase,
    callEval,
    putEval,
    activeCallTrade,
    activePutTrade,
    ceCandles,
    peCandles,
    ceSellLtp,
    peSellLtp,
    timeline,
    backtestStats,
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
    isFetching,
    chainSource,
    candleSource,
    refreshAll,
  } = useNiftySignals();

  const [soundEnabled, setSoundEnabled] = useState(true);
  const [centerInput, setCenterInput] = useState("");
  const lastNotifiedRef = useRef<string>("");

  const algoOrder = useSignalAlgoOrder({
    mode,
    sessionDateIst,
    timeframe: config.timeframe,
    tradeMode: config.tradeMode,
    signalConfig: config,
    manualCenter,
    selectedStrikeOverride,
    expiry,
    evalCeStrike,
    ceLtp: callEval.metrics.ltp,
    isReplaying,
    isHistoricalDate,
    hasLoadedData: ceCandles.length > 0 || peCandles.length > 0 || !isFetching,
    timeline,
    resolveSecurityId,
    resolveQuoteLtp,
  });

  const handleToggleCondition = (id: number, enabled: boolean) => {
    setConfig({
      ...config,
      enabledConditions: {
        ...DEFAULT_ENABLED_CONDITIONS,
        ...config.enabledConditions,
        [id]: enabled,
      },
    });
  };

  const handleEnableAllConditions = () => {
    setConfig({
      ...config,
      enabledConditions: { ...DEFAULT_ENABLED_CONDITIONS },
    });
  };

  // Trigger audio + toast notification on BUY / SELL flips
  useEffect(() => {
    const events: Array<{ side: string; strike: number; action: "BUY" | "SELL"; count: string }> = [];
    if (callEval.action !== "WAIT") {
      events.push({ side: "CALL", strike: evalCeStrike, action: callEval.action, count: `${callEval.passedCount}/${callEval.totalCount}` });
    }
    if (putEval.action !== "WAIT") {
      events.push({ side: "PUT", strike: evalPeStrike, action: putEval.action, count: `${putEval.passedCount}/${putEval.totalCount}` });
    }
    if (events.length === 0) return;

    const sigKey = `${mode}:${config.tradeMode}:${events.map((e) => `${e.side}-${e.strike}-${e.action}`).join(",")}:${timeline[0]?.time ?? 0}`;
    if (lastNotifiedRef.current === sigKey) return;
    lastNotifiedRef.current = sigKey;

    for (const ev of events) {
      if (soundEnabled) playSignalTone(ev.action);
      if (ev.action === "BUY") {
        if (config.tradeMode === "sell") {
          const soldLeg = ev.side === "CALL" ? "PE" : "CE";
          toast.success(
            `NIFTY ${ev.strike} ${ev.side} BUY (${ev.count}) → SELL ${ev.strike} ${soldLeg}`,
          );
        } else {
          toast.success(`NIFTY ${ev.strike} ${ev.side} BUY Signal Triggered (${ev.count} enabled conditions met)`);
        }
      } else {
        toast.error(`NIFTY ${ev.strike} ${ev.side} SELL / Bearish Signal Triggered`);
      }
    }
  }, [callEval.action, callEval.passedCount, callEval.totalCount, putEval.action, putEval.passedCount, putEval.totalCount, evalCeStrike, evalPeStrike, mode, config.tradeMode, timeline, soundEnabled]);

  const cOi = basketSummary.ceOiChange;
  const pOi = basketSummary.peOiChange;
  const oiDiff = pOi - cOi;
  const oiTot = Math.max(Math.abs(cOi) + Math.abs(pOi), 1);
  const putOiPct = (Math.max(pOi, 0) / oiTot) * 100;
  const pcrOi = Math.abs(cOi) > 100 ? Math.abs(pOi) / Math.abs(cOi) : 0;

  const ceBasketCall = basketSummary.cePriceChangePct > 0;
  const peBasketPut = basketSummary.pePriceChangePct > 0;
  const priceBiasText =
    ceBasketCall && !peBasketPut
      ? "CALL BUY"
      : peBasketPut && !ceBasketCall
        ? "PUT BUY"
        : ceBasketCall && peBasketPut
          ? "BOTH > 0%"
          : "WAIT";

  const oiBiasText = !basketSummary.hasBaseData
    ? "Awaiting 09:15 Base"
    : pOi > cOi
      ? "CALL BUY (PUT OI > CALL OI)"
      : cOi > pOi
        ? "PUT BUY (CALL OI > PUT OI)"
        : "WAIT";

  const vixMult = computeVixTargetMult(vix, config.targetPercentage);
  const tfMin = timeframeMinutes(config.timeframe);
  const extendOiConditionLive =
    basketSummary.series.length >= 3 &&
    isFiveStrikeOiExtendTargetActive(basketSummary.series, basketSummary.series.length - 1);

  const handleTimeframeChange = (tf: SignalTimeframe) => {
    if (config.timeframe === tf) return;
    setConfig({ ...config, timeframe: tf });
  };

  const handleTradeModeChange = (tradeMode: SignalTradeMode) => {
    if (config.tradeMode === tradeMode) return;
    setConfig({ ...config, tradeMode });
  };

  return (
    <div className="space-y-4">
      <PageHeader
        icon={Activity}
        title="NIFTY Option Signals"
        description={
          config.tradeMode === "sell"
            ? `${tfMin}-minute Option Sell scanner (${basketStrikes.length}-strike synthetic basket · Base 09:15–09:20 5m · CALL Buy → SELL PE, PUT Buy → SELL CE same strike).`
            : `${tfMin}-minute CALL & PUT scanner matching CALL.afl logic (${basketStrikes.length}-strike synthetic basket · Base 09:15–09:20 5m · Interval ${config.strikeInterval} · VIX Target mult ${vixMult.toFixed(2)}).`
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Trade logic mode"
              title="Option Buy: buy triggered CE/PE · Option Sell: check all conditions, sell opposite leg of same strike"
              className="inline-flex h-8 items-center rounded-md border border-input bg-background p-0.5"
            >
              {(
                [
                  { value: "buy", label: "Option Buy" },
                  { value: "sell", label: "Option Sell" },
                ] as const
              ).map((opt) => {
                const active = config.tradeMode === opt.value;
                return (
                  <Button
                    key={opt.value}
                    type="button"
                    size="sm"
                    variant={active ? "default" : "ghost"}
                    onClick={() => handleTradeModeChange(opt.value)}
                    aria-pressed={active}
                    className={cn(
                      "h-7 px-2.5 text-xs",
                      !active && "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {opt.label}
                  </Button>
                );
              })}
            </div>

            <div
              role="group"
              aria-label="Signal timeframe"
              title="Candle timeframe (base strikes & 09:15 prices stay anchored to the first 5m candle)"
              className="inline-flex h-8 items-center rounded-md border border-input bg-background p-0.5"
            >
              {(["1m", "3m", "5m"] as const).map((tf) => {
                const active = config.timeframe === tf;
                return (
                  <Button
                    key={tf}
                    type="button"
                    size="sm"
                    variant={active ? "default" : "ghost"}
                    onClick={() => handleTimeframeChange(tf)}
                    aria-pressed={active}
                    className={cn(
                      "h-7 px-2.5 font-num text-xs",
                      !active && "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {tf}
                  </Button>
                );
              })}
            </div>

            <Select value={mode} onValueChange={(v) => setMode(v as SignalMode)}>
              <SelectTrigger className="h-8 w-[190px]" aria-label="Signal mode">
                <FlaskConical className="mr-1.5 h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="live">Live Market (Upstox)</SelectItem>
                <SelectItem value="call-buy">Replay: CALL Buy (11/11)</SelectItem>
                <SelectItem value="put-buy">Replay: PUT Buy (11/11)</SelectItem>
                <SelectItem value="sell-exit">Replay: SELL / TSL Exit</SelectItem>
              </SelectContent>
            </Select>

            {mode === "live" && availableDates.length > 0 && (
              <Select
                value={selectedDate || sessionDateIst}
                onValueChange={(v) => setSelectedDate(v === availableDates[0] ? "" : v)}
              >
                <SelectTrigger className="h-8 w-[145px]" aria-label="Backtest session date">
                  <Calendar className="mr-1.5 h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {availableDates.map((d) => (
                    <SelectItem key={d} value={d}>
                      {d}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            {mode === "live" && expiries.length > 0 && (
              <Select value={expiry} onValueChange={setExpiry}>
                <SelectTrigger className="h-8 w-[140px]" aria-label="Expiry">
                  <SelectValue placeholder="Expiry" />
                </SelectTrigger>
                <SelectContent>
                  {expiries.map((e) => (
                    <SelectItem key={e.value} value={e.value}>
                      {e.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            <Button
              size="sm"
              variant="outline"
              onClick={() => setSoundEnabled((s) => !s)}
              aria-pressed={soundEnabled}
              title={soundEnabled ? "Mute signal chimes" : "Enable signal chimes"}
            >
              {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
              <span className="ml-1.5">{soundEnabled ? "Sound On" : "Muted"}</span>
            </Button>

            {mode === "live" && (
              <Button size="sm" variant="outline" onClick={refreshAll} disabled={isFetching}>
                <RefreshCw className={cn("h-3.5 w-3.5", isFetching && "animate-spin")} />
                <span className="ml-1.5">Refresh</span>
              </Button>
            )}
          </div>
        }
      />

      {/* Top Strip: AFL Auto Strike Selection + 5-Strike Live Premium & OI Dashboard */}
      <div className="grid gap-3 md:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">Auto Strike Selection (09:15 IST)</CardTitle>
              <Badge variant={strikeInfo.source === "first-5m" ? "bullish" : "warning"}>
                {strikeInfo.source === "first-5m"
                  ? "09:15 Close"
                  : strikeInfo.source === "manual"
                    ? "Manual Center"
                    : "Spot Fallback"}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-2.5">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-md border border-border/70 p-1.5">
                <div className="text-[10px] text-muted-foreground">CE Floor</div>
                <div className="font-num text-base font-bold text-bullish">{evalCeStrike || "—"}</div>
              </div>
              <div className="rounded-md border border-primary/40 bg-primary/5 p-1.5">
                <div className="text-[10px] text-muted-foreground">PC5 Center</div>
                <div className="font-num text-base font-bold">{strikeInfo.centerStrike || "—"}</div>
              </div>
              <div className="rounded-md border border-border/70 p-1.5">
                <div className="text-[10px] text-muted-foreground">PE Ceil</div>
                <div className="font-num text-base font-bold text-bearish">{evalPeStrike || "—"}</div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
              <span>
                NIFTY 09:15: <strong className="font-num text-foreground">{strikeInfo.firstCandleClose > 0 ? strikeInfo.firstCandleClose.toFixed(2) : "—"}</strong>
                {strikeInfo.syntheticBasis !== null && ` · Basis ${strikeInfo.syntheticBasis >= 0 ? "+" : ""}${strikeInfo.syntheticBasis.toFixed(1)}`}
              </span>
              <span>
                VIX: <strong className="font-num text-foreground">{vix ? vix.toFixed(2) : "—"}</strong> (×{vixMult.toFixed(2)})
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <Select
                value={selectedStrikeOverride ? String(selectedStrikeOverride) : "auto"}
                onValueChange={(v) => setSelectedStrikeOverride(v === "auto" ? null : Number(v))}
              >
                <SelectTrigger className="h-7 flex-1 font-num text-xs" aria-label="Evaluated contract strike">
                  <SelectValue placeholder="Auto (Floor CE / Ceil PE)" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">Auto (CE {strikeInfo.ceStrike || "—"} / PE {strikeInfo.peStrike || "—"})</SelectItem>
                  {basketStrikes.map((s) => (
                    <SelectItem key={s} value={String(s)}>
                      Inspect {s} CE &amp; PE
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {mode === "live" && (
              <div className="flex items-center gap-1.5">
                <Input
                  type="number"
                  step={config.strikeInterval}
                  placeholder="Override Center (e.g. 24800)"
                  value={centerInput}
                  onChange={(e) => setCenterInput(e.target.value)}
                  className="h-7 text-xs font-num"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-7 px-2 text-xs"
                  onClick={() => {
                    const n = Number(centerInput);
                    if (n > 0) setManualCenter(Math.round(n / config.strikeInterval) * config.strikeInterval);
                  }}
                >
                  Set
                </Button>
                {strikeInfo.source === "manual" && (
                  <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setManualCenter(null)}>
                    Auto
                  </Button>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="md:col-span-2">
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">
                  5-Strike Live Premium &amp; OI Dashboard ({basketStrikes.join(" · ") || "—"})
                </CardTitle>
                <Badge variant={priceBiasText === "CALL BUY" ? "bullish" : priceBiasText === "PUT BUY" ? "bearish" : "outline"}>
                  PRICE: {priceBiasText}
                </Badge>
                <Badge variant={!basketSummary.hasBaseData ? "outline" : pOi > cOi ? "bullish" : "bearish"}>
                  OI: {oiBiasText}
                </Badge>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div
                  className="flex items-center gap-1.5 rounded-md border border-border/70 bg-background px-2 py-1"
                  title="Skip fixed Target exit and hold/trail only via TSL while current 5-strike PE OI < PE OI[-2] and CE OI < CE OI[-2]"
                >
                  <Label htmlFor="quick-extend-target" className="cursor-pointer text-xs font-medium">
                    Extend Target
                  </Label>
                  <Switch
                    id="quick-extend-target"
                    checked={config.extendTargetEnable}
                    onCheckedChange={(checked) => setConfig({ ...config, extendTargetEnable: checked })}
                    aria-label="Enable Extend Target"
                  />
                  {config.extendTargetEnable && (
                    <Badge variant={extendOiConditionLive ? "bullish" : "secondary"} className="h-4 px-1.5 text-[10px]">
                      {extendOiConditionLive ? "OI < -2 Active" : "Watching OI"}
                    </Badge>
                  )}
                </div>
                <span className="text-xs text-muted-foreground">
                  {baseMeta.capturedAt
                    ? `Base: ${baseMeta.source} (${formatTimeIST(baseMeta.capturedAt)})`
                    : `Base: ${baseMeta.source}`}
                </span>
                {mode === "live" && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2.5 text-xs"
                    disabled={baseMeta.busy}
                    onClick={() => {
                      void recaptureBase().then(() => toast.success(`Recaptured baseline across ${basketStrikes.length} strikes`));
                    }}
                  >
                    <RefreshCw className={cn("mr-1 h-3 w-3", baseMeta.busy && "animate-spin")} />
                    Recapture Base
                  </Button>
                )}
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid gap-2.5 sm:grid-cols-4">
              <div className="rounded-md border border-border/70 p-2.5">
                <div className="text-xs text-muted-foreground">5-Strike CE% (vs 09:15)</div>
                <div
                  className={cn(
                    "mt-0.5 font-num text-xl font-bold",
                    basketSummary.cePriceChangePct > config.minPremiumChangePct ? "text-bullish" : "text-foreground",
                  )}
                >
                  {basketSummary.cePriceChangePct >= 0 ? "+" : ""}
                  {basketSummary.cePriceChangePct.toFixed(2)}%
                </div>
                <div className="font-num text-[11px] text-muted-foreground">
                  Sum: ₹{basketSummary.ceCurrentPriceTotal.toFixed(1)} (Base ₹{basketSummary.ceBasePriceTotal.toFixed(1)})
                </div>
              </div>

              <div className="rounded-md border border-border/70 p-2.5">
                <div className="text-xs text-muted-foreground">5-Strike PE% (vs 09:15)</div>
                <div
                  className={cn(
                    "mt-0.5 font-num text-xl font-bold",
                    basketSummary.pePriceChangePct > config.minPremiumChangePct
                      ? "text-bullish"
                      : basketSummary.pePriceChangePct < 0
                        ? "text-bearish"
                        : "text-foreground",
                  )}
                >
                  {basketSummary.pePriceChangePct >= 0 ? "+" : ""}
                  {basketSummary.pePriceChangePct.toFixed(2)}%
                </div>
                <div className="font-num text-[11px] text-muted-foreground">
                  DIF (CE−PE): {basketSummary.priceChangeDiff >= 0 ? "+" : ""}
                  {basketSummary.priceChangeDiff.toFixed(2)}%
                </div>
              </div>

              <div className="rounded-md border border-border/70 p-2.5">
                <div className="text-xs text-muted-foreground">CALL Intraday OI (5 strikes)</div>
                <div className={cn("mt-0.5 font-num text-xl font-bold", cOi > pOi ? "text-bearish" : "text-foreground")}>
                  {fmtLakhs(cOi)}
                </div>
                <div className="font-num text-[11px] text-muted-foreground">
                  Base: {formatCompactIN(basketSummary.ceBaseOiTotal)} · Cur: {formatCompactIN(basketSummary.ceCurrentOiTotal)}
                </div>
              </div>

              <div className="rounded-md border border-border/70 p-2.5">
                <div className="text-xs text-muted-foreground">PUT Intraday OI (5 strikes)</div>
                <div className={cn("mt-0.5 font-num text-xl font-bold", pOi > cOi ? "text-bullish" : "text-foreground")}>
                  {fmtLakhs(pOi)}
                </div>
                <div className="font-num text-[11px] text-muted-foreground">
                  Diff: {fmtLakhs(oiDiff)} · Put%: {putOiPct.toFixed(1)}% · PCR: {pcrOi.toFixed(2)}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
              <span>
                Sources: Chain ({chainSource.toUpperCase()}) · {config.timeframe} Basket ({candleSource.toUpperCase()}) · 09:15–09:20 5m Base · Date {sessionDateIst}
              </span>
              <span>AFL Rules: 11 Conditions · 2-of-3 Bar Momentum (CE 2UP / PE 2DN) · Equal-Move TSL &amp; 95%/90% Near-Target Protection</span>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Time Replay & Backtest Scrub Bar */}
      <Card className={cn("border", isReplaying && "border-primary/50 bg-primary/[0.02]")}>
        <CardContent className="flex flex-col gap-3 py-3 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant={isPlaying ? "default" : "outline"}
              onClick={togglePlay}
              disabled={sessionBarTimes.length === 0}
              aria-label={isPlaying ? "Pause time replay" : "Play time replay"}
              className="h-7 px-2.5 text-xs"
            >
              {isPlaying ? <Pause className="mr-1 h-3.5 w-3.5" /> : <Play className="mr-1 h-3.5 w-3.5" />}
              {isPlaying ? "Pause" : "Play"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => stepReplay(-1)}
              disabled={sessionBarTimes.length === 0 || effectiveBarIdx <= 0}
              aria-label={`Step back ${tfMin} ${tfMin === 1 ? "minute" : "minutes"}`}
              className="h-7 px-2 text-xs"
              title={`Previous ${config.timeframe} candle`}
            >
              <SkipBack className="h-3.5 w-3.5" />
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => stepReplay(1)}
              disabled={sessionBarTimes.length === 0 || effectiveBarIdx >= sessionBarTimes.length - 1}
              aria-label={`Step forward ${tfMin} ${tfMin === 1 ? "minute" : "minutes"}`}
              className="h-7 px-2 text-xs"
              title={`Next ${config.timeframe} candle`}
            >
              <SkipForward className="h-3.5 w-3.5" />
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={resetReplayStart}
              disabled={sessionBarTimes.length === 0}
              aria-label="Jump to 09:15 start"
              className="h-7 px-2 text-xs"
              title="Rewind to 09:15 IST"
            >
              <RotateCcw className="mr-1 h-3 w-3" />
              09:15
            </Button>
            <Select
              value={String(playbackSpeedMs)}
              onValueChange={(v) => setPlaybackSpeedMs(Number(v))}
            >
              <SelectTrigger className="h-7 w-[72px] text-xs font-num" aria-label="Replay playback speed">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="1200">1x</SelectItem>
                <SelectItem value="600">2x</SelectItem>
                <SelectItem value="250">4x</SelectItem>
              </SelectContent>
            </Select>
            {replayCursorIdx !== null && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={exitReplay}
                className="h-7 px-2.5 text-xs"
              >
                <Radio className="mr-1 h-3 w-3 text-bullish" />
                Live / End
              </Button>
            )}
          </div>

          <div className="flex flex-1 items-center gap-3 md:px-2">
            <Badge variant={replayCursorIdx !== null ? "default" : "outline"} className="shrink-0 font-num text-xs">
              <Clock className="mr-1 h-3 w-3" />
              {currentBarTimeIst ? `${currentBarTimeIst} IST` : "No bars"}
            </Badge>
            <Slider
              aria-label="Replay time slider"
              min={0}
              max={Math.max(0, sessionBarTimes.length - 1)}
              step={1}
              disabled={sessionBarTimes.length <= 1}
              value={[Math.max(0, effectiveBarIdx)]}
              onValueChange={([val]) => {
                setReplayCursorIdx(val);
              }}
              aria-valuetext={currentBarTimeIst ? `${currentBarTimeIst} IST` : "No bars"}
              className="min-w-[140px]"
            />
            <span className="shrink-0 font-num text-[11px] text-muted-foreground tabular-nums">
              {sessionBarTimes.length > 0 ? `${effectiveBarIdx + 1}/${sessionBarTimes.length}` : "0/0"}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3 font-num text-xs">
            <div className="flex items-center gap-1 text-muted-foreground">
              <BarChart3 className="h-3.5 w-3.5 text-primary" />
              <span>Trades:</span>
              <strong className="text-foreground">
                {backtestStats.completedTrades}
                {backtestStats.openTrades > 0 ? `+${backtestStats.openTrades}` : ""}
              </strong>
            </div>
            <div className="flex items-center gap-1 text-muted-foreground">
              <span>Win%:</span>
              <strong className="text-foreground">{backtestStats.winRatePct.toFixed(0)}%</strong>
            </div>
            <div className="flex items-center gap-1 text-muted-foreground">
              <span>Net:</span>
              <strong
                className={cn(
                  backtestStats.netPnlPoints > 0
                    ? "text-bullish"
                    : backtestStats.netPnlPoints < 0
                      ? "text-bearish"
                      : "text-foreground",
                )}
              >
                {backtestStats.netPnlPoints >= 0 ? "+" : ""}
                {backtestStats.netPnlPoints.toFixed(1)} pts
              </strong>
            </div>
            <div className="flex items-center gap-1 text-muted-foreground">
              <span>Max DD:</span>
              <strong className="text-bearish">-{backtestStats.maxDrawdownPoints.toFixed(1)}</strong>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Algo Order API Control & Execution Log */}
      <AlgoOrderPanel
        algoConfig={algoOrder.algoConfig}
        setAlgoConfig={algoOrder.setAlgoConfig}
        setAlgoEnabled={algoOrder.setAlgoEnabled}
        bearerToken={algoOrder.bearerToken}
        setBearerToken={algoOrder.setBearerToken}
        logs={algoOrder.logs}
        clearLogs={algoOrder.clearLogs}
        busy={algoOrder.busy}
        onSendTestOrder={algoOrder.sendTestOrder}
        isLiveMode={mode === "live"}
        isReplaying={isReplaying}
        isHistoricalDate={isHistoricalDate}
        serverStatus={algoOrder.serverStatus}
        serverBusy={algoOrder.serverBusy}
        onStartServer={algoOrder.startOnServer}
        onStopServer={algoOrder.stopOnServer}
        onTestServer={algoOrder.testOnServer}
        onClearServerLogs={algoOrder.clearServerLogs}
      />

      {/* Interactive Signal & Indicators Graph */}
      <SignalIndicatorChart
        evalCeStrike={evalCeStrike}
        evalPeStrike={evalPeStrike}
        ceCandles={ceCandles}
        peCandles={peCandles}
        callEval={callEval}
        putEval={putEval}
        activeCallTrade={activeCallTrade}
        activePutTrade={activePutTrade}
        timeline={timeline}
        basketSeries={basketSummary.series}
        basketStrikes={basketStrikes}
        config={config}
        sessionDateIst={sessionDateIst}
        isReplaying={isReplaying}
        availableDates={mode === "live" ? availableDates : undefined}
        selectedDate={selectedDate}
        onSelectDate={mode === "live" ? setSelectedDate : undefined}
      />

      {/* Live CALL vs PUT Signal Condition Matrices */}
      <div className="grid gap-4 lg:grid-cols-2">
        <SignalSideCard
          evaluation={callEval}
          activeTrade={activeCallTrade}
          sellOppositeLtp={ceSellLtp}
          expiry={expiry}
          config={config}
          onToggleCondition={handleToggleCondition}
          onEnableAllConditions={handleEnableAllConditions}
        />
        <SignalSideCard
          evaluation={putEval}
          activeTrade={activePutTrade}
          sellOppositeLtp={peSellLtp}
          expiry={expiry}
          config={config}
          onToggleCondition={handleToggleCondition}
          onEnableAllConditions={handleEnableAllConditions}
        />
      </div>

      {/* Bottom Tabs: 5-Strike Basket Breakdown, Signal & Trade Log, Rule Parameters */}
      <Tabs defaultValue="oi-band" className="space-y-3">
        <TabsList>
          <TabsTrigger value="oi-band">5-Strike Basket ({basketStrikes.length} strikes)</TabsTrigger>
          <TabsTrigger value="timeline">Backtest &amp; Trade Log ({timeline.length})</TabsTrigger>
          <TabsTrigger value="settings">
            <SlidersHorizontal className="mr-1.5 h-3.5 w-3.5" />
            AFL Parameters
          </TabsTrigger>
        </TabsList>

        <TabsContent value="oi-band">
          <Card>
            <CardContent className="p-0 overflow-auto">
              <Table>
                <TableHeader>
                  <TableRow className="text-xs">
                    <TableHead className="text-right">CE 09:15</TableHead>
                    <TableHead className="text-right">CE LTP</TableHead>
                    <TableHead className="text-right">CE%</TableHead>
                    <TableHead className="text-right">CE OI Chg</TableHead>
                    <TableHead className="text-center font-semibold">Strike</TableHead>
                    <TableHead className="text-right">PE 09:15</TableHead>
                    <TableHead className="text-right">PE LTP</TableHead>
                    <TableHead className="text-right">PE%</TableHead>
                    <TableHead className="text-right">PE OI Chg</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {basketSummary.rows.map((r) => (
                    <TableRow
                      key={r.strike}
                      className={cn(
                        "font-num text-xs",
                        r.isCenter && "bg-primary/5 font-semibold",
                        (r.strike === evalCeStrike || r.strike === evalPeStrike) && "ring-1 ring-inset ring-primary/30",
                      )}
                    >
                      <TableCell className="text-right text-muted-foreground">₹{r.ceBasePrice.toFixed(1)}</TableCell>
                      <TableCell className="text-right">₹{r.ceLtp.toFixed(2)}</TableCell>
                      <TableCell className={cn("text-right font-medium", r.cePriceChangePct >= 0 ? "text-bullish" : "text-bearish")}>
                        {r.cePriceChangePct >= 0 ? "+" : ""}
                        {r.cePriceChangePct.toFixed(2)}%
                      </TableCell>
                      <TableCell
                        className={cn(
                          "text-right font-medium",
                          r.ceOiChange > 0 ? "text-bearish" : r.ceOiChange < 0 ? "text-bullish" : "text-muted-foreground",
                        )}
                      >
                        {fmtSignedOi(r.ceOiChange)}
                      </TableCell>
                      <TableCell className="text-center font-bold">
                        <button
                          type="button"
                          onClick={() => setSelectedStrikeOverride(r.strike)}
                          className="rounded px-1.5 py-0.5 hover:bg-muted"
                          title="Inspect both CE & PE on this strike"
                        >
                          {r.strike}
                          {r.isCenter && <span className="ml-1 text-[10px] text-primary">CTR</span>}
                        </button>
                      </TableCell>
                      <TableCell className="text-right text-muted-foreground">₹{r.peBasePrice.toFixed(1)}</TableCell>
                      <TableCell className="text-right">₹{r.peLtp.toFixed(2)}</TableCell>
                      <TableCell className={cn("text-right font-medium", r.pePriceChangePct >= 0 ? "text-bullish" : "text-bearish")}>
                        {r.pePriceChangePct >= 0 ? "+" : ""}
                        {r.pePriceChangePct.toFixed(2)}%
                      </TableCell>
                      <TableCell
                        className={cn(
                          "text-right font-medium",
                          r.peOiChange > 0 ? "text-bullish" : r.peOiChange < 0 ? "text-bearish" : "text-muted-foreground",
                        )}
                      >
                        {fmtSignedOi(r.peOiChange)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow className="font-num text-xs font-semibold">
                    <TableCell className="text-right">₹{basketSummary.ceBasePriceTotal.toFixed(1)}</TableCell>
                    <TableCell className="text-right">₹{basketSummary.ceCurrentPriceTotal.toFixed(1)}</TableCell>
                    <TableCell className="text-right">
                      {basketSummary.cePriceChangePct >= 0 ? "+" : ""}
                      {basketSummary.cePriceChangePct.toFixed(2)}%
                    </TableCell>
                    <TableCell className="text-right">{fmtLakhs(basketSummary.ceOiChange)}</TableCell>
                    <TableCell className="text-center font-sans">5-Strike Total</TableCell>
                    <TableCell className="text-right">₹{basketSummary.peBasePriceTotal.toFixed(1)}</TableCell>
                    <TableCell className="text-right">₹{basketSummary.peCurrentPriceTotal.toFixed(1)}</TableCell>
                    <TableCell className="text-right">
                      {basketSummary.pePriceChangePct >= 0 ? "+" : ""}
                      {basketSummary.pePriceChangePct.toFixed(2)}%
                    </TableCell>
                    <TableCell className="text-right">{fmtLakhs(basketSummary.peOiChange)}</TableCell>
                  </TableRow>
                </TableFooter>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="timeline" className="space-y-3">
          {/* Backtest Summary Stats Strip */}
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-muted-foreground">Backtest Net P&amp;L ({sessionDateIst})</div>
                <div
                  className={cn(
                    "mt-0.5 font-num text-xl font-bold",
                    backtestStats.netPnlPoints > 0
                      ? "text-bullish"
                      : backtestStats.netPnlPoints < 0
                        ? "text-bearish"
                        : "text-foreground",
                  )}
                >
                  {backtestStats.netPnlPoints >= 0 ? "+" : ""}
                  {backtestStats.netPnlPoints.toFixed(2)} pts
                </div>
                <div className="font-num text-[11px] text-muted-foreground">
                  Avg%: {backtestStats.avgPnlPct >= 0 ? "+" : ""}
                  {backtestStats.avgPnlPct.toFixed(2)}% · Max DD: -{backtestStats.maxDrawdownPoints.toFixed(1)} pts
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-muted-foreground">Win Rate &amp; Profit Factor</div>
                <div className="mt-0.5 font-num text-xl font-bold">
                  {backtestStats.winRatePct.toFixed(1)}% ({backtestStats.wins}W / {backtestStats.losses}L)
                </div>
                <div className="font-num text-[11px] text-muted-foreground">
                  PF:{" "}
                  {backtestStats.profitFactor === null
                    ? "—"
                    : backtestStats.profitFactor === Infinity
                      ? "∞"
                      : backtestStats.profitFactor.toFixed(2)}{" "}
                  · Trades: {backtestStats.completedTrades}
                  {backtestStats.openTrades > 0 ? ` (+${backtestStats.openTrades} Open)` : ""}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-muted-foreground">Exit Breakdown</div>
                <div className="mt-0.5 font-num text-xl font-bold">
                  TG {backtestStats.exitCounts.TG} · TSL {backtestStats.exitCounts.TSL}
                </div>
                <div className="font-num text-[11px] text-muted-foreground">
                  SL {backtestStats.exitCounts.SL} · Force {backtestStats.exitCounts.FORCE} · Signals {backtestStats.totalSignals}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-muted-foreground">Best / Worst Trade &amp; Mix</div>
                <div className="mt-0.5 font-num text-xl font-bold">
                  {backtestStats.bestTradePoints !== null
                    ? `${backtestStats.bestTradePoints >= 0 ? "+" : ""}${backtestStats.bestTradePoints.toFixed(1)} / ${backtestStats.worstTradePoints?.toFixed(1) ?? "0"}`
                    : "—"}
                </div>
                <div className="font-num text-[11px] text-muted-foreground">
                  CALL: {backtestStats.callTrades} · PUT: {backtestStats.putTrades}
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardContent className="p-0 overflow-auto">
              {timeline.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 text-center text-sm text-muted-foreground">
                  <Clock className="mb-2 h-6 w-6 opacity-60" aria-hidden="true" />
                  <p className="font-medium text-foreground">No signals triggered up to {currentBarTimeIst ?? "current time"}</p>
                  <p className="mt-1 max-w-md text-xs">
                    Pick a historical session date above, switch to a Replay scenario, or use the{" "}
                    <strong>Play / Time Slider</strong> bar to replay intraday signals bar by bar.
                  </p>
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow className="text-xs">
                      <TableHead>Time (IST)</TableHead>
                      <TableHead>Contract</TableHead>
                      <TableHead>Signal</TableHead>
                      <TableHead className="text-right">Price</TableHead>
                      <TableHead className="text-right">SL / TSL / TG</TableHead>
                      <TableHead className="text-right">Trade P&amp;L</TableHead>
                      <TableHead>Reason</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {timeline.map((ev) => (
                      <TableRow key={ev.id} className="text-xs">
                        <TableCell className="font-num font-medium">{ev.timeIst}</TableCell>
                        <TableCell className="font-medium">
                          NIFTY {ev.strike} {ev.side}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              ev.eventType === "FILL" || ev.action === "FILL"
                                ? "secondary"
                                : ev.eventType === "SIGNAL" || ev.action === "BUY"
                                  ? "bullish"
                                  : "bearish"
                            }
                          >
                            {ev.positionDirection === "SHORT"
                              ? ev.eventType === "SIGNAL"
                                ? `SELL ${ev.side} ← ${ev.triggeredBy === "CE" ? "CALL" : "PUT"}`
                                : ev.eventType === "FILL"
                                  ? `${ev.side} SHORT FILL`
                                  : `${ev.side} EXIT${ev.exitType ? ` (${ev.exitType})` : ""}`
                              : `${ev.side === "CE" ? "CALL" : "PUT"} ${ev.action}${ev.exitType ? ` (${ev.exitType})` : ""}`}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right font-num font-semibold">₹{ev.price.toFixed(2)}</TableCell>
                        <TableCell className="text-right font-num text-muted-foreground">
                          {ev.initialSl !== undefined && ev.target !== undefined
                            ? `₹${ev.initialSl.toFixed(1)} / ₹${(ev.tsl ?? ev.initialSl).toFixed(1)} / ₹${ev.target.toFixed(1)}`
                            : "—"}
                        </TableCell>
                        <TableCell
                          className={cn(
                            "text-right font-num font-semibold",
                            ev.pnlPct == null
                              ? "text-muted-foreground"
                              : ev.pnlPct >= 0
                                ? "text-bullish"
                                : "text-bearish",
                          )}
                        >
                          {ev.pnlPct != null && ev.pnlPoints != null
                            ? `${ev.pnlPoints >= 0 ? "+" : ""}${ev.pnlPoints.toFixed(1)} pts (${ev.pnlPct >= 0 ? "+" : ""}${ev.pnlPct.toFixed(2)}%)`
                            : "—"}
                        </TableCell>
                        <TableCell className="text-muted-foreground">{ev.reason}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="settings" className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-base">
                    Entry Condition Switches ({callEval.totalCount}/11 Active)
                  </CardTitle>
                  <CardDescription>
                    Toggle any of the 11 BUY rules ON or OFF. Disabled rules are bypassed in live checks and the signal log.
                  </CardDescription>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    handleEnableAllConditions();
                    toast.info("Enabled all 11 BUY conditions");
                  }}
                >
                  Enable All 11
                </Button>
              </div>
            </CardHeader>
            <CardContent className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {callEval.buyChecks.map((c) => (
                <div
                  key={c.id}
                  className={cn(
                    "flex items-center justify-between gap-2 rounded-md border px-3 py-2",
                    c.enabled ? "border-border/80" : "border-border/50 bg-muted/30 opacity-65",
                  )}
                >
                  <div className="min-w-0">
                    <Label htmlFor={`cfg-cond-${c.id}`} className="text-xs font-semibold">
                      {c.id}. {c.name}
                    </Label>
                    <p className="truncate text-[11px] text-muted-foreground">{c.requirement}</p>
                  </div>
                  <Switch
                    id={`cfg-cond-${c.id}`}
                    checked={c.enabled}
                    onCheckedChange={(checked) => handleToggleCondition(c.id, checked)}
                  />
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <ShieldCheck className="h-4 w-4 text-primary" />
                    CALL.afl Strategy &amp; Risk Parameters
                  </CardTitle>
                  <CardDescription>All parameters match CALL.afl defaults and save automatically.</CardDescription>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setConfig(DEFAULT_SIGNAL_CONFIG);
                    toast.info("Reset AFL parameters to defaults");
                  }}
                >
                  <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                  Reset Defaults
                </Button>
              </div>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2 md:grid-cols-4">
              <div className="space-y-1">
                <Label htmlFor="cfg-interval">Strike Interval</Label>
                <Input
                  id="cfg-interval"
                  type="number"
                  step={50}
                  min={50}
                  max={500}
                  value={config.strikeInterval}
                  onChange={(e) => setConfig({ ...config, strikeInterval: Math.max(50, Number(e.target.value) || 100) })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cfg-strikes-side">Strikes Above &amp; Below</Label>
                <Input
                  id="cfg-strikes-side"
                  type="number"
                  min={1}
                  max={10}
                  value={config.strikesEachSide}
                  onChange={(e) => setConfig({ ...config, strikesEachSide: Math.max(1, Math.min(10, Number(e.target.value) || 2)) })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cfg-start-time">CALL Start Time (IST)</Label>
                <Input
                  id="cfg-start-time"
                  type="text"
                  value={config.tradeStartTime}
                  onChange={(e) => setConfig({ ...config, tradeStartTime: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cfg-put-start-time">PUT Start Time (IST)</Label>
                <Input
                  id="cfg-put-start-time"
                  type="text"
                  value={config.putTradeStartTime}
                  onChange={(e) => setConfig({ ...config, putTradeStartTime: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cfg-end-time">Trade End Time (IST)</Label>
                <Input
                  id="cfg-end-time"
                  type="text"
                  value={config.tradeEndTime}
                  onChange={(e) => setConfig({ ...config, tradeEndTime: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cfg-force-exit">Force Exit Time (IST)</Label>
                <Input
                  id="cfg-force-exit"
                  type="text"
                  value={config.forceExitTime}
                  onChange={(e) => setConfig({ ...config, forceExitTime: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cfg-atr-period">ATR Period</Label>
                <Input
                  id="cfg-atr-period"
                  type="number"
                  value={config.atrPeriod}
                  onChange={(e) => setConfig({ ...config, atrPeriod: Math.max(2, Number(e.target.value) || 14) })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cfg-atr-mult">Candle Range ATR Mult</Label>
                <Input
                  id="cfg-atr-mult"
                  type="number"
                  step="0.05"
                  value={config.atrRangeMult}
                  onChange={(e) => setConfig({ ...config, atrRangeMult: Number(e.target.value) || 1.5 })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cfg-wick">Max Upper Wick %</Label>
                <Input
                  id="cfg-wick"
                  type="number"
                  value={config.maxUpperWickPct}
                  onChange={(e) => setConfig({ ...config, maxUpperWickPct: Number(e.target.value) || 40 })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cfg-st-period">SuperTrend Period</Label>
                <Input
                  id="cfg-st-period"
                  type="number"
                  value={config.stPeriod}
                  onChange={(e) => setConfig({ ...config, stPeriod: Math.max(2, Number(e.target.value) || 5) })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cfg-st-mult">SuperTrend Multiplier</Label>
                <Input
                  id="cfg-st-mult"
                  type="number"
                  step="0.1"
                  value={config.stMultiplier}
                  onChange={(e) => setConfig({ ...config, stMultiplier: Number(e.target.value) || 1.5 })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cfg-sl-mult">Initial SL ATR Multiplier</Label>
                <Input
                  id="cfg-sl-mult"
                  type="number"
                  step="0.05"
                  value={config.initialSlAtrMult}
                  onChange={(e) => setConfig({ ...config, initialSlAtrMult: Number(e.target.value) || 1.5 })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cfg-tg-pct">Target Multiplier % (VIX)</Label>
                <Input
                  id="cfg-tg-pct"
                  type="number"
                  step="5"
                  value={config.targetPercentage}
                  onChange={(e) => setConfig({ ...config, targetPercentage: Number(e.target.value) || 100 })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cfg-tg-cap">Target Cap Points</Label>
                <Input
                  id="cfg-tg-cap"
                  type="number"
                  value={config.targetCapPoints}
                  onChange={(e) => setConfig({ ...config, targetCapPoints: Math.max(1, Number(e.target.value) || 150) })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cfg-sr-cap">CALL S/R Cap Points</Label>
                <Input
                  id="cfg-sr-cap"
                  type="number"
                  value={config.srFilterCapPoints}
                  onChange={(e) => setConfig({ ...config, srFilterCapPoints: Math.max(1, Number(e.target.value) || 20) })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cfg-put-sr-cap">PUT S/R Cap Points (Fixed)</Label>
                <Input
                  id="cfg-put-sr-cap"
                  type="number"
                  value={config.putSrFilterCapPoints}
                  onChange={(e) => setConfig({ ...config, putSrFilterCapPoints: Math.max(1, Number(e.target.value) || 30) })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cfg-put-tg-mode">PUT Target Mode</Label>
                <Select
                  value={config.putTargetMode}
                  onValueChange={(v) => setConfig({ ...config, putTargetMode: v as PutTargetMode })}
                >
                  <SelectTrigger id="cfg-put-tg-mode">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">AUTO (VIX × ATR, Cap {config.targetCapPoints})</SelectItem>
                    <SelectItem value="manual">MANUAL Price</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {config.putTargetMode === "manual" && (
                <div className="space-y-1">
                  <Label htmlFor="cfg-put-manual-tg">PUT Manual Target Price</Label>
                  <Input
                    id="cfg-put-manual-tg"
                    type="number"
                    step="0.5"
                    value={config.putManualTargetPrice}
                    onChange={(e) => setConfig({ ...config, putManualTargetPrice: Number(e.target.value) || 100 })}
                  />
                </div>
              )}
              <div className="space-y-1">
                <Label htmlFor="cfg-tsl-mode">TSL Exit Mode</Label>
                <Select value={config.tslExitMode} onValueChange={(v) => setConfig({ ...config, tslExitMode: v as TslExitMode })}>
                  <SelectTrigger id="cfg-tsl-mode">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="candle-close">Candle Close</SelectItem>
                    <SelectItem value="touch">Touch Exit</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="cfg-own-pct">Own Basket Min %</Label>
                <Input
                  id="cfg-own-pct"
                  type="number"
                  step="0.5"
                  value={config.minPremiumChangePct}
                  onChange={(e) => setConfig({ ...config, minPremiumChangePct: Number(e.target.value) })}
                />
              </div>

              <div className="flex items-center justify-between rounded-md border border-border/70 px-3 py-2 sm:col-span-2">
                <div>
                  <Label htmlFor="cfg-tsl-enable" className="text-sm font-medium">
                    Equal-Move Trailing SL
                  </Label>
                  <p className="text-xs text-muted-foreground">Trail Initial SL 1:1 with highest high move.</p>
                </div>
                <Switch
                  id="cfg-tsl-enable"
                  checked={config.tslEnable}
                  onCheckedChange={(checked) => setConfig({ ...config, tslEnable: checked })}
                />
              </div>

              <div className="flex items-center justify-between rounded-md border border-border/70 px-3 py-2 sm:col-span-2">
                <div>
                  <Label htmlFor="cfg-near-tg" className="text-sm font-medium">
                    Near-Target Protection ({config.nearTargetActivationPct}% → Lock {config.nearTargetLockPct}%)
                  </Label>
                  <p className="text-xs text-muted-foreground">Lock profit when price hits 95% of Target distance.</p>
                </div>
                <Switch
                  id="cfg-near-tg"
                  checked={config.nearTargetEnable}
                  onCheckedChange={(checked) => setConfig({ ...config, nearTargetEnable: checked })}
                />
              </div>

              <div className="flex items-center justify-between rounded-md border border-border/70 px-3 py-2 sm:col-span-2">
                <div>
                  <Label htmlFor="cfg-extend-tg" className="text-sm font-medium">
                    Extend Target (5-Strike OI &lt; OI[-2])
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Skip fixed Target exit and hold/trail via TSL while 5-strike PE OI &lt; PE OI[-2] and CE OI &lt; CE OI[-2].
                  </p>
                </div>
                <Switch
                  id="cfg-extend-tg"
                  checked={config.extendTargetEnable}
                  onCheckedChange={(checked) => setConfig({ ...config, extendTargetEnable: checked })}
                />
              </div>

              <div className="flex items-center justify-between rounded-md border border-border/70 px-3 py-2 sm:col-span-2">
                <div>
                  <Label htmlFor="cfg-sr1" className="text-sm font-medium">
                    CALL S/R Block Filter (SR1)
                  </Label>
                  <p className="text-xs text-muted-foreground">Block entry if CE/PE PDH/PDL/PDC or PE Open lies ahead.</p>
                </div>
                <Switch
                  id="cfg-sr1"
                  checked={config.callSrFilter}
                  onCheckedChange={(checked) => setConfig({ ...config, callSrFilter: checked })}
                />
              </div>

              <div className="flex items-center justify-between rounded-md border border-border/70 px-3 py-2 sm:col-span-2">
                <div>
                  <Label htmlFor="cfg-sr2" className="text-sm font-medium">
                    PUT S/R Filter (SR2)
                  </Label>
                  <p className="text-xs text-muted-foreground">Block if opposite leg sits just above S/R support.</p>
                </div>
                <Switch
                  id="cfg-sr2"
                  checked={config.putSrFilter}
                  onCheckedChange={(checked) => setConfig({ ...config, putSrFilter: checked })}
                />
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
