import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type {
  IntradayTradeEvent,
  SignalConfig,
  SignalTimeframe,
  SignalTradeMode,
} from "@/lib/signals/niftySignalEngine";
import {
  buildAlgoOrderPayload,
  clearServerRunnerLogs,
  dispatchAlgoOrder,
  fetchServerRunnerStatus,
  isLiveBrokerChannel,
  LIVE_BROKER_CHANNEL_META,
  loadAlgoOrderConfig,
  saveAlgoOrderConfig,
  sendServerRunnerTest,
  shouldDispatchSignalEvent,
  startServerRunner,
  stopServerRunner,
  updateServerRunnerConfig,
  type AlgoOrderConfig,
  type AlgoOrderLogEntry,
  type ServerSignalRunnerStatus,
} from "@/lib/signals/signalAlgoOrder";

const MAX_LOG_ENTRIES = 30;

export interface UseSignalAlgoOrderParams {
  mode: string;
  sessionDateIst: string;
  timeframe: SignalTimeframe;
  tradeMode: SignalTradeMode;
  signalConfig?: SignalConfig;
  manualCenter?: number | null;
  selectedStrikeOverride?: number | null;
  expiry: string;
  evalCeStrike: number;
  ceLtp: number;
  isReplaying: boolean;
  isHistoricalDate: boolean;
  timeline: IntradayTradeEvent[];
  resolveSecurityId: (strike: number, side: "CE" | "PE") => string | undefined;
  resolveQuoteLtp: (strike: number, side: "CE" | "PE") => number | null;
}

