/**
 * "Background alerts": the proxy's engine that keeps alert rules and paper stops/targets running
 * with no tab open, plus its Telegram channel and trigger log.
 *
 * The bot token is typed here, posted to the local proxy once, and cleared from the form. It is
 * never kept in this browser or in exports; the proxy only ever reports "Connected to chat …1234".
 */
import { useCallback, useEffect, useId, useState } from "react";
import { CloudOff, RefreshCw, Send, ServerCog } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { formatTimeIST, formatDateIST, istDateString } from "@/lib/options";
import {
  clearTelegram,
  engineUnavailableText,
  fetchEngineLog,
  refreshEngineStatus,
  saveTelegram,
  sendTelegramTest,
  setEngineEnabled,
  useEngineState,
  type EngineDelivery,
  type EngineLogEntry,
} from "@/lib/alerts/serverEngine";

const REFRESH_MS = 60_000;

function when(ts: number | null | undefined): string {
  if (!ts) return "never";
  const day = istDateString(new Date(ts));
  return day === istDateString(new Date()) ? formatTimeIST(ts) : `${formatDateIST(ts)} ${formatTimeIST(ts)}`;
}

const DELIVERY_LABEL: Record<EngineDelivery, string> = {
  sent: "sent",
  failed: "failed",
  off: "off",
  browser: "left to the open app",
  pending: "pending",
  duplicate: "duplicate (skipped)",
  "rule-cooldown": "rate-limited (rule)",
  "rate-limited": "rate-limited",
};

function DeliveryChips({ e }: { e: EngineLogEntry }) {
  const parts = (["telegram", "webhook"] as const).filter((k) => e.delivery[k] && e.delivery[k] !== "off");
  if (parts.length === 0) return <span className="text-muted-foreground">logged only</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {parts.map((k) => {
        const d = e.delivery[k] as EngineDelivery;
        return (
          <Badge key={k} variant={d === "sent" ? "bullish" : d === "failed" ? "bearish" : "neutral"}>
            {k === "telegram" ? "Telegram" : "Webhook"}: {DELIVERY_LABEL[d] ?? d}
          </Badge>
        );
      })}
    </span>
  );
}

