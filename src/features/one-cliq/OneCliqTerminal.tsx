import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { Zap } from "lucide-react";
import { Link } from "react-router-dom";
import { PageHeader } from "@/components/PageHeader";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useLiveOptionChain, useExpiryList } from "@/hooks/useMarketData";
import { useWebSocketStatus } from "@/hooks/useWebSocket";
import { PAPER_KEY, contractKey, type ExitPatch, type PaperPosition, type Quote } from "@/lib/paperTrading";
import { PreviewLine } from "@/components/order-ticket/PreviewLine";
import { formatNumberIN, formatINR } from "@/lib/options/format";
import type { Position } from "@/lib/mockData";
import { SYMBOL_TO_SECURITY_ID, type InstrumentRef } from "@/lib/instrumentKeys";

import { useTerminalConfig } from "./hooks/useTerminalConfig";
import { useArming } from "./hooks/useArming";
import { useLegQuote } from "./hooks/useLegQuote";
import { useQuickOrder } from "./hooks/useQuickOrder";
import { useOneCliqMigration } from "./hooks/useOneCliqMigration";
import { loadOneCliqPaperBook, loadOneCliqPaperPositions, moveOneCliqStopToCost, runOneCliqPaperExits, setOneCliqPaperExits } from "./lib/paperLedger";
import { PaperProtect } from "./components/PaperProtect";
import { useTerminalActions } from "./hooks/useTerminalActions";
import { useTerminalHotkeys } from "./hooks/useTerminalHotkeys";
import { useRiskStatus } from "./hooks/useRiskStatus";
import { useTradingLock } from "./hooks/useTradingLock";
import { usePanicActions } from "./hooks/usePanicActions";
import { useLegRiskArm } from "./hooks/useLegRiskArm";
import { TerminalHeaderBar } from "./components/TerminalHeaderBar";
import { InstrumentBar } from "./components/InstrumentBar";
import { ExecutionParamsBar } from "./components/ExecutionParamsBar";
import { LegQuoteCard } from "./components/LegQuoteCard";
import { ActionBar } from "./components/ActionBar";
import { MessageLine } from "./components/MessageLine";
import { PositionsGrid } from "./components/PositionsGrid";
import { OneCliqPositionsArea } from "./components/BrokerTabs";
import { ArmBanner } from "./components/ArmBanner";
import { RiskEngineStatusBadge } from "./components/RiskEngineStatusBadge";
import { TradingLockBanner } from "./components/TradingLockBanner";
import { KeymapCheatSheet } from "./components/KeymapCheatSheet";
import type { OptionType } from "./types";

const SYMBOLS = ["BANKNIFTY", "NIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX"];

const INDEX_DISPLAY: Record<string, string> = {
  NIFTY: "NIFTY 50",
  BANKNIFTY: "NIFTY BANK",
  FINNIFTY: "NIFTY FIN SERVICE",
  MIDCPNIFTY: "NIFTY MIDCAP 50",
  SENSEX: "SENSEX",
};

/**
 * 1Cliq — the one-click execution terminal.
 *
 * Phase 1: PAPER execution only. The keyboard layer, arming model, rate limiter
 * and fill model are the real ones — the live adapter is the only piece not
 * wired, so everything a trader learns here transfers exactly.
 *
 * Layout mirrors the reference terminal top to bottom: header, instrument row,
 * execution params, CE/spot/PE strip, action bar, message line, positions grid.
 */