export function useSignalAlgoOrder(params: UseSignalAlgoOrderParams) {
  const {
    mode,
    sessionDateIst,
    timeframe,
    tradeMode,
    signalConfig,
    manualCenter,
    selectedStrikeOverride,
    expiry,
    evalCeStrike,
    ceLtp,
    isReplaying,
    isHistoricalDate,
    timeline,
    resolveSecurityId,
    resolveQuoteLtp,
  } = params;

  const [algoConfig, setAlgoConfigState] = useState<AlgoOrderConfig>(loadAlgoOrderConfig);
  const [bearerToken, setBearerToken] = useState("");
  const [logs, setLogs] = useState<AlgoOrderLogEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [serverStatus, setServerStatus] = useState<ServerSignalRunnerStatus | null>(null);
  const [serverBusy, setServerBusy] = useState(false);

  const seenIdsRef = useRef<Set<string>>(new Set());
  const armedSessionKeyRef = useRef<string>("");

  const setAlgoConfig = useCallback((next: AlgoOrderConfig) => {
    setAlgoConfigState(next);
    saveAlgoOrderConfig(next);
  }, []);

  const setAlgoEnabled = useCallback((enabled: boolean) => {
    setAlgoConfigState((prev) => {
      const next = { ...prev, enabled };
      saveAlgoOrderConfig(next);
      return next;
    });
  }, []);

  const appendLog = useCallback((entry: AlgoOrderLogEntry) => {
    setLogs((prev) => [entry, ...prev].slice(0, MAX_LOG_ENTRIES));
  }, []);

  const clearLogs = useCallback(() => setLogs([]), []);

  const refreshServerStatus = useCallback(async () => {
    const next = await fetchServerRunnerStatus();
    if (next) setServerStatus(next);
    return next;
  }, []);

  // Poll headless Node.js runner status (once on mount, then every 5s while running)
  useEffect(() => {
    let active = true;
    void fetchServerRunnerStatus().then((s) => {
      if (active && s) setServerStatus(s);
    });
    if (!serverStatus?.running) {
      return () => {
        active = false;
      };
    }
    const id = setInterval(() => {
      void fetchServerRunnerStatus().then((s) => {
        if (active && s) setServerStatus(s);
      });
    }, 5_000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [serverStatus?.running]);

  // Keep headless server config synced if user changes rules (e.g. Extend Target / TSL / Lots) while running
  useEffect(() => {
    if (!serverStatus?.running) return;
    const t = setTimeout(() => {
      void updateServerRunnerConfig({
        ...(signalConfig ? { signalConfig } : {}),
        algoConfig,
        manualCenter,
        selectedStrikeOverride,
        selectedExpiry: expiry,
        ...(bearerToken.trim() ? { bearerToken: bearerToken.trim() } : {}),
      })
        .then((s) => setServerStatus(s))
        .catch(() => undefined);
    }, 250);
    return () => clearTimeout(t);
  }, [
    serverStatus?.running,
    signalConfig,
    algoConfig,
    manualCenter,
    selectedStrikeOverride,
    expiry,
    bearerToken,
  ]);

  // Auto-dispatch strictly on NEW live events in browser ONLY when Headless Server Runner is NOT active
  useEffect(() => {
    const canAutoRun =
      algoConfig.enabled && !serverStatus?.running && mode === "live" && !isReplaying && !isHistoricalDate;
    const sessionKey = `${mode}:${sessionDateIst}:${timeframe}`;

    if (!canAutoRun) {
      seenIdsRef.current = new Set(timeline.map((e) => e.id));
      armedSessionKeyRef.current = "";
      return;
    }

    // Snapshot existing events on the tick we arm so prior morning signals never re-fire
    if (armedSessionKeyRef.current !== sessionKey) {
      seenIdsRef.current = new Set(timeline.map((e) => e.id));
      armedSessionKeyRef.current = sessionKey;
      return;
    }

    const chronological = [...timeline].reverse();
    const fresh = chronological.filter((ev) => !seenIdsRef.current.has(ev.id));
    if (fresh.length === 0) return;

    for (const ev of fresh) {
      seenIdsRef.current.add(ev.id);
    }

    const toSend = fresh.filter((ev) => shouldDispatchSignalEvent(ev, algoConfig));
    if (toSend.length === 0) return;

    let cancelled = false;
    void (async () => {
      setBusy(true);
      try {
        for (const ev of toSend) {
          if (cancelled) break;
          const payload = buildAlgoOrderPayload({
            event: ev,
            expiry,
            tradeMode,
            algoConfig,
            securityId: resolveSecurityId(ev.strike, ev.side),
            quoteLtp: resolveQuoteLtp(ev.strike, ev.side),
          });
          const entry = await dispatchAlgoOrder({
            payload,
            algoConfig,
            bearerToken,
            isLiveMode: mode === "live",
            isReplaying,
            isHistoricalDate,
          });
          appendLog(entry);
          if (entry.status === "SENT") toast.success(entry.message);
          else if (entry.status === "PAPER") toast.info(entry.message);
          else toast.error(entry.message);
        }
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    algoConfig,
    bearerToken,
    mode,
    sessionDateIst,
    timeframe,
    tradeMode,
    expiry,
    isReplaying,
    isHistoricalDate,
    serverStatus?.running,
    timeline,
    resolveSecurityId,
    resolveQuoteLtp,
    appendLog,
  ]);

  const sendTestOrder = useCallback(async (): Promise<AlgoOrderLogEntry | null> => {
    if (isLiveBrokerChannel(algoConfig.channel)) {
      toast.warning(
        `Test click is disabled for ${LIVE_BROKER_CHANNEL_META[algoConfig.channel].label} to prevent accidental real-money orders.`,
      );
      return null;
    }
    const testEvent: IntradayTradeEvent = {
      id: `TEST-${Date.now()}`,
      time: Math.floor(Date.now() / 1000),
      timeIst: "TEST",
      side: "CE",
      action: tradeMode === "sell" ? "SELL" : "BUY",
      eventType: "FILL",
      positionDirection: tradeMode === "sell" ? "SHORT" : "LONG",
      triggeredBy: "CE",
      strike: evalCeStrike || 24800,
      price: ceLtp > 0 ? ceLtp : 100,
      reason: "Manual Algo Order API test call",
    };
    const payload = buildAlgoOrderPayload({
      event: testEvent,
      expiry,
      tradeMode,
      algoConfig,
      securityId: resolveSecurityId(testEvent.strike, "CE"),
      quoteLtp: ceLtp > 0 ? ceLtp : 100,
    });
    setBusy(true);
    try {
      const entry = await dispatchAlgoOrder({
        payload,
        algoConfig,
        bearerToken,
        isLiveMode: mode === "live",
        isReplaying,
        isHistoricalDate,
        isManualTest: true,
      });
      appendLog(entry);
      if (entry.status === "SENT" || entry.status === "PAPER") toast.success(entry.message);
      else toast.error(entry.message);
      return entry;
    } finally {
      setBusy(false);
    }
  }, [
    algoConfig,
    bearerToken,
    ceLtp,
    evalCeStrike,
    expiry,
    isHistoricalDate,
    isReplaying,
    mode,
    resolveSecurityId,
    tradeMode,
    appendLog,
  ]);

  const startOnServer = useCallback(async (overrideChannel?: AlgoOrderConfig["channel"]): Promise<ServerSignalRunnerStatus | null> => {
    const targetConfig: AlgoOrderConfig = overrideChannel ? { ...algoConfig, channel: overrideChannel } : algoConfig;
    if (targetConfig.channel === "zerodha-live") {
      toast.error(
        `${LIVE_BROKER_CHANNEL_META[targetConfig.channel].label} browser/direct order execution is blocked (ORDER_PATH_BLOCKED). Use Upstox Connection, Dhan Connection, Custom Webhook API, or Paper Dry-Run.`,
      );
      return null;
    }
    setServerBusy(true);
    try {
      const next = await startServerRunner({
        ...(signalConfig ? { signalConfig } : {}),
        algoConfig: targetConfig,
        manualCenter,
        selectedStrikeOverride,
        selectedExpiry: expiry,
        bearerToken: bearerToken.trim(),
      });
      setServerStatus(next);
      toast.success("Headless server runner started — signals & orders stay active even if you close this browser.");
      return next;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to start server runner");
      return null;
    } finally {
      setServerBusy(false);
    }
  }, [algoConfig, bearerToken, expiry, manualCenter, selectedStrikeOverride, signalConfig]);

  const stopOnServer = useCallback(async (): Promise<ServerSignalRunnerStatus | null> => {
    setServerBusy(true);
    try {
      const next = await stopServerRunner();
      setServerStatus(next);
      toast.info("Headless server runner stopped.");
      return next;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to stop server runner");
      return null;
    } finally {
      setServerBusy(false);
    }
  }, []);

  const testOnServer = useCallback(async (): Promise<AlgoOrderLogEntry | null> => {
    setServerBusy(true);
    try {
      const out = await sendServerRunnerTest({ algoConfig, bearerToken: bearerToken.trim() });
      await refreshServerStatus();
      if (out.entry?.status === "SENT" || out.entry?.status === "PAPER") toast.success(out.entry.message);
      else toast.error(out.error || out.entry?.message || "Server test failed");
      return out.entry;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Server test failed");
      return null;
    } finally {
      setServerBusy(false);
    }
  }, [algoConfig, bearerToken, refreshServerStatus]);

  const clearServerLogs = useCallback(async () => {
    try {
      const next = await clearServerRunnerLogs();
      setServerStatus(next);
    } catch {
      /* ignore */
    }
  }, []);

  return {
    algoConfig,
    setAlgoConfig,
    setAlgoEnabled,
    bearerToken,
    setBearerToken,
    logs,
    clearLogs,
    busy,
    sendTestOrder,
    serverStatus,
    serverBusy,
    startOnServer,
    stopOnServer,
    testOnServer,
    clearServerLogs,
    refreshServerStatus,
  };
}