export function BackgroundEngineCard() {
  const uid = useId();
  const st = useEngineState();
  const [token, setToken] = useState("");
  const [chatId, setChatId] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const s = await refreshEngineStatus();
    if (s) await fetchEngineLog(0, 50);
  }, []);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => window.clearInterval(id);
  }, [refresh]);

  const status = st.status;
  const unavailable = st.availability !== "ready" && st.availability !== "unknown";
  const text = engineUnavailableText(st.availability);

  const onSaveTelegram = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const out = await saveTelegram(token, chatId);
    setBusy(false);
    if (out.ok) {
      setToken("");
      setChatId("");
      toast.success("Telegram connected", { description: "Send a test message to check it." });
    } else toast.error("Telegram not saved", { description: out.error });
  };

  const onTest = async () => {
    setBusy(true);
    const out = await sendTelegramTest();
    setBusy(false);
    if (out.ok) toast.success("Test message sent", { description: "Check your Telegram chat." });
    else toast.error("Test message failed", { description: out.error });
    void fetchEngineLog(0, 50);
  };

  return (
    <section aria-labelledby={`${uid}-title`} className="rounded-card border border-separator bg-card px-4 py-3" data-testid="background-engine-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 gap-2.5">
          <ServerCog className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="min-w-0">
            <h2 id={`${uid}-title`} className="flex flex-wrap items-center gap-1.5 text-body-sm font-semibold">
              Background alerts
              {st.availability === "unknown" ? (
                <Badge variant="neutral">Checking…</Badge>
              ) : unavailable ? (
                <Badge variant="warning">Unavailable</Badge>
              ) : status?.enabled ? (
                <Badge variant="bullish">On</Badge>
              ) : (
                <Badge variant="neutral">Off</Badge>
              )}
            </h2>
            <p className="text-body-sm text-muted-foreground">
              Your rules and paper stops/targets keep running on the local proxy with no tab open: checked every{" "}
              {status?.intervalSec ?? 30} s during market hours (IST, exchange holidays skipped), sent to Telegram and your
              webhook.
            </p>
          </div>
        </div>
        {status ? (
          <div className="flex shrink-0 items-center gap-2">
            <Switch
              id={`${uid}-on`}
              checked={status.enabled}
              aria-label="Run alerts in the background"
              onCheckedChange={async (c) => {
                const s = await setEngineEnabled(c);
                if (s) toast.success(c ? "Background alerts on" : "Background alerts off");
              }}
            />
          </div>
        ) : null}
      </div>

      {unavailable && text ? (
        <Alert className="mt-3" data-testid="engine-unavailable">
          <CloudOff className="h-4 w-4" aria-hidden="true" />
          <AlertTitle>Background alerts are not available</AlertTitle>
          <AlertDescription className="text-body-sm">
            {text} Alerts still work in this tab while it is open.
            {st.reason && st.availability !== "no-proxy" ? <span className="block text-muted-foreground">{st.reason}</span> : null}
          </AlertDescription>
        </Alert>
      ) : null}

      {status ? (
        <>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-body-sm sm:grid-cols-4">
            <div>
              <dt className="text-muted-foreground">Last sync</dt>
              <dd data-testid="engine-last-sync">{when(status.alerts.syncedAt)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Rules in background</dt>
              <dd>
                {status.alerts.evaluated} of {status.alerts.rules}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Market</dt>
              <dd>{status.window.open ? "Open, checking" : status.window.reason}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Last check</dt>
              <dd>{status.lastEvalAt ? when(status.lastEvalAt) : status.window.open ? "starting" : "waits for market hours"}</dd>
            </div>
          </dl>
          {status.alerts.browserOnly > 0 ? (
            <p className="mt-1 text-body-sm text-muted-foreground">
              {status.alerts.browserOnly} rule{status.alerts.browserOnly === 1 ? "" : "s"} (flow prints, IV percentile,
              Premium Tide, gamma flip, positions) {status.alerts.browserOnly === 1 ? "needs" : "need"} data only this app has, so{" "}
              {status.alerts.browserOnly === 1 ? "it runs" : "they run"} only while it is open.
            </p>
          ) : null}
          {st.lastSyncError ? <p className="mt-1 text-body-sm text-bearish">Rules not synced: {st.lastSyncError}</p> : null}
          {status.lastError ? <p className="mt-1 text-body-sm text-warning">Last problem: {status.lastError}</p> : null}

          <div className="mt-3 border-t border-separator pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-body-sm font-semibold">
                <Send className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Telegram
              </div>
              {status.telegram.configured ? (
                <Badge variant="bullish" data-testid="telegram-status">
                  Connected to chat {status.telegram.chat}
                </Badge>
              ) : (
                <Badge variant="neutral" data-testid="telegram-status">
                  Not set up
                </Badge>
              )}
            </div>
            {status.telegram.configured ? (
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" variant="outline" disabled={busy} onClick={onTest}>
                  <Send aria-hidden="true" /> Send test message
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={async () => {
                    if (await clearTelegram()) toast.success("Telegram removed from the proxy");
                  }}
                >
                  Remove
                </Button>
              </div>
            ) : (
              <form className="mt-2 grid gap-2 sm:grid-cols-[1fr_12rem_auto]" onSubmit={onSaveTelegram}>
                <div>
                  <Label htmlFor={`${uid}-token`} className="text-body-sm">
                    Bot token
                  </Label>
                  <Input
                    id={`${uid}-token`}
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="123456789:AA…"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    className="h-9"
                  />
                </div>
                <div>
                  <Label htmlFor={`${uid}-chat`} className="text-body-sm">
                    Chat id
                  </Label>
                  <Input
                    id={`${uid}-chat`}
                    autoComplete="off"
                    spellCheck={false}
                    inputMode="text"
                    placeholder="-1001234567890"
                    value={chatId}
                    onChange={(e) => setChatId(e.target.value)}
                    className="h-9"
                  />
                </div>
                <Button type="submit" size="sm" className="self-end" disabled={busy || !token.trim() || !chatId.trim()}>
                  Save to proxy
                </Button>
                <p className="text-micro normal-case tracking-normal text-muted-foreground sm:col-span-3">
                  Create a bot with @BotFather, send it /start (or add it to your group), then use your chat id. The token
                  is stored only on your proxy (owner-only file), never in this browser or in exports.
                </p>
              </form>
            )}
          </div>

          <div className="mt-3 border-t border-separator pt-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-body-sm font-semibold">Fired in the background</h3>
              <Button size="sm" variant="ghost" onClick={() => void refresh()} aria-label="Refresh background log">
                <RefreshCw aria-hidden="true" />
              </Button>
            </div>
            {st.log.length === 0 ? (
              <p className="mt-1 text-body-sm text-muted-foreground" data-testid="engine-log-empty">
                Nothing yet. Alerts and paper fills the proxy handles show here, including ones from while the app was closed.
              </p>
            ) : (
              <ul className="mt-1 divide-y divide-separator" data-testid="engine-log">
                {[...st.log]
                  .reverse()
                  .slice(0, 50)
                  .map((e) => (
                    <li key={`${e.seq}`} className="py-1.5 text-body-sm">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="font-medium">{e.title}</span>
                        <span className="text-muted-foreground">
                          {when(e.ts)}{e.browserOpen === false && e.kind !== "test" ? " · app closed" : ""}
                        </span>
                      </div>
                      <div className="text-muted-foreground">{e.message}</div>
                      <div className="mt-0.5">
                        <DeliveryChips e={e} />
                      </div>
                      {e.error ? <div className="text-bearish">{e.error}</div> : null}
                    </li>
                  ))}
              </ul>
            )}
            <p className="mt-1 text-micro normal-case tracking-normal text-muted-foreground">
              Kept for 30 days on the proxy. At most 20 notifications a minute and one per rule a minute.
            </p>
          </div>
        </>
      ) : null}
    </section>
  );
}