export default function OneCliqTerminal() {
  useDocumentTitle("1Cliq");
  const { config, update, stepStrike, stepLots, setLotPreset, seedStrikes, setSymbol, lotSize } = useTerminalConfig();
  const { armState, mode, liveEnabled, remainingMs, arm, disarm, keepAlive, focusHandlers } = useArming();
  const [helpOpen, setHelpOpen] = useState(false);
  // Paper positions come from the Paper Trading account, the one paper ledger shared with
  // Paper Trading and Positions → Paper. Move rows an older build left in Positions first.
  useOneCliqMigration();
  const [positions, setPositions] = useState<Position[]>(() => loadOneCliqPaperPositions());
  const [paperBook, setPaperBook] = useState<Record<string, PaperPosition>>(() => loadOneCliqPaperBook());

  const feedConnected = useWebSocketStatus();
  const { data: expiryData } = useExpiryList(config.symbol);
  const { data: chainData } = useLiveOptionChain(config.symbol, config.expiry || undefined);

  // useExpiryList resolves to { expiries, isLive }; older cached shapes were a
  // bare array, so accept both rather than crashing on a stale query cache.
  const expiries = useMemo(
    () => (Array.isArray(expiryData) ? expiryData : expiryData?.expiries ?? []),
    [expiryData],
  );

  // Default to the nearest expiry once the list arrives.
  useEffect(() => {
    if (!config.expiry && expiries.length > 0) update("expiry", expiries[0].value);
  }, [expiries, config.expiry, update]);

  // Seed both strikes to ATM the first time we learn the spot.
  useEffect(() => {
    if (chainData?.spotPrice) seedStrikes(chainData.spotPrice);
  }, [chainData?.spotPrice, seedStrikes]);

  /** Chain row for a leg, which is where securityId comes from. */
  const legRow = useCallback((optionType: OptionType) => {
    const strike = optionType === "CE" ? config.callStrike : config.putStrike;
    const row = chainData?.chain?.find((r) => r.strikePrice === strike);
    return optionType === "CE" ? row?.ce : row?.pe;
  }, [chainData, config.callStrike, config.putStrike]);

  const securityIdFor = useCallback(
    (optionType: OptionType) => legRow(optionType)?.securityId,
    [legRow],
  );

  /** Live tick subscription per leg — null until the chain resolves an id. */
  const refFor = useCallback((optionType: OptionType): InstrumentRef | null => {
    const securityId = securityIdFor(optionType);
    return securityId ? { exchangeSegment: "NSE_FNO", securityId } : null;
  }, [securityIdFor]);

  const ceRef = useMemo(() => refFor("CE"), [refFor]);
  const peRef = useMemo(() => refFor("PE"), [refFor]);
  const spotRef = useMemo<InstrumentRef | null>(() => {
    const id = SYMBOL_TO_SECURITY_ID[config.symbol];
    return id ? { exchangeSegment: "IDX_I", securityId: id } : null;
  }, [config.symbol]);

  const ceTick = useLegQuote(ceRef);
  const peTick = useLegQuote(peRef);
  const spotTick = useLegQuote(spotRef);

  /**
   * Prefer the streamed tick; fall back to the polled chain so the terminal is
   * usable before the first tick arrives (and after hours). Bid/ask only ever
   * come from the chain — the feed's depth block is not decoded yet.
   */
  const quoteFor = useCallback((optionType: OptionType) => {
    const tick = optionType === "CE" ? ceTick : peTick;
    const row = legRow(optionType);
    return {
      ...tick,
      ltp: tick.ltp ?? (row?.ltp || null),
      bid: row?.bidPrice ?? null,
      ask: row?.askPrice ?? null,
    };
  }, [ceTick, peTick, legRow]);

  const spotQuote = useMemo(() => ({
    ...spotTick,
    ltp: spotTick.ltp ?? (chainData?.spotPrice || null),
  }), [spotTick, chainData?.spotPrice]);

  const refreshPositions = useCallback(() => {
    setPositions(loadOneCliqPaperPositions());
    setPaperBook(loadOneCliqPaperBook());
  }, []);

  // Another tab (Paper Trading marking, exiting or settling) saved the account: re-read it.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === PAPER_KEY || e.key === null) refreshPositions();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [refreshPositions]);

  const { execute, latestMessage, busy, pushMessage, clearMessages } = useQuickOrder({
    config, mode, securityIdFor, quoteFor, spot: spotQuote.ltp, onKeepAlive: keepAlive,
  });
  useEffect(() => {
    pushRef.current = pushMessage;
  }, [pushMessage]);

  const onPaperExits = useCallback((id: string, patch: ExitPatch) => {
    const res = setOneCliqPaperExits(id.replace(/^paper:/, ""), patch);
    refreshPositions();
    pushMessage(res.ok ? "success" : "error", res.ok ? "PAPER exits updated." : `Exits not saved: ${res.reason}`);
  }, [refreshPositions, pushMessage]);
  const onMoveToCost = useCallback((id: string) => {
    const res = moveOneCliqStopToCost(id.replace(/^paper:/, ""));
    refreshPositions();
    pushMessage(res.ok ? "success" : "warning", res.ok ? `PAPER stop moved to cost (${res.stop.toFixed(2)}).` : res.reason);
  }, [refreshPositions, pushMessage]);

  const fire = useCallback(async (optionType: OptionType, side: "BUY" | "SELL") => {
    const fill = await execute(optionType, side);
    if (fill && fill.status !== "REJECTED") refreshPositions();
  }, [execute, refreshPositions]);

  // ── Paper exits (stop, target, trailing, move to cost, time) on the quotes this terminal sees ──
  // The same paper engine as Paper Trading, run on this chain and the streamed leg ticks. Paper only:
  // nothing here can reach a broker, and the account is saved only when an exit or a stop moved.
  const paperQuotesRef = useRef<Record<string, Quote>>({});
  useEffect(() => {
    const out: Record<string, Quote> = {};
    const src = chainData?.source === "sample" ? "sample" : chainData?.isLive ? (chainData?.source ?? "chain") : "cache";
    for (const r of chainData?.chain ?? []) {
      for (const t of ["CE", "PE"] as const) {
        const leg = t === "CE" ? r.ce : r.pe;
        const ltp = (t === "CE" ? config.callStrike : config.putStrike) === r.strikePrice ? (t === "CE" ? ceTick.ltp : peTick.ltp) ?? leg.ltp : leg.ltp;
        if (!(ltp > 0 || (leg.bidPrice > 0 && leg.askPrice > 0))) continue;
        out[contractKey({ symbol: config.symbol, expiry: config.expiry, strike: r.strikePrice, type: t })] = { bid: leg.bidPrice || 0, ask: leg.askPrice || 0, ltp: ltp || 0, source: src };
      }
    }
    paperQuotesRef.current = out;
  }, [chainData, config.symbol, config.expiry, config.callStrike, config.putStrike, ceTick.ltp, peTick.ltp]);
  const pushRef = useRef<(tone: "info" | "success" | "warning" | "error", text: string) => void>(() => {});
  useEffect(() => {
    const id = window.setInterval(() => {
      const res = runOneCliqPaperExits(paperQuotesRef.current, new Date(), spotQuote.ltp ? { [config.symbol]: spotQuote.ltp } : {});
      if (!res.changed) return;
      refreshPositions();
      for (const e of res.events) pushRef.current(e.kind === "target" || e.kind === "limit-filled" ? "success" : "warning", `PAPER ${e.message}`);
    }, 1000);
    return () => window.clearInterval(id);
  }, [refreshPositions, config.symbol, spotQuote.ltp]);

  // Server-confirmed status only (1CLIQ-TRADE-SPEC.md §4) — never optimistic.
  const riskStatus = useRiskStatus();
  const tradingLock = useTradingLock();
  const { closeAllLive, cancelAllLive, panicBusy } = usePanicActions({ pushMessage });
  const riskArm = useLegRiskArm();

  const { onAction, exitPercent, closeAll, cancelAll } = useTerminalActions({
    config, expiries, armState, mode, fire, stepStrike, stepLots, setLotPreset, update,
    refreshPositions, pushMessage, arm, disarm, showHelp: () => setHelpOpen(true),
    liveCloseAll: closeAllLive, liveCancelAll: cancelAllLive,
  });

  const { awaitingConfirm } = useTerminalHotkeys(armState, {
    onAction,
    onBlockedWhileSafe: (b) => pushMessage("warning", `"${b.label}" needs one-click armed — press O.`),
    onAwaitingConfirm: (b) => toast.warning(`Press ${b.key} again within 2s to confirm: ${b.label}`),
  });

  const ceStrike = config.callStrike || "—";
  const peStrike = config.putStrike || "—";
  const noSecurityIds = !securityIdFor("CE") && !securityIdFor("PE") && !!chainData;

  return (
    <div className="mx-auto w-full max-w-[1400px] space-y-3" {...focusHandlers}>
      <PageHeader
        variant="compact"
        icon={Zap}
        eyebrow="Trade"
        title="1Cliq"
        description="One-click scalping terminal. Paper fills are simulated at bid/ask with slippage; live mode needs Live Trading on in Broker settings plus one-click arming."
        source={<Badge variant="outline">{mode === "LIVE" ? "LIVE" : "PAPER"}</Badge>}
      />

      <div className="flex items-center gap-2 flex-wrap">
        <div className="flex-1 min-w-[280px]">
          <ArmBanner
            armState={armState} mode={mode} liveEnabled={liveEnabled}
            remainingMs={remainingMs} onArm={arm} onDisarm={disarm}
          />
        </div>
        <RiskEngineStatusBadge status={riskStatus} />
      </div>

      <TradingLockBanner
        lock={tradingLock.lock}
        isLossTriggered={tradingLock.isLossTriggered}
        busy={tradingLock.busy}
        unlockError={tradingLock.unlockError}
        onUnlockDirect={tradingLock.unlockDirect}
        onRequestUnlock={tradingLock.requestUnlock}
      />

      <Card className={armState === "HOT" ? "ring-2 ring-bearish/60" : undefined}>
        <CardContent className="space-y-3 p-3 sm:p-4">
          <TerminalHeaderBar feedConnected={feedConnected} onShowHelp={() => setHelpOpen(true)} />

          <div className="grid grid-cols-2 items-end gap-x-3 gap-y-4 pt-1 lg:grid-cols-[1fr_minmax(260px,auto)_1fr] lg:gap-6 [&>*:nth-child(2)]:max-lg:order-first [&>*:nth-child(2)]:max-lg:col-span-2">
            <LegQuoteCard
              title={`${config.symbol} ${ceStrike} CE`}
              quote={quoteFor("CE")}
              onStep={(d) => stepStrike("CE", d)}
              align="left"
            />
            <LegQuoteCard
              title={INDEX_DISPLAY[config.symbol] || config.symbol}
              quote={spotQuote}
              align="center"
              emphasis
            />
            <LegQuoteCard
              title={`${config.symbol} ${peStrike} PE`}
              quote={quoteFor("PE")}
              onStep={(d) => stepStrike("PE", d)}
              align="right"
            />
          </div>

          <PreviewLine
            label="Each click"
            items={[
              { label: "Each click", value: lotSize ? `${config.lots} lot${config.lots === 1 ? "" : "s"} · ${formatNumberIN(config.lots * lotSize)} qty` : `${config.lots} lots` },
              { label: "CE premium", value: lotSize && (quoteFor("CE").ltp ?? 0) > 0 ? formatINR((quoteFor("CE").ltp ?? 0) * config.lots * lotSize, { decimals: 0 }) : "—", title: "At the last price; paper fills add slippage" },
              { label: "PE premium", value: lotSize && (quoteFor("PE").ltp ?? 0) > 0 ? formatINR((quoteFor("PE").ltp ?? 0) * config.lots * lotSize, { decimals: 0 }) : "—", title: "At the last price; paper fills add slippage" },
            ]}
          />

          <ActionBar
            armState={armState}
            busy={busy}
            panicBusy={panicBusy}
            awaitingCloseAllConfirm={awaitingConfirm === "CLOSE_ALL"}
            onBuyCall={() => fire("CE", "BUY")}
            onSellCall={() => fire("CE", "SELL")}
            onBuyPut={() => fire("PE", "BUY")}
            onSellPut={() => fire("PE", "SELL")}
            onCloseAll={closeAll}
            onCancelAll={cancelAll}
            onRefresh={() => {
              refreshPositions();
              pushMessage("success", "Positions refreshed.");
            }}
          />

          <MessageLine message={latestMessage} onClear={clearMessages} />

          <div className="space-y-3 border-t pt-3">
          <InstrumentBar
            config={config} symbols={SYMBOLS} expiries={expiries} lotSize={lotSize}
            onSymbol={setSymbol} onUpdate={update} onStepLots={stepLots}
          />

          <ExecutionParamsBar config={config} spot={spotQuote.ltp} onUpdate={update} />

          <PaperProtect config={config} mode={mode} lotSize={lotSize} onUpdate={update} />

          {noSecurityIds && (
            <p className="text-[13px] leading-[18px] text-warning">
              This chain has no broker security IDs (NSE fallback data), so live orders would be impossible.
              Paper fills still work from the polled price.
            </p>
          )}
          </div>
        </CardContent>
      </Card>

      {/* Read-only Dhan tabs (Live positions, Funds) join the paper grid when credentials exist. */}
      <OneCliqPositionsArea>
        <Card>
          <CardContent className="p-0">
            <div className="flex items-center gap-3 px-3 py-2 border-b border-border text-body-sm">
              <span className="font-medium">Positions</span>
              <Badge variant="outline" className="h-5 text-[10px]">PAPER</Badge>
              <Link to="/paper-trading" className="text-micro text-primary-ink underline-offset-4 hover:underline">
                Paper account
              </Link>
              <span className="flex-1" />
              <span className="text-muted-foreground">
                MTM:{" "}
                <span className={`font-mono tabular-nums ${positions.reduce((s, p) => s + p.pnl, 0) >= 0 ? "text-bullish" : "text-bearish"}`}>
                  {positions.reduce((s, p) => s + p.pnl, 0).toLocaleString("en-IN")}
                </span>
              </span>
            </div>
            <div className="overflow-auto">
              <PositionsGrid
                positions={positions}
                onExitPercent={exitPercent}
                riskArm={riskArm}
                activeSymbol={config.symbol}
                activeSpot={spotQuote.ltp}
                paperBook={mode === "PAPER" ? paperBook : undefined}
                onPaperExits={mode === "PAPER" ? onPaperExits : undefined}
                onMoveToCost={mode === "PAPER" ? onMoveToCost : undefined}
              />
            </div>
          </CardContent>
        </Card>
      </OneCliqPositionsArea>

      <KeymapCheatSheet open={helpOpen} onOpenChange={setHelpOpen} />
    </div>
  );
}
