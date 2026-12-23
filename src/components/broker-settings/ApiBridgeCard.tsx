import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { CheckCircle2, ExternalLink, Loader2, Lock, Plug, Trash2, XCircle } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { API_BRIDGE_ID, DEFAULT_BRIDGE_URL, getBrokerInfo, removeBrokerCredentials, saveBrokerCredentials, setActiveBroker, type BrokerCredentials } from "@/lib/brokerConfig";
import { testBrokerConnection } from "@/lib/marketApi";
import { detectNativeShell } from "@/lib/platform";

const DOCS_URL = getBrokerInfo(API_BRIDGE_ID)?.docsUrl;

/** Connect Option Hub to the user's API Bridge: checked first, saved and made active only when it works. */
export function ApiBridgeCard({ saved, isActive, disabled }: { saved?: BrokerCredentials; isActive: boolean; disabled: boolean }) {
  const [baseUrl, setBaseUrl] = useState(DEFAULT_BRIDGE_URL);
  const [apiKey, setApiKey] = useState("");
  const [editing, setEditing] = useState(!saved);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const native = detectNativeShell();

  useEffect(() => {
    setBaseUrl(saved?.values.baseUrl || DEFAULT_BRIDGE_URL);
    setApiKey(saved?.values.apiKey ?? "");
    setEditing(!saved);
  }, [saved]);

  const check = async (values: Record<string, string>): Promise<boolean> => {
    setResult(null);
    const r = await testBrokerConnection(API_BRIDGE_ID, values);
    const ok = r.status === "success";
    setResult({ ok, message: r.message || (ok ? "Connected" : "The API Bridge did not answer.") });
    return ok;
  };

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    try {
      await task();
    } catch (e) {
      setResult({ ok: false, message: e instanceof Error && e.message ? e.message : "Could not save the API Bridge settings" });
    } finally {
      setBusy(false);
    }
  };

  const onConnect = (e: FormEvent) => {
    e.preventDefault();
    const values = { baseUrl: baseUrl.trim() || DEFAULT_BRIDGE_URL, apiKey: apiKey.trim() };
    void run(async () => {
      if (!(await check(values))) return;
      await saveBrokerCredentials({ brokerId: API_BRIDGE_ID, values, addedAt: new Date().toISOString() });
      await setActiveBroker(API_BRIDGE_ID);
      toast.success("API Bridge connected");
    });
  };

  return (
    <Card aria-labelledby="api-bridge-title">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle id="api-bridge-title" className="flex flex-wrap items-center gap-2">
            <Plug className="h-4 w-4 text-muted-foreground" aria-hidden />
            API Bridge
            {saved && <Badge variant={isActive ? "default" : "secondary"}>{isActive ? "Active" : "Saved"}</Badge>}
          </CardTitle>
          <Button asChild size="sm" variant="outline">
            <a href={DOCS_URL} target="_blank" rel="noopener noreferrer">
              Get the Bridge <ExternalLink aria-hidden />
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </Button>
        </div>
        <CardDescription>
          Already use the Mr. Chartist API Bridge? Option Hub can read option chains, expiries, candles and live index prices
          through the broker you connected there. You do not enter your broker keys again.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {native ? (
          <p className="text-body-sm text-muted-foreground">The desktop app cannot use the API Bridge yet. Open Option Hub in your browser to connect it.</p>
        ) : disabled ? (
          <p className="flex items-center gap-1.5 text-body-sm text-muted-foreground">
            <Lock className="h-3.5 w-3.5" aria-hidden /> Unlock the vault above to connect or change the API Bridge.
          </p>
        ) : editing ? (
          <form onSubmit={onConnect} className="space-y-3" aria-label="API Bridge connection">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="bridge-url" className="text-body-sm">
                  Bridge address
                </Label>
                <Input id="bridge-url" autoComplete="off" spellCheck={false} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder={DEFAULT_BRIDGE_URL} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bridge-key" className="text-body-sm">
                  Bridge key <span className="text-muted-foreground">(optional)</span>
                </Label>
                <Input
                  id="bridge-key"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="Not needed on this computer"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              {saved && (
                <Button type="button" variant="outline" onClick={() => setEditing(false)}>
                  Cancel
                </Button>
              )}
              <Button type="submit" disabled={busy}>
                {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Plug aria-hidden />} Connect
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-auto min-w-0 truncate font-num text-body text-muted-foreground">{baseUrl}</span>
            {!isActive && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => setActiveBroker(API_BRIDGE_ID))}>
                Set active
              </Button>
            )}
            <Button size="sm" variant="outline" disabled={busy} aria-label="Test API Bridge connection" onClick={() => void run(async () => void (await check(saved?.values ?? {})))}>
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} Test
            </Button>
            <Button size="sm" variant="outline" aria-label="Edit API Bridge connection" onClick={() => setEditing(true)}>
              Edit
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive hover:text-destructive"
              aria-label="Remove API Bridge"
              onClick={() =>
                void run(async () => {
                  await removeBrokerCredentials(API_BRIDGE_ID);
                  setResult(null);
                  toast.info("API Bridge removed");
                })
              }
            >
              <Trash2 aria-hidden /> Remove
            </Button>
          </div>
        )}
        <div aria-live="polite">
          {result && (
            <p className="flex items-start gap-1.5 text-body-sm">
              {result.ok ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-bullish" aria-hidden /> : <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-bearish" aria-hidden />}
              <span className="min-w-0 break-words">{result.message}</span>
            </p>
          )}
        </div>
        <p className="text-body-sm text-muted-foreground">
          Read only: Option Hub never sends an order through the Bridge, and it refuses the Bridge&apos;s demo prices. Not yet
          verified with a live broker account, so check the numbers against your broker.
        </p>
      </CardContent>
    </Card>
  );
}
