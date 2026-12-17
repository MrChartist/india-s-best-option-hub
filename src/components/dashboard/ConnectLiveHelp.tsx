/**
 * "How to connect live data": a small sheet of plain steps (no terminal commands) with a link to
 * the setup guide and a "Check again" probe. Used by the data banner, the dashboard's "Needs live
 * data" strip and Watchlist.
 */
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ExternalLink, PlugZap, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { probeProxy } from "@/lib/api/proxyClient";
import { SETUP_GUIDE_URL } from "@/lib/marketData/setupHelp";
import { cn } from "@/lib/utils";

const LINK =
  "font-medium text-primary-ink underline-offset-2 hover:underline focus-visible:shadow-focus focus-visible:outline-none";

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
      <PopoverContent align={align} className="w-80 max-w-[calc(100vw-2rem)] space-y-3 p-3.5 text-body-sm">
        <div className="space-y-1">
          <p className="font-semibold text-foreground">Connect live NSE data</p>
          <p className="leading-relaxed text-muted-foreground">
            Live prices come through the Option Hub proxy, a small helper that runs on your own computer. It is not
            answering, so pages show sample data.
          </p>
        </div>
        <ul className="list-disc space-y-1 pl-4 leading-relaxed text-muted-foreground">
          <li>Open the Option Hub desktop app. It runs the proxy for you.</li>
          <li>
            Or run the Option Hub proxy on this computer. The{" "}
            <a href={SETUP_GUIDE_URL} target="_blank" rel="noreferrer" className={LINK}>
              setup guide
              <ExternalLink className="ml-0.5 inline h-3 w-3 align-[-1px]" aria-hidden="true" />
              <span className="sr-only"> (opens in a new tab)</span>
            </a>{" "}
            has the steps.
          </li>
        </ul>
        <p className="leading-relaxed text-muted-foreground">
          For real-time ticks, add broker keys in{" "}
          <Link to="/broker-settings" className={LINK}>
            Broker settings
          </Link>
          .
        </p>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" onClick={() => void check()} disabled={checking}>
            <RefreshCw className={cn("!size-3.5", checking && "motion-safe:animate-spin")} aria-hidden="true" />
            {checking ? "Checking…" : "Check again now"}
          </Button>
          <span role="status" aria-live="polite" className={result === "ok" ? "text-bullish" : "text-muted-foreground"}>
            {result === "ok" ? "Connected. Loading live data…" : result === "failed" ? "Still offline." : ""}
          </span>
        </div>
      </PopoverContent>
    </Popover>
  );
}
