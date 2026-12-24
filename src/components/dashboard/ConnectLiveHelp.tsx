/**
 * "How to connect live data": a small sheet of plain steps (no terminal commands) with a link to
 * the setup guide and a "Check again" probe. Used by the data banner, the dashboard's "Needs live
 * data" strip and Watchlist.
 */
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ExternalLink, KeyRound, PlugZap, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { probeProxy } from "@/lib/api/proxyClient";
import { SETUP_GUIDE_URL } from "@/lib/marketData/setupHelp";
import { cn } from "@/lib/utils";

const STEPS = [
  "Open the Option Hub desktop app, or start the helper yourself.",
  "Add your Dhan keys for second-by-second prices. This is optional.",
];

export function ConnectLiveHelp({
  onRecovered,
  trigger,
  align = "end",
}: {
  onRecovered?: () => void;
  trigger?: ReactNode;
  align?: "start" | "end";
}) {
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<"" | "ok" | "failed">("");
  const check = async () => {
    setChecking(true);
    setResult("");
    const ok = await probeProxy({ force: true }).catch(() => false);
    setChecking(false);
    setResult(ok ? "ok" : "failed");
    if (ok) onRecovered?.();
  };
  return (
    <Popover>
      <PopoverTrigger asChild>
        {trigger ?? (
          <Button type="button" variant="outline" className="shrink-0">
            <PlugZap className="!size-3.5" aria-hidden="true" />
            How to connect live data
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent align={align} className="w-[340px] space-y-3 p-4 text-[14px] leading-5">
        <div className="space-y-1">
          <p className="text-[17px] font-semibold leading-6">Get live prices</p>
          <p className="text-muted-foreground">You are seeing sample prices because Option Hub&apos;s helper is not running on this computer.</p>
        </div>
        <ol className="space-y-2.5">
          {STEPS.map((step, i) => (
            <li key={step} className="flex gap-2.5">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary text-[13px] font-semibold text-primary-foreground" aria-hidden="true">{i + 1}</span>
              <span className="pt-0.5">{step}</span>
            </li>
          ))}
        </ol>
        <div className="grid grid-cols-2 gap-2 [&>a]:min-w-0 [@media(pointer:coarse)]:[&>*]:h-11">
          <Button asChild variant="outline">
            <a href={SETUP_GUIDE_URL} target="_blank" rel="noreferrer">
              <ExternalLink className="!size-4" aria-hidden="true" /> Setup guide
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </Button>
          <Button asChild variant="outline">
            <Link to="/broker-settings">
              <KeyRound className="!size-4" aria-hidden="true" /> Broker settings
            </Link>
          </Button>
          <Button type="button" className="col-span-2" onClick={() => void check()} disabled={checking}>
            <RefreshCw className={cn("!size-4", checking && "motion-safe:animate-spin")} aria-hidden="true" />
            {checking ? "Checking…" : "Check again now"}
          </Button>
        </div>
        <p role="status" aria-live="polite" className={cn("empty:hidden", result === "ok" ? "text-bullish" : "text-bearish")}>
          {result === "ok" ? "Connected. Loading live data…" : result === "failed" ? "Still offline." : ""}
        </p>
      </PopoverContent>
    </Popover>
  );
}
