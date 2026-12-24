import { Database, FlaskConical, Radio, Clock } from "lucide-react";
import { useAppSample } from "@/lib/marketData/useAppSample";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatTimeIST } from "@/lib/options";
import { formatPollInterval } from "@/lib/ticks/policy";

/** How a live chain stays current: WebSocket ticks for the visible strikes, or REST polling. */
export type ChainFeedMode = { mode: "ticks"; instruments?: number } | { mode: "poll"; pollMs: number };

export interface SourceBadgeProps {
  source: string;
  asOf?: number;
  stale?: boolean;
  isLive?: boolean;
  reason?: string;
  /** Live chains only: ticks or polling ("Live · ticks", "Live · 3 s poll"). */
  feed?: ChainFeedMode;
  /** The first response has not arrived yet: say "Loading", not "Last saved · Offline". */
  loading?: boolean;
}

const SOURCE_NAME: Record<string, string> = { dhan: "Dhan", nse: "NSE", bse: "BSE", yahoo: "Yahoo", cache: "Cache", sample: "Sample", database: "Local DB", none: "Offline" };

/** Where the chain came from, how fresh it is and why. Sample data is always labelled. */
export function SourceBadge({ source, asOf, stale, isLive, reason, feed, loading }: SourceBadgeProps) {
  const appSample = useAppSample();
  if (appSample && source === "sample") return null;
  if (loading && (source === "none" || !source)) {
    return (
      <Badge variant="neutral" aria-live="polite">
        <Clock aria-hidden="true" />
        Loading
      </Badge>
    );
  }
  const name = SOURCE_NAME[source] ?? source.toUpperCase();
  const isSample = source === "sample";
  const variant = isSample ? "warning" : isLive && !stale ? "bullish" : stale ? "neutral" : "info";
  const Icon = isSample ? FlaskConical : isLive && !stale ? Radio : stale ? Clock : Database;
  const live = !isSample && !!isLive && !stale;
  const pollText = feed?.mode === "poll" ? formatPollInterval(feed.pollMs) : "";
  const liveText = feed?.mode === "ticks" ? "Live · ticks" : pollText ? `Live · ${pollText} poll` : `Live · ${name}`;
  const text = isSample ? "Sample data" : live ? liveText : stale ? `Last saved · ${name}` : `Delayed · ${name}`;
  const feedDetail =
    live && feed?.mode === "ticks"
      ? `${name} chain, with live ticks for ${feed.instruments ? `${feed.instruments} contracts` : "the strikes"} around ATM. The full chain refreshes every 15 s.`
      : live && pollText
        ? `${name} chain, refreshed every ${pollText}. Live ticks take over when the Dhan feed is connected.`
        : null;
  return (
    <Tooltip>
      <TooltipTrigger asChild openOnTap>
        <span tabIndex={0} className="inline-flex cursor-default rounded-chip focus-visible:shadow-focus focus-visible:outline-none">
          <Badge variant={variant}>
            <Icon aria-hidden="true" />
            {text}
          </Badge>
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-[260px]">
        <p className="font-semibold">{text}</p>
        {asOf ? <p className="text-muted-foreground">As of {formatTimeIST(asOf, { seconds: true })}</p> : null}
        {feedDetail ? <p className="mt-1 text-muted-foreground">{feedDetail}</p> : null}
        {reason ? <p className="mt-1 text-muted-foreground">{reason}</p> : null}
        {isSample && <p className="mt-1 text-muted-foreground">Generated with Black-76 for illustration. Not market data.</p>}
      </TooltipContent>
    </Tooltip>
  );
}
