import { useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Radio,
  Send,
  Server,
  Settings2,
  Trash2,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { validateWebhookUrl } from "@/lib/alerts";
import { getActiveBroker, isLiveTradingEnabled } from "@/lib/brokerConfig";
import {
  getBrokerConnectionStatus,
  isLiveBrokerChannel,
  LIVE_BROKER_CHANNEL_META,
  type AlgoExitOrderMode,
  type AlgoOrderChannel,
  type AlgoOrderConfig,
  type AlgoOrderLogEntry,
  type AlgoOrderTrigger,
  type AlgoOrderType,
  type AlgoProductType,
  type LiveBrokerChannel,
  type ServerSignalRunnerStatus,
} from "@/lib/signals/signalAlgoOrder";
import { formatTimeIST } from "@/lib/options";
import { cn } from "@/lib/utils";

export interface AlgoOrderPanelProps {
  algoConfig: AlgoOrderConfig;
  setAlgoConfig: (next: AlgoOrderConfig) => void;
  setAlgoEnabled: (enabled: boolean) => void;
  bearerToken: string;
  setBearerToken: (token: string) => void;
  logs: AlgoOrderLogEntry[];
  clearLogs: () => void;
  busy: boolean;
  onSendTestOrder: () => Promise<AlgoOrderLogEntry | null>;
  isLiveMode: boolean;
  isReplaying: boolean;
  isHistoricalDate: boolean;
  serverStatus?: ServerSignalRunnerStatus | null;
  serverBusy?: boolean;
  onStartServer?: (overrideChannel?: AlgoOrderChannel) => Promise<ServerSignalRunnerStatus | null>;
  onStopServer?: () => Promise<ServerSignalRunnerStatus | null>;
  onTestServer?: () => Promise<AlgoOrderLogEntry | null>;
  onClearServerLogs?: () => Promise<void>;
}

export function AlgoOrderPanel({
  algoConfig,
  setAlgoConfig,
  setAlgoEnabled,
  bearerToken,
  setBearerToken,
  logs,
  clearLogs,
  busy,
  onSendTestOrder,
  isLiveMode,
  isReplaying,
  isHistoricalDate,
  serverStatus = null,
  serverBusy = false,
  onStartServer,
  onStopServer,
  onTestServer,
  onClearServerLogs,
}: AlgoOrderPanelProps) {
  const [expanded, setExpanded] = useState(false);
  const [confirmLiveOpen, setConfirmLiveOpen] = useState(false);
  const [pendingLiveChannel, setPendingLiveChannel] = useState<LiveBrokerChannel | null>(null);
  const [pendingChannelSwitch, setPendingChannelSwitch] = useState(false);
  const [pendingServerStart, setPendingServerStart] = useState(false);
  const [ackChecked, setAckChecked] = useState(false);

  const serverRunning = Boolean(serverStatus?.running);
  const serverLogs = serverStatus?.logs ?? [];
  const displayedLogs =
    serverLogs.length > 0
      ? [...serverLogs, ...logs].sort((a, b) => b.timestampMs - a.timestampMs)
      : logs;

  const activeBroker = getActiveBroker();
  const dhanConn = getBrokerConnectionStatus("dhan");
  const upstoxConn = getBrokerConnectionStatus("upstox");
  const zerodhaConn = getBrokerConnectionStatus("zerodha");
  const selectedLiveChannel = isLiveBrokerChannel(algoConfig.channel) ? algoConfig.channel : null;
  const selectedLiveMeta = selectedLiveChannel ? LIVE_BROKER_CHANNEL_META[selectedLiveChannel] : null;
  const selectedConn =
    selectedLiveChannel === "dhan-live"
      ? dhanConn
      : selectedLiveChannel === "upstox-live"
        ? upstoxConn
        : selectedLiveChannel === "zerodha-live"
          ? zerodhaConn
          : null;
  const liveTradingOn = isLiveTradingEnabled();

  const webhookValidation =
    algoConfig.channel === "webhook" && algoConfig.webhookUrl.trim().length > 0
      ? validateWebhookUrl(algoConfig.webhookUrl)
      : null;

  const handleToggleEnabled = (next: boolean) => {
    if (!next) {
      setAlgoEnabled(false);
      toast.info("Algo Order API disabled — signals will notify only.");
      return;
    }
    if (isLiveBrokerChannel(algoConfig.channel)) {
      setPendingLiveChannel(algoConfig.channel);
      setPendingChannelSwitch(false);
      setAckChecked(false);
      setConfirmLiveOpen(true);
      return;
    }
    setAlgoEnabled(true);
    setExpanded(true);
    toast.success(
      algoConfig.channel === "webhook"
        ? "Algo Order API enabled (Custom Webhook)"
        : "Algo Order API enabled (Paper Dry-Run)",
    );
  };

  const handleChannelChange = (nextChannel: AlgoOrderChannel) => {
    if (nextChannel === algoConfig.channel) return;
    if (isLiveBrokerChannel(nextChannel) && algoConfig.enabled) {
      setPendingLiveChannel(nextChannel);
      setPendingChannelSwitch(true);
      setAckChecked(false);
      setConfirmLiveOpen(true);
      return;
    }
    setAlgoConfig({ ...algoConfig, channel: nextChannel });
  };

  const confirmLiveActivation = () => {
    const targetChannel: LiveBrokerChannel =
      pendingLiveChannel ?? (isLiveBrokerChannel(algoConfig.channel) ? algoConfig.channel : "dhan-live");
    const targetMeta = LIVE_BROKER_CHANNEL_META[targetChannel];
    const isServerAction = pendingServerStart;
    setConfirmLiveOpen(false);
    setPendingLiveChannel(null);
    setPendingChannelSwitch(false);
    setPendingServerStart(false);
    setAckChecked(false);
    setExpanded(true);
    if (isServerAction && onStartServer) {
      setAlgoConfig({ ...algoConfig, channel: targetChannel });
      void onStartServer(targetChannel);
      return;
    }
    setAlgoConfig({ ...algoConfig, channel: targetChannel, enabled: true });
    toast.warning(`Algo Order API enabled for ${targetMeta.label} (new live signals only).`);
  };

  const handleServerButtonClick = () => {
    if (serverRunning) {
      if (onStopServer) void onStopServer();
      return;
    }
    if (algoConfig.channel === "zerodha-live") {
      toast.error(
        `${selectedLiveMeta?.label ?? algoConfig.channel} is blocked by proxy policy (ORDER_PATH_BLOCKED). Choose Upstox Connection, Dhan Connection, Custom Webhook API, or Paper Dry-Run for 24×7 server execution.`,
      );
      setExpanded(true);
      return;
    }
    if (algoConfig.channel === "dhan-live" || algoConfig.channel === "upstox-live") {
      setPendingLiveChannel(algoConfig.channel);
      setPendingChannelSwitch(false);
      setPendingServerStart(true);
      setAckChecked(false);
      setConfirmLiveOpen(true);
      return;
    }
    if (onStartServer) {
      setExpanded(true);
      void onStartServer();
    }
  };

  const statusBadge = !algoConfig.enabled ? (
    <Badge variant="outline" className="text-xs text-muted-foreground">
      Order API: Disabled
    </Badge>
  ) : selectedLiveMeta ? (
    <Badge variant="bearish" className="text-xs font-semibold">
      <Radio className="mr-1 h-3 w-3 animate-pulse" aria-hidden="true" />
      Order API: LIVE ({selectedLiveMeta.shortLabel})
    </Badge>
  ) : algoConfig.channel === "webhook" ? (
    <Badge variant="warning" className="text-xs font-semibold">
      Order API: ON (Webhook)
    </Badge>
  ) : (
    <Badge variant="bullish" className="text-xs font-semibold">
      Order API: ON (Paper)
    </Badge>
  );

  const replayGuardNote =
    algoConfig.enabled && (!isLiveMode || isReplaying || isHistoricalDate)
      ? "Paused in Replay / Historical mode (auto-orders only fire in Live Market mode)."
      : null;

  return (
    <Card
      className={cn(
        "border transition-colors",
        algoConfig.enabled && isLiveBrokerChannel(algoConfig.channel) && "border-bearish/50 bg-bearish/[0.03]",
        algoConfig.enabled && !isLiveBrokerChannel(algoConfig.channel) && "border-primary/40 bg-primary/[0.02]",
      )}
    >
      <CardHeader className="py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Zap
              className={cn(
                "h-4 w-4",
                algoConfig.enabled
                  ? isLiveBrokerChannel(algoConfig.channel)
                    ? "text-bearish"
                    : "text-primary"
                  : "text-muted-foreground",
              )}
              aria-hidden="true"
            />
            <CardTitle className="text-sm font-semibold">Algo Order API</CardTitle>
            {statusBadge}
            {serverRunning && (
              <Badge variant="bullish" className="text-xs font-semibold">
                <Server className="mr-1 h-3 w-3 animate-pulse" aria-hidden="true" />
                Server 24×7: RUNNING
              </Badge>
            )}
            <span className="font-num text-xs text-muted-foreground">
              {algoConfig.lots} lot{algoConfig.lots === 1 ? "" : "s"} · {algoConfig.orderType} ·{" "}
              {algoConfig.executeOn === "fill" ? "On Fill" : "On Signal"}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2 rounded-md border border-border/70 bg-background px-2.5 py-1">
              <Label htmlFor="algo-order-api-switch" className="cursor-pointer text-xs font-medium">
                {algoConfig.enabled ? "Enabled" : "Disabled"}
              </Label>
              <Switch
                id="algo-order-api-switch"
                checked={algoConfig.enabled}
                onCheckedChange={handleToggleEnabled}
                aria-label="Enable Algo Order API"
              />
            </div>

            {onStartServer && onStopServer && (
              <Button
                type="button"
                size="sm"
                variant={serverRunning ? "destructive" : "outline"}
                disabled={serverBusy}
                onClick={handleServerButtonClick}
                aria-label={serverRunning ? "Stop Headless Server Runner" : "Start Headless Server Runner"}
                title={
                  serverRunning
                    ? "Stop background Node.js signal & order runner"
                    : "Run signals & auto-orders inside Node.js server (stays active even when browser closes)"
                }
                className="h-7 px-2.5 text-xs"
              >
                <Server className="mr-1 h-3 w-3" aria-hidden="true" />
                {serverRunning ? "Stop Server" : "Run 24×7 Server"}
              </Button>
            )}

            {!isLiveBrokerChannel(algoConfig.channel) && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy || serverBusy}
                onClick={() => void (serverRunning && onTestServer ? onTestServer() : onSendTestOrder())}
                className="h-7 px-2.5 text-xs"
                title={
                  serverRunning
                    ? "Send one test payload through the headless Node.js server runner"
                    : "Send one test order payload to verify the configured API"
                }
              >
                <Send className="mr-1 h-3 w-3" aria-hidden="true" />
                Test API
              </Button>
            )}

            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setExpanded((e) => !e)}
              aria-expanded={expanded}
              className="h-7 px-2 text-xs"
            >
              <Settings2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
              {expanded ? "Hide" : "Configure"}
              {displayedLogs.length > 0 && (
                <Badge variant="secondary" className="ml-1.5 h-4 px-1 font-num text-[10px]">
                  {displayedLogs.length}
                </Badge>
              )}
              {expanded ? <ChevronUp className="ml-1 h-3 w-3" /> : <ChevronDown className="ml-1 h-3 w-3" />}
            </Button>
          </div>
        </div>

        {replayGuardNote && (
          <p className="mt-1.5 text-xs text-amber-600 dark:text-amber-400">{replayGuardNote}</p>
        )}
      </CardHeader>

      {expanded && (
        <CardContent className="space-y-4 border-t border-border/60 pt-3">
          <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-6">
            <div className="space-y-1">
              <Label htmlFor="algo-channel" className="text-xs">
                Order API Channel
              </Label>
              <Select value={algoConfig.channel} onValueChange={(v) => handleChannelChange(v as AlgoOrderChannel)}>
                <SelectTrigger id="algo-channel" className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="paper">Paper Dry-Run API</SelectItem>
                  <SelectItem value="dhan-live">Dhan Connection</SelectItem>
                  <SelectItem value="upstox-live">Upstox Connection</SelectItem>
                  <SelectItem value="zerodha-live">Zerodha Trade API</SelectItem>
                  <SelectItem value="webhook">Custom Webhook API</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="algo-lots" className="text-xs">
                Lots (1–10)
              </Label>
              <Input
                id="algo-lots"
                type="number"
                min={1}
                max={10}
                value={algoConfig.lots}
                onChange={(e) =>
                  setAlgoConfig({
                    ...algoConfig,
                    lots: Math.max(1, Math.min(10, Math.round(Number(e.target.value) || 1))),
                  })
                }
                className="h-8 font-num text-xs"
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="algo-order-type" className="text-xs">
                Order Type
              </Label>
              <Select
                value={algoConfig.orderType}
                onValueChange={(v) => setAlgoConfig({ ...algoConfig, orderType: v as AlgoOrderType })}
              >
                <SelectTrigger id="algo-order-type" className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="MARKET">MARKET</SelectItem>
                  <SelectItem value="LIMIT">LIMIT (at LTP)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="algo-product" className="text-xs">
                Product Type
              </Label>
              <Select
                value={algoConfig.productType}
                onValueChange={(v) => setAlgoConfig({ ...algoConfig, productType: v as AlgoProductType })}
              >
                <SelectTrigger id="algo-product" className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="INTRADAY">INTRADAY (MIS)</SelectItem>
                  <SelectItem value="MARGIN">MARGIN (NRML)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="algo-trigger" className="text-xs">
                Trigger Timing
              </Label>
              <Select
                value={algoConfig.executeOn}
                onValueChange={(v) => setAlgoConfig({ ...algoConfig, executeOn: v as AlgoOrderTrigger })}
              >
                <SelectTrigger id="algo-trigger" className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="fill">Next Candle OPEN (Fill)</SelectItem>
                  <SelectItem value="signal">Signal Candle Close</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="algo-exit-mode" className="text-xs">
                Target &amp; SL Orders
              </Label>
              <Select
                value={algoConfig.exitOrderMode ?? "target-and-sl"}
                onValueChange={(v) => setAlgoConfig({ ...algoConfig, exitOrderMode: v as AlgoExitOrderMode })}
              >
                <SelectTrigger id="algo-exit-mode" className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="target-and-sl">Target + SL on Entry</SelectItem>
                  <SelectItem value="sl-only">SL Only (No Extra Margin)</SelectItem>
                  <SelectItem value="target-only">Target LIMIT Only</SelectItem>
                  <SelectItem value="on-signal">Exit on Signal Close</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <div className="flex items-center justify-between rounded-md border border-border/70 px-3 py-1.5">
              <Label htmlFor="algo-exit-close" className="text-xs">
                Auto-Exit on TG / TSL / SL
              </Label>
              <Switch
                id="algo-exit-close"
                checked={algoConfig.exitOnClose}
                onCheckedChange={(c) => setAlgoConfig({ ...algoConfig, exitOnClose: c })}
              />
            </div>
            <div className="flex items-center justify-between rounded-md border border-border/70 px-3 py-1.5">
              <Label htmlFor="algo-allow-ce" className="text-xs">
                Allow CALL Signals
              </Label>
              <Switch
                id="algo-allow-ce"
                checked={algoConfig.allowCalls}
                onCheckedChange={(c) => setAlgoConfig({ ...algoConfig, allowCalls: c })}
              />
            </div>
            <div className="flex items-center justify-between rounded-md border border-border/70 px-3 py-1.5">
              <Label htmlFor="algo-allow-pe" className="text-xs">
                Allow PUT Signals
              </Label>
              <Switch
                id="algo-allow-pe"
                checked={algoConfig.allowPuts}
                onCheckedChange={(c) => setAlgoConfig({ ...algoConfig, allowPuts: c })}
              />
            </div>
            <div className="flex items-center justify-between rounded-md border border-border/70 px-3 py-1.5">
              <Label htmlFor="algo-telegram-notify" className="text-xs">
                Telegram Alerts (EC2)
              </Label>
              <Switch
                id="algo-telegram-notify"
                checked={algoConfig.telegramNotify !== false}
                onCheckedChange={(c) => setAlgoConfig({ ...algoConfig, telegramNotify: c })}
              />
            </div>
          </div>

          {algoConfig.channel === "webhook" && (
            <div className="grid gap-3 rounded-md border border-border/70 bg-muted/20 p-3 sm:grid-cols-3">
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="algo-webhook-url" className="text-xs">
                  Webhook Endpoint URL (HTTPS or http://localhost)
                </Label>
                <Input
                  id="algo-webhook-url"
                  type="url"
                  placeholder="https://your-algo-server.com/orders or http://127.0.0.1:5000/order"
                  value={algoConfig.webhookUrl}
                  onChange={(e) => setAlgoConfig({ ...algoConfig, webhookUrl: e.target.value })}
                  className="h-8 font-num text-xs"
                />
                {webhookValidation && !webhookValidation.ok && (
                  <p className="text-[11px] text-bearish">{webhookValidation.error}</p>
                )}
              </div>
              <div className="space-y-1">
                <Label htmlFor="algo-bearer" className="text-xs">
                  Bearer Token (session-only, optional)
                </Label>
                <Input
                  id="algo-bearer"
                  type="password"
                  placeholder="Optional API key / token"
                  value={bearerToken}
                  onChange={(e) => setBearerToken(e.target.value)}
                  className="h-8 font-num text-xs"
                />
              </div>
            </div>
          )}

          {selectedLiveChannel && selectedLiveMeta && selectedConn && (
            <div className="space-y-2 rounded-md border border-border/70 bg-muted/20 px-3 py-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3">
                  <span>
                    Selected API:{" "}
                    <strong className={selectedConn.configured ? "text-bullish" : "text-bearish"}>
                      {selectedLiveMeta.label} ({selectedConn.configured ? "Credentials Saved" : "Not Configured"})
                    </strong>
                  </span>
                  <span>
                    Active Broker:{" "}
                    <strong className={selectedConn.isActive ? "text-bullish" : "text-muted-foreground"}>
                      {activeBroker ? activeBroker.brokerId.toUpperCase() : "None"}
                    </strong>
                  </span>
                  <span>
                    Broker Settings Live Trading:{" "}
                    <strong className={liveTradingOn ? "text-bullish" : "text-bearish"}>
                      {liveTradingOn ? "ON" : "OFF"}
                    </strong>
                  </span>
                </div>
                {(!selectedConn.configured ||
                  (selectedLiveChannel === "dhan-live" && !selectedConn.isActive) ||
                  !liveTradingOn) && (
                  <Button asChild size="sm" variant="outline" className="h-7 px-2.5 text-xs">
                    <Link to="/broker-settings">Configure Broker Settings</Link>
                  </Button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                <span>Saved Connections:</span>
                <Badge variant={dhanConn.configured ? "bullish" : "outline"} className="text-[10px]">
                  Dhan: {dhanConn.configured ? "Ready" : "Not Set"}
                </Badge>
                <Badge variant={upstoxConn.configured ? "bullish" : "outline"} className="text-[10px]">
                  Upstox: {upstoxConn.configured ? "Ready" : "Not Set"}
                </Badge>
                <Badge variant={zerodhaConn.configured ? "bullish" : "outline"} className="text-[10px]">
                  Zerodha: {zerodhaConn.configured ? "Ready" : "Not Set"}
                </Badge>
              </div>

              {selectedLiveChannel === "dhan-live" || selectedLiveChannel === "upstox-live" ? (
                <p className="text-[11px] text-muted-foreground">
                  Routes through <code>{selectedLiveMeta.routeNote}</code> + server <code>orderGuard</code>
                  {selectedLiveChannel === "upstox-live" ? " & orderGate" : ""} (requires{" "}
                  {selectedLiveChannel === "dhan-live" ? "Dhan active in Broker Settings, Live Trading ON, and static IP" : "Upstox credentials and Live Trading ON in Broker Settings"}).
                </p>
              ) : (
                <p className="text-[11px] text-amber-600 dark:text-amber-400">
                  Note: Calls <code>{selectedLiveMeta.routeNote}</code>, which in the current proxy server enforces{" "}
                  <code>403 ORDER_PATH_BLOCKED</code> pending order-gate review. Use <strong>Custom Webhook API</strong>{" "}
                  if routing live {selectedLiveMeta.shortLabel} orders via an external bridge (e.g. OpenAlgo / Python).
                </p>
              )}
            </div>
          )}

          {/* Headless Server Runner Status Strip */}
          {serverStatus && (
            <div className="space-y-1.5 rounded-md border border-border/70 bg-muted/20 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Server className={cn("h-3.5 w-3.5", serverRunning ? "text-bullish" : "text-muted-foreground")} />
                  <span className="font-semibold">
                    Headless Node.js Server:{" "}
                    <strong className={serverRunning ? "text-bullish" : "text-muted-foreground"}>
                      {serverRunning ? "RUNNING (Tab-Independent)" : "Stopped"}
                    </strong>
                  </span>
                  {serverStatus.snapshot.tickCount > 0 && (
                    <span className="font-num text-[11px] text-muted-foreground">
                      Ticks: {serverStatus.snapshot.tickCount}
                      {serverStatus.snapshot.lastTickAt ? ` · Last ${formatTimeIST(serverStatus.snapshot.lastTickAt)}` : ""}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 font-num text-[10px]">
                  <Badge variant={serverStatus.credentials.hasUpstoxCreds ? "bullish" : "outline"} className="text-[10px]">
                    Server Upstox: {serverStatus.credentials.hasUpstoxCreds ? "Ready" : "None"}
                  </Badge>
                  <Badge variant={serverStatus.credentials.hasDhanCreds ? "bullish" : "outline"} className="text-[10px]">
                    Server Dhan: {serverStatus.credentials.hasDhanCreds ? "Ready" : "None"}
                  </Badge>
                  {serverStatus.snapshot.baseCaptured && (
                    <Badge variant="secondary" className="text-[10px]">
                      Base: {serverStatus.snapshot.baseCaptureSource}
                    </Badge>
                  )}
                </div>
              </div>
              {serverRunning && (
                <p className="text-[11px] text-muted-foreground">
                  Signals, 09:15 base, TSL, and Extend Target run every {Math.round(serverStatus.pollIntervalMs / 1000)}s inside{" "}
                  <code>proxy-server.mjs</code> even if you close this tab (browser auto-orders are paused to avoid duplicates).
                </p>
              )}
              {serverStatus.snapshot.lastError && (
                <p className="text-[11px] text-amber-600 dark:text-amber-400">
                  Server note: {serverStatus.snapshot.lastError}
                </p>
              )}
            </div>
          )}

          {/* Algo Order API Call Log */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-muted-foreground">
                Order API Execution Log ({displayedLogs.length})
              </p>
              {displayedLogs.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    clearLogs();
                    if (onClearServerLogs) void onClearServerLogs();
                  }}
                  className="h-6 px-2 text-[11px]"
                >
                  <Trash2 className="mr-1 h-3 w-3" />
                  Clear
                </Button>
              )}
            </div>

            {displayedLogs.length === 0 ? (
              <div className="rounded-md border border-dashed border-border/70 py-4 text-center text-xs text-muted-foreground">
                No order API calls recorded yet. Turn the switch <strong>Enabled</strong> for live signals, click{" "}
                <strong>Run 24×7 Server</strong>, or click <strong>Test API</strong> (Paper/Webhook).
              </div>
            ) : (
              <div className="max-h-56 overflow-auto rounded-md border border-border/70">
                <Table>
                  <TableHeader>
                    <TableRow className="text-xs">
                      <TableHead>Time</TableHead>
                      <TableHead>Contract</TableHead>
                      <TableHead>Order</TableHead>
                      <TableHead>Channel</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Order ID</TableHead>
                      <TableHead>Details</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {displayedLogs.map((entry) => (
                      <TableRow key={entry.id} className="text-xs">
                        <TableCell className="font-num">{entry.timeIst}</TableCell>
                        <TableCell className="font-num font-medium">
                          NIFTY {entry.payload.strike} {entry.payload.optionType}
                        </TableCell>
                        <TableCell className="font-num">
                          <span
                            className={cn(
                              "font-semibold",
                              entry.payload.transactionType === "BUY" ? "text-bullish" : "text-bearish",
                            )}
                          >
                            {entry.payload.transactionType}
                          </span>{" "}
                          {entry.payload.lots}L {entry.payload.orderType}{" "}
                          {entry.payload.triggerPrice !== undefined
                            ? `trig ₹${entry.payload.triggerPrice.toFixed(1)} / ₹${entry.payload.price.toFixed(1)}`
                            : `@ ₹${entry.payload.price.toFixed(1)}`}
                        </TableCell>
                        <TableCell className="font-num text-muted-foreground">{entry.channel}</TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              entry.status === "SENT"
                                ? "bullish"
                                : entry.status === "PAPER"
                                  ? "secondary"
                                  : entry.status === "BLOCKED"
                                    ? "warning"
                                    : "bearish"
                            }
                            className="text-[10px]"
                          >
                            {entry.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="font-num text-muted-foreground">{entry.orderId ?? "—"}</TableCell>
                        <TableCell className="text-muted-foreground">{entry.message}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </div>
        </CardContent>
      )}

      <AlertDialog
        open={confirmLiveOpen}
        onOpenChange={(open) => {
          if (!open) {
            setConfirmLiveOpen(false);
            setPendingLiveChannel(null);
            setPendingChannelSwitch(false);
            setPendingServerStart(false);
            setAckChecked(false);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            {(() => {
              const dialogChannel: LiveBrokerChannel =
                pendingLiveChannel ?? selectedLiveChannel ?? "dhan-live";
              const dialogMeta = LIVE_BROKER_CHANNEL_META[dialogChannel];
              return (
                <>
                  <AlertDialogTitle className="flex items-center gap-2 text-bearish">
                    <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                    {pendingChannelSwitch
                      ? `Switch Algo Order API to ${dialogMeta.label}?`
                      : `Enable ${dialogMeta.label} Algo Order API?`}
                  </AlertDialogTitle>
                  <AlertDialogDescription asChild>
                    <div className="space-y-3 text-body text-foreground">
                      <p>
                        New live NIFTY signals will dispatch real-money order requests through{" "}
                        <strong>{dialogMeta.label}</strong> via <code>{dialogMeta.routeNote}</code>.
                      </p>
                      <ul className="list-inside list-disc space-y-1 text-body-sm text-muted-foreground">
                        <li>
                          Only fires on brand-new signals in Live Market mode (never during Replay or Historical mode).
                        </li>
                        <li>Requires {dialogMeta.shortLabel} credentials and Live Trading ON in Broker Settings.</li>
                        <li>You can disable Order API calls at any time using the top switch.</li>
                      </ul>
                      <label className="flex items-center gap-2 pt-1 text-body-sm">
                        <Checkbox checked={ackChecked} onCheckedChange={(c) => setAckChecked(c === true)} />
                        I understand this places real orders automatically on new live signals.
                      </label>
                    </div>
                  </AlertDialogDescription>
                </>
              );
            })()}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setAckChecked(false)}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={!ackChecked}
              onClick={confirmLiveActivation}
              className="bg-bearish text-bearish-foreground hover:bg-bearish/90"
            >
              Enable Live Order API
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
