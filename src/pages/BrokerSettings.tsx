import { useEffect, useState, type FormEvent } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import {
  BROKERS,
  enableEncryptedMode,
  getSavedBrokers,
  getStorageState,
  isVaultLocked,
  lockVault,
  onBrokerCredentialsChange,
  switchToSessionMode,
  unlockVault,
  wipeAllCredentials,
  type BrokerInfo,
  type StorageState,
} from "@/lib/brokerConfig";
import { testDhanConnection } from "@/lib/marketApi";
import { LiveTradingToggle } from "@/components/LiveTradingToggle";
import { useProxyHealth } from "@/hooks/useMarketData";
import { SETUP_GUIDE_URL } from "@/lib/marketData/setupHelp";
import { useFeedStatus } from "@/hooks/useWebSocket";
import { formatTimeIST } from "@/lib/options";
import {
  Trash2,
  PlugZap,
  Plug,
  Lock,
  LockOpen,
  Server,
  Zap,
  Globe,
  Loader2,
  Wifi,
  ShieldCheck,
  ShieldAlert,
  Clock3,
  LineChart,
} from "lucide-react";
import { BrokerKeysCard } from "@/components/broker-settings/BrokerKeysCard";
import { BrokerDirectory } from "@/components/broker-settings/BrokerDirectory";
import { DatabaseManager } from "@/components/DatabaseManager";
import { SnapshotRecorderCard } from "@/components/broker-settings/SnapshotRecorderCard";
import { BrokerLogo } from "@/components/broker-settings/BrokerLogo";
import { IconTile } from "@/components/ui/icon-tile";
import { ConnectTools } from "@/components/broker-settings/ConnectTools";
import { Disclosure } from "@/components/ui/section-toggle";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ChartDataDownloader } from "@/components/ChartDataDownloader";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { PageHeader } from "@/components/PageHeader";

// ── Credential store state shared by the page ──

const readCredentialState = () => ({ saved: getSavedBrokers(), state: getStorageState(), locked: isVaultLocked() });

function useCredentialState() {
  const [snap, setSnap] = useState(readCredentialState);
  useEffect(() => onBrokerCredentialsChange(() => setSnap(readCredentialState())), []);
  return snap;
}

