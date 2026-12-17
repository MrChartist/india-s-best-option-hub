/**
 * Snapshot recorder settings (Broker settings). Talks to GET/POST /api/x/recorder/config on the
 * local Node proxy, which saves them in its cache dir. A RECORD_* environment variable overrides its
 * field: that field is shown locked with the variable's name and is never sent on save.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Database, HardDrive, History, Lock, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { formatDateIST } from "@/lib/options";
import {
  fetchRecorderConfig,
  formatBytes,
  parseSymbolList,
  saveRecorderConfig,
  unlockedPatch,
  type RecorderConfigResult,
  type RecorderField,
  type RecorderSettings,
} from "@/lib/history/recorderConfig";

const INTERVALS = [60, 90, 120, 180];
const SELECT_CLS =
  "h-9 w-full rounded-control border border-input bg-background px-2 text-body focus-visible:outline-none focus-visible:shadow-focus disabled:cursor-not-allowed disabled:opacity-50";

function LockNote({ by }: { by?: string }) {
  if (!by) return null;
  return (
    <p className="mt-1 flex items-center gap-1 text-body-sm text-muted-foreground">
      <Lock className="h-3 w-3" aria-hidden="true" /> Locked by <code className="font-mono">{by}</code> in the proxy environment
    </p>
  );
}

export function SnapshotRecorderCard() {
  const [res, setRes] = useState<RecorderConfigResult | null>(null);
  const [draft, setDraft] = useState<RecorderSettings | null>(null);
  const [symbolsText, setSymbolsText] = useState("");
  const [saving, setSaving] = useState(false);

  const apply = useCallback((r: RecorderConfigResult) => {
    setRes(r);
    if (r.data) {
      setDraft(r.data.config);
      setSymbolsText(r.data.config.symbols.join(", "));
    }
  }, []);

  const load = useCallback(async (signal?: AbortSignal) => {
    const r = await fetchRecorderConfig(signal);
    if (!signal?.aborted) apply(r);
  }, [apply]);

  useEffect(() => {
    const c = new AbortController();
    void load(c.signal);
    return () => c.abort();
  }, [load]);

  const data = res?.data ?? null;
  const locked = data?.locked;
  const lockedBy = data?.lockedBy ?? {};
  const isLocked = (k: RecorderField) => !!locked?.[k];
  const parsed = parseSymbolList(symbolsText);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft || !data) return;
    if (parsed.invalid.length) {
      toast.error(`Invalid symbol: ${parsed.invalid[0]}`);
      return;
    }
    if (draft.enabled && !isLocked("symbols") && parsed.symbols.length === 0) {
      toast.error("Add at least one symbol to record");
      return;
    }
    setSaving(true);
    try {
      const r = await saveRecorderConfig(unlockedPatch({ ...draft, symbols: parsed.symbols }, data.locked));
      if (r.data) {
        apply(r);
        toast.success("Recorder settings saved on the proxy");
      } else {
        toast.error(r.reason ?? "Could not save the recorder settings");
      }
    } finally {
      setSaving(false);
    }
  };

  const header = (
    <CardHeader className="pb-3">
      <CardTitle className="flex flex-wrap items-center gap-2">
        <Database className="h-4 w-4 text-primary-ink" aria-hidden="true" /> Snapshot recorder
        {data ? <Badge variant={data.config.enabled ? "bullish" : "neutral"}>{data.config.enabled ? (data.running ? "Recording" : "On") : "Off"}</Badge> : null}
      </CardTitle>
      <CardDescription>
        The local proxy records option chains during market hours and, after each close, writes one end-of-day IV and skew row per symbol. Settings are saved on the proxy, not in this browser.
      </CardDescription>
    </CardHeader>
  );

  if (!res) {
    return (
      <Card>
        {header}
        <CardContent className="flex items-center gap-2 text-body-sm text-muted-foreground" role="status">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Checking the proxy…
        </CardContent>
      </Card>
    );
  }

  if (!data || !draft) {
    const msg =
      res.availability === "no-proxy"
        ? "The local proxy is not running. Start it with npm run proxy to manage the recorder."
        : res.availability === "not-ported"
          ? "The desktop app's built-in proxy does not manage recorder settings yet. Use the RECORD_* environment variables, or run the Node proxy (npm run proxy)."
          : res.availability === "forbidden"
            ? "Recorder settings can only be changed from this computer (loopback) or a trusted network (PROXY_TRUSTED_NETS)."
            : res.reason ?? "The proxy could not load the recorder settings.";
    return (
      <Card>
        {header}
        <CardContent className="space-y-2" role="status">
          <p className="text-body-sm text-muted-foreground">{msg}</p>
          <Button size="sm" variant="outline" onClick={() => void load()}>
            <RefreshCw aria-hidden="true" /> Retry
          </Button>
        </CardContent>
      </Card>
    );
  }

  const iv = data.ivHistory;
  return (
    <Card>
      {header}
      <CardContent>
        <form className="space-y-4" onSubmit={onSubmit} aria-label="Snapshot recorder settings">
          <div className="flex items-start justify-between gap-3">
            <div>
              <Label htmlFor="rec-enabled">Record chains</Label>
              <LockNote by={lockedBy.enabled} />
            </div>
            <Switch id="rec-enabled" checked={draft.enabled} disabled={isLocked("enabled")} onCheckedChange={(v) => setDraft({ ...draft, enabled: v })} />
          </div>

          <div>
            <Label htmlFor="rec-symbols">Symbols</Label>
            <Input
              id="rec-symbols"
              value={symbolsText}
              disabled={isLocked("symbols")}
              onChange={(e) => setSymbolsText(e.target.value)}
              placeholder="NIFTY, BANKNIFTY, SENSEX"
              aria-describedby="rec-symbols-hint"
              aria-invalid={parsed.invalid.length > 0}
            />
            <p id="rec-symbols-hint" className="mt-1 text-body-sm text-muted-foreground">
              Comma-separated, up to {data.limits.symbols.max}. IV history follows these symbols.
              {parsed.invalid.length ? <span className="text-bearish"> Not a symbol: {parsed.invalid.join(", ")}</span> : null}
            </p>
            <LockNote by={lockedBy.symbols} />
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <Label htmlFor="rec-interval">Interval</Label>
              <select id="rec-interval" className={SELECT_CLS} value={draft.intervalSec} disabled={isLocked("intervalSec")} onChange={(e) => setDraft({ ...draft, intervalSec: Number(e.target.value) })}>
                {[...new Set([...INTERVALS, draft.intervalSec])].sort((a, b) => a - b).map((s) => (
                  <option key={s} value={s}>
                    Every {s} s
                  </option>
                ))}
              </select>
              <LockNote by={lockedBy.intervalSec} />
            </div>
            <div>
              <Label htmlFor="rec-expiries">Expiries per symbol</Label>
              <select id="rec-expiries" className={SELECT_CLS} value={draft.expiries} disabled={isLocked("expiries")} onChange={(e) => setDraft({ ...draft, expiries: Number(e.target.value) })}>
                {[1, 2, 3].map((n) => (
                  <option key={n} value={n}>
                    Nearest {n}
                  </option>
                ))}
              </select>
              <LockNote by={lockedBy.expiries} />
            </div>
            <div>
              <Label htmlFor="rec-retention">Retention (days)</Label>
              <Input
                id="rec-retention"
                type="number"
                inputMode="numeric"
                min={data.limits.retentionDays.min}
                max={data.limits.retentionDays.max}
                value={draft.retentionDays}
                disabled={isLocked("retentionDays")}
                onChange={(e) => setDraft({ ...draft, retentionDays: Math.round(Number(e.target.value) || 0) })}
              />
              <LockNote by={lockedBy.retentionDays} />
            </div>
          </div>

          <dl className="grid gap-2 rounded-tile bg-muted/50 p-3 text-body-sm sm:grid-cols-2">
            <div className="flex items-start gap-2">
              <HardDrive className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div>
                <dt className="text-muted-foreground">Disk used</dt>
                <dd className="font-num tabular-nums">
                  {formatBytes(data.disk.bytes)} · {data.disk.files} day file{data.disk.files === 1 ? "" : "s"}
                  {data.disk.symbols.length ? ` · ${data.disk.symbols.map((s) => s.symbol).join(", ")}` : ""}
                </dd>
              </div>
            </div>
            <div className="flex items-start gap-2">
              <History className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div>
                <dt className="text-muted-foreground">IV history</dt>
                <dd>
                  {!iv.enabled ? "Off (IV_HISTORY=off)" : `IV history: ${iv.symbols} symbol${iv.symbols === 1 ? "" : "s"}${iv.since ? `, since ${formatDateIST(iv.since)}` : ", none yet"}`}
                </dd>
              </div>
            </div>
          </dl>
          {data.lastError ? <p className="text-body-sm text-warning">Last recorder error: {data.lastError}</p> : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" disabled={saving}>
              {saving ? <Loader2 className="animate-spin" aria-hidden="true" /> : null} Save on proxy
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => void load()}>
              <RefreshCw aria-hidden="true" /> Refresh
            </Button>
            {data.savedAt ? <span className="text-body-sm text-muted-foreground">Saved {formatDateIST(data.savedAt)}</span> : null}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