function errMsg(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

// ── Storage mode card ──

const STATE_COPY: Record<StorageState, { title: string; body: string }> = {
  none: { title: "No keys saved", body: "Choose how keys should be kept before you add any." },
  session: {
    title: "Session only",
    body: "Keys live in this tab's session storage and are deleted when the tab or browser closes.",
  },
  encrypted: {
    title: "Encrypted on this device",
    body: "Keys are encrypted with AES-GCM using a key derived from your passphrase (PBKDF2, 310,000 rounds). Unlock once per tab.",
  },
  legacy: {
    title: "Unencrypted (older format)",
    body: "Keys from an older version are stored as plain text in this browser. Move them to session-only or encrypted storage.",
  },
};

function StorageCard({ state, locked }: { state: StorageState; locked: boolean }) {
  const [pass, setPass] = useState("");
  const [pass2, setPass2] = useState("");
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"idle" | "encrypt" | "unlock">(locked ? "unlock" : "idle");

  useEffect(() => setMode(locked ? "unlock" : "idle"), [locked]);

  const onEncrypt = async (e: FormEvent) => {
    e.preventDefault();
    if (pass.length < 8) return toast.error("Use a passphrase of at least 8 characters.");
    if (pass !== pass2) return toast.error("The two passphrases do not match.");
    setBusy(true);
    try {
      await enableEncryptedMode(pass);
      toast.success("Keys are now encrypted on this device");
      setPass("");
      setPass2("");
      setMode("idle");
    } catch (err) {
      toast.error(errMsg(err, "Could not encrypt keys"));
    } finally {
      setBusy(false);
    }
  };

  const onUnlock = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const ok = await unlockVault(pass);
    setBusy(false);
    if (ok) {
      toast.success("Vault unlocked for this tab");
      setPass("");
    } else toast.error("Wrong passphrase");
  };

  const copy = STATE_COPY[state];
  const safe = state === "session" || state === "encrypted";

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex flex-wrap items-center gap-2">
          {safe ? (
            <ShieldCheck className="h-4 w-4 text-bullish" aria-hidden />
          ) : (
            <ShieldAlert className="h-4 w-4 text-warning" aria-hidden />
          )}
          Key storage
          <Badge variant="outline" className={state === "legacy" ? "border-warning/40 text-warning" : ""}>
            {copy.title}
          </Badge>
          {state === "encrypted" && <Badge variant="outline">{locked ? "Locked" : "Unlocked"}</Badge>}
        </CardTitle>
        <CardDescription>{copy.body}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {mode === "unlock" && state === "encrypted" ? (
          <form onSubmit={onUnlock} className="flex flex-col gap-2 sm:flex-row">
            <Label htmlFor="vault-pass" className="sr-only">
              Passphrase
            </Label>
            <Input
              id="vault-pass"
              type="password"
              autoComplete="current-password"
              placeholder="Passphrase"
              value={pass}
              onChange={(e) => setPass(e.target.value)}
              className="sm:max-w-xs"
            />
            <Button type="submit" size="sm" disabled={busy || !pass}>
              {busy ? (
                <Loader2 className="animate-spin" aria-hidden />
              ) : (
                <LockOpen aria-hidden />
              )}{" "}
              Unlock
            </Button>
          </form>
        ) : mode === "encrypt" ? (
          <form onSubmit={onEncrypt} className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <div className="space-y-1">
              <Label htmlFor="new-pass" className="text-body-sm">
                New passphrase
              </Label>
              <Input
                id="new-pass"
                type="password"
                autoComplete="new-password"
                value={pass}
                onChange={(e) => setPass(e.target.value)}
                placeholder="At least 8 characters"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="new-pass2" className="text-body-sm">
                Repeat passphrase
              </Label>
              <Input
                id="new-pass2"
                type="password"
                autoComplete="new-password"
                value={pass2}
                onChange={(e) => setPass2(e.target.value)}
              />
            </div>
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={busy}>
                {busy ? (
                  <Loader2 className="animate-spin" aria-hidden />
                ) : (
                  <Lock aria-hidden />
                )}{" "}
                Encrypt
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setMode("idle")}>
                Cancel
              </Button>
            </div>
            <p className="text-body-sm text-muted-foreground sm:col-span-3">
              There is no recovery. If you forget the passphrase, wipe the keys and paste them again.
            </p>
          </form>
        ) : (
          <div className="flex flex-wrap gap-2 [@media(pointer:coarse)]:gap-3">
            {state !== "encrypted" && (
              <Button size="sm" variant="outline" onClick={() => setMode("encrypt")}>
                <Lock aria-hidden /> Encrypt with a passphrase
              </Button>
            )}
            {state !== "session" && (
              <Button
                size="sm"
                variant="outline"
               
                disabled={locked}
                onClick={async () => {
                  await switchToSessionMode();
                  toast.success("Keys now last only for this browser session");
                }}
              >
                <Clock3 aria-hidden /> Use session-only storage
              </Button>
            )}
            {state === "encrypted" && !locked && (
              <Button
                size="sm"
                variant="ghost"
               
                onClick={() => {
                  lockVault();
                  toast.info("Vault locked");
                }}
              >
                <Lock aria-hidden /> Lock now
              </Button>
            )}
            {state !== "none" && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-destructive">
                    <Trash2 aria-hidden /> Delete all keys
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Delete all saved keys?</AlertDialogTitle>
                    <AlertDialogDescription>
                      Every broker key and the vault passphrase check are removed from this browser. The terminal falls
                      back to NSE data until you paste keys again.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel autoFocus>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      className={buttonVariants({ variant: "destructive" })}
                      onClick={() => {
                        wipeAllCredentials();
                        toast.info("All saved keys deleted");
                      }}
                    >
                      Delete all keys
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
          </div>
        )}
        {state === "encrypted" && locked && (
          <p className="text-body-sm text-muted-foreground">
            While locked, the terminal uses NSE data (or the proxy's own saved keys, if it has any).
          </p>
        )}
      </CardContent>
    </Card>
  );
}

// ── Connection status ──

type Status = "online" | "offline" | "unknown" | "degraded";

const STATUS: Record<Status, { label: string; badge: "bullish" | "bearish" | "warning" | "neutral" }> = {
  online: { label: "Working", badge: "bullish" },
  offline: { label: "Not working", badge: "bearish" },
  degraded: { label: "Problem", badge: "warning" },
  unknown: { label: "Waiting", badge: "neutral" },
};

function upstreamStatus(u?: { lastSuccess: number | null; lastFailure: number | null }): Status {
  if (!u || (!u.lastSuccess && !u.lastFailure)) return "unknown";
  if (u.lastSuccess && (!u.lastFailure || u.lastSuccess >= u.lastFailure)) return "online";
  return u.lastSuccess ? "degraded" : "offline";
}

function lastSeen(u?: { lastSuccess: number | null; lastFailure: number | null; lastError: string | null }): string {
  if (!u) return "No requests yet";
  if (u.lastSuccess && (!u.lastFailure || u.lastSuccess >= u.lastFailure))
    return `Last worked ${formatTimeIST(u.lastSuccess)}`;
  if (u.lastFailure) return `No answer at ${formatTimeIST(u.lastFailure)}`;
  return "No requests yet";
}

function ConnectionStatusPanel() {
  const { data: health } = useProxyHealth();
  const feed = useFeedStatus();
  const [test, setTest] = useState<{ state: "idle" | "testing" | "success" | "error"; message: string }>({
    state: "idle",
    message: "",
  });
  const up = health?.upstreams ?? {};
  const reachable = !!health?.reachable;

  const runTest = async () => {
    setTest({ state: "testing", message: "" });
    const result = await testDhanConnection();
    if (result.status === "success") {
      setTest({ state: "success", message: "Dhan accepted the keys" });
      toast.success("Dhan API connection works");
    } else {
      // The API layer's "start it with <command>" hint is for developers; say it in plain words.
      const message = /npm run|not reachable/i.test(result.message ?? "") ? "Proxy not reachable. Run the Option Hub proxy on this computer (see Setup)." : result.message || "Connection failed";
      setTest({ state: "error", message });
      toast.error(`Dhan test failed: ${message}`);
    }
  };

  const rows: Array<{ name: string; icon: JSX.Element; status: Status; detail: string; hint?: string; action?: JSX.Element }> = [
    {
      name: "Local proxy",
      icon: <IconTile icon={Server} tone="indigo" className="h-9 w-9" />,
      status: reachable ? "online" : "offline",
      detail: reachable
        ? `Up ${Math.floor((health?.uptime ?? 0) / 60)} min · ${health?.security?.host ?? "127.0.0.1"}`
        : "Not reachable. Run the Option Hub proxy on this computer (see Setup), then reload.",
      action: reachable ? undefined : (
        <Button asChild size="sm" variant="outline">
          <a href={SETUP_GUIDE_URL} target="_blank" rel="noreferrer">
            Setup<span className="sr-only"> guide (opens in a new tab)</span>
          </a>
        </Button>
      ),
    },
    {
      name: "Dhan API",
      icon: <BrokerLogo broker={{ id: "dhan", logo: "DH" }} className="h-9 w-9 p-1" />,
      status: test.state === "success" ? "online" : test.state === "error" ? "offline" : upstreamStatus(up.dhan),
      detail: test.message || lastSeen(up.dhan),
      hint: up.dhan?.lastError ?? undefined,
      action: (
        <Button size="sm" variant="soft" onClick={runTest} disabled={test.state === "testing" || !reachable}>
          {test.state === "testing" ? <Loader2 className="animate-spin" aria-hidden /> : <PlugZap aria-hidden />}
          {test.state === "testing" ? "Testing" : test.state === "idle" ? "Test keys" : "Test again"}
        </Button>
      ),
    },
    {
      name: "Dhan live feed",
      icon: <IconTile icon={Zap} tone="teal" className="h-9 w-9" />,
      status: feed.dhanConnected ? "online" : feed.disconnectCode ? "offline" : "unknown",
      detail: feed.dhanConnected
        ? `Ticks flowing · ${health?.websocket?.cachedTicks ?? 0} instruments`
        : feed.message || (feed.proxyConnected ? "Proxy connected, waiting for Dhan keys" : "Proxy socket closed"),
    },
    ...(feed.zerodhaConnected || feed.zerodhaMessage
      ? [
          {
            name: "Zerodha index feed",
            icon: <BrokerLogo broker={{ id: "zerodha", logo: "ZE" }} className="h-9 w-9 p-1" />,
            status: (feed.zerodhaConnected ? "online" : "offline") as "online" | "offline",
            detail: feed.zerodhaConnected ? "Index ticks flowing (NIFTY, BANKNIFTY, SENSEX, VIX …). Option chains refresh by polling." : (feed.zerodhaMessage ?? ""),
          },
        ]
      : []),
    {
      name: "NSE India",
      icon: <IconTile icon={Globe} tone="orange" className="h-9 w-9" />,
      status: upstreamStatus(up.nse),
      detail: lastSeen(up.nse),
      hint: up.nse?.lastError ?? undefined,
    },
    {
      name: "Yahoo Finance",
      icon: <IconTile icon={LineChart} tone="purple" className="h-9 w-9" />,
      status: upstreamStatus(up.yahoo),
      detail: lastSeen(up.yahoo),
      hint: up.yahoo?.lastError ?? undefined,
    },
  ];

  const working = rows.filter((s) => s.status === "online").length;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2">
          <IconTile icon={Wifi} tone="blue" size="sm" />
          Data sources
          <Badge variant={working === rows.length ? "bullish" : working > 0 ? "info" : "bearish"} className="ml-auto font-num tabular-nums">
            {working} of {rows.length} working
          </Badge>
        </CardTitle>
        <CardDescription>
          Where your numbers come from right now. Times in IST.
        </CardDescription>
      </CardHeader>
      <CardContent aria-live="polite">
        <ul className="grid gap-2 sm:grid-cols-[repeat(auto-fit,minmax(180px,1fr))]">
          {rows.map((src) => (
            <li key={src.name} className="flex min-w-0 items-center gap-3 rounded-tile border border-border bg-foreground/[0.02] p-3 sm:flex-col sm:items-stretch">
              <div className="flex shrink-0 items-center justify-between gap-2">
                {src.icon}
                <Badge variant={STATUS[src.status].badge} className="hidden sm:inline-flex">
                  {STATUS[src.status].label}
                </Badge>
              </div>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-body font-medium">
                  {src.name}
                  <Badge variant={STATUS[src.status].badge} className="sm:hidden">
                    {STATUS[src.status].label}
                  </Badge>
                </p>
                <p className="mt-0.5 text-body-sm text-muted-foreground" title={src.hint}>
                  {src.detail}
                </p>
              </div>
              {src.action ? <div className="shrink-0 sm:[&>*]:w-full">{src.action}</div> : null}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

// ── Page ──

const TABS = ["connection", "brokers", "data", "tools"] as const;
type TabId = (typeof TABS)[number];
const TAB_LABEL: Record<TabId, string> = { connection: "Connection", brokers: "Brokers", data: "Data", tools: "Other tools" };

function KeySafety() {
  return (
    <Card>
      <CardContent className="flex items-start gap-3 py-4">
        <IconTile icon={ShieldCheck} tone="green" size="sm" />
        <div className="min-w-0 space-y-1.5">
          <h2 className="text-lead">Your keys stay in this browser</h2>
          <p className="text-body-sm text-muted-foreground">
            Mr. Chartist has no server and never receives them. Anyone using this browser profile, or a malicious extension, can read keys
            while they are unlocked, so lock or delete them on shared computers.
          </p>
          <Disclosure section="broker-key-safety" summary="More about key safety">
            <ul className="list-disc space-y-1 pl-4 text-body-sm text-muted-foreground">
              <li>
                When broker data is needed, the keys go to the proxy running on your own machine, which forwards them to that broker over HTTPS.
              </li>
              <li>Only Dhan is verified with a live account. The other {BROKERS.length - 1} brokers cannot place an order from this app.</li>
              <li>
                Your login password, PIN, MPIN and TOTP secret are never saved. Brokers that need them ask each session, and only the session
                token they return is kept.
              </li>
            </ul>
          </Disclosure>
        </div>
      </CardContent>
    </Card>
  );
}

export default function BrokerSettings() {
  useDocumentTitle("Broker settings");
  const { saved, state, locked } = useCredentialState();
  const dhan = BROKERS.find((b) => b.id === "dhan") as BrokerInfo;
  const dhanSaved = saved.find((s) => s.brokerId === "dhan");
  const activeId = (saved.find((b) => b.isActive) ?? saved[0])?.brokerId;

  const [params, setParams] = useSearchParams();
  const asked = params.get("tab") as TabId;
  const tab: TabId = TABS.includes(asked) ? asked : "connection";
  const setTab = (next: string) => setParams(next === "connection" ? {} : { tab: next }, { replace: true });
  // A visited tab stays mounted, so typed keys and a running download survive a look at another tab.
  const [visited, setVisited] = useState<ReadonlySet<TabId>>(() => new Set([tab]));
  useEffect(() => setVisited((v) => (v.has(tab) ? v : new Set(v).add(tab))), [tab]);
  const panel = (id: TabId) => ({ value: id, forceMount: visited.has(id) ? (true as const) : undefined, className: "mt-4 space-y-4 data-[state=inactive]:hidden" });

  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-4 py-1">
      <PageHeader variant="compact" icon={Plug} title="Broker settings" description="Connect your broker, manage saved data and use it in other tools." />

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label="Broker settings sections" className="w-full sm:w-auto">
          {TABS.map((t) => (
            <TabsTrigger key={t} value={t} className="flex-1 px-2 sm:flex-none sm:px-4">
              {TAB_LABEL[t]}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent {...panel("connection")}>
          <section aria-label="Data sources">
            <ConnectionStatusPanel />
          </section>
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <section aria-label="Broker" className="min-w-0">
              <BrokerKeysCard broker={dhan} saved={dhanSaved} isActive={activeId === "dhan"} disabled={locked} />
            </section>
            <div className="min-w-0 space-y-4">
              <StorageCard state={state} locked={locked} />
              <KeySafety />
              <section aria-label="Live trading">
                <LiveTradingToggle />
              </section>
            </div>
          </div>
        </TabsContent>

        <TabsContent {...panel("brokers")}>
          {locked ? (
            <div className="flex flex-wrap items-center gap-3 rounded-tile border border-border bg-card p-3 text-body">
              <Lock className="h-4 w-4 text-muted-foreground" aria-hidden />
              <p className="min-w-0 flex-1">Your saved keys are locked.</p>
              <Button size="sm" onClick={() => setTab("connection")}>
                Go to unlock
              </Button>
            </div>
          ) : null}
          <BrokerDirectory brokers={BROKERS} saved={saved} activeId={activeId} locked={locked} onOpenDhan={() => setTab("connection")} />
        </TabsContent>

        <TabsContent {...panel("data")}>
          <SnapshotRecorderCard />
          <DatabaseManager />
          <ChartDataDownloader />
        </TabsContent>

        <TabsContent {...panel("tools")}>
          <ConnectTools />
        </TabsContent>
      </Tabs>

      <p className="text-body-sm text-muted-foreground">Data for education and research. Not investment advice.</p>
    </div>
  );
}
