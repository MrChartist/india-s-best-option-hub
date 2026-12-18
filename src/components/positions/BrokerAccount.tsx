/**
 * The "Broker (Dhan)" account on Positions: read-only rows read through useBrokerPortfolio.
 *
 * Nothing here writes to positionStore or places, modifies or cancels anything. Every broker figure
 * carries "Broker · as of hh:mm:ss"; values Dhan does not report show "—" and are never estimated.
 */
import { SETUP_GUIDE_URL } from "@/lib/marketData/setupHelp";
import { Link } from "react-router-dom";
import { AlertTriangle, Landmark, Lock, PlugZap, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { BrokerPortfolioStatus } from "@/hooks/useBrokerPortfolio";
import { brokerAsOfLabel, type BrokerFunds, type BrokerReading, type TrackerMapping } from "@/lib/brokerPortfolio";
import { DASH, dteLabel, formatDateIST, formatNumberIN, formatStrike } from "@/lib/options";
import { cn } from "@/lib/utils";
import { brokerMoney } from "./brokerRows";
import { signedClass, signedINR } from "./helpers";
import type { PositionRow } from "./PositionsTable";
import { EmptyState, SourceBadge, Stat, STAT_GROUP } from "./ui";

const SKELETONS = ["s1", "s2", "s3"];

/** Read-only notice with the as-of label and a manual refresh. */
export function BrokerStatusNote({ asOf, count, onRefresh, refreshing }: { asOf: number | null | undefined; count: number; onRefresh: () => void; refreshing?: boolean }) {
  return (
    <div role="status" className="flex flex-col gap-2 rounded-tile border border-info/30 bg-wash-info px-3 py-2 text-body-sm text-foreground sm:flex-row sm:items-center sm:justify-between">
      <span className="flex items-start gap-2">
        <Lock className="mt-0.5 h-4 w-4 shrink-0 text-info" aria-hidden="true" />
        <span>
          Your Dhan account ({count} open option position{count === 1 ? "" : "s"}), read-only. Exits and orders go through Dhan or 1Cliq.{" "}
          <span className="whitespace-nowrap font-num tabular-nums text-muted-foreground" data-testid="broker-asof">
            {brokerAsOfLabel(asOf)}
          </span>
        </span>
      </span>
      <Button size="sm" variant="outline" className="h-11 shrink-0 self-start sm:h-8 sm:self-auto" onClick={onRefresh} disabled={refreshing} aria-label="Refresh broker positions and funds">
        <RefreshCw aria-hidden="true" className={cn(refreshing && "animate-spin")} /> Refresh
      </Button>
    </div>
  );
}

/** Available and used margin, straight from Dhan's fund limits. */
export function BrokerFundsStrip({ funds }: { funds: BrokerReading<BrokerFunds> | null }) {
  const asOf = brokerAsOfLabel(funds?.asOf);
  return (
    <div className={cn(STAT_GROUP, "grid-cols-2")} aria-label="Broker funds" role="group">
      <Stat label="Available" value={brokerMoney(funds?.data.available)} sub={asOf} help="Available balance as Dhan reports it. Not estimated." />
      <Stat label="Used" value={brokerMoney(funds?.data.used)} sub={asOf} help="Utilised margin as Dhan reports it. Not estimated." />
    </div>
  );
}

/** Open broker positions this view cannot show (futures, equity, unknown lot size). */
export function BrokerSkippedNote({ skipped }: { skipped: TrackerMapping["skipped"] }) {
  if (!skipped.length) return null;
  return (
    <div role="note" className="flex items-start gap-2 rounded-tile border border-separator bg-card px-3 py-2 text-body-sm text-muted-foreground">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
      <span>
        {skipped.length} broker position{skipped.length === 1 ? " is" : "s are"} not shown here:{" "}
        {skipped.map((s, i) => (
          <span key={`${s.tradingSymbol}-${i}`}>
            {i ? "; " : ""}
            <span className="font-semibold text-foreground">{s.tradingSymbol || "Unknown"}</span> ({s.reason.charAt(0).toLowerCase() + s.reason.slice(1)})
          </span>
        ))}
        . See them in Dhan.
      </span>
    </div>
  );
}

/** Calm states for the broker view when there are no rows to show. */
export function BrokerEmptyState({ status, error, onRefresh }: { status: BrokerPortfolioStatus; error: string | null; onRefresh: () => void }) {
  if (status === "loading") {
    return (
      <div className="space-y-2" aria-busy="true" aria-label="Loading broker positions">
        {SKELETONS.map((k) => (
          <Skeleton key={k} className="h-12 rounded-tile" />
        ))}
      </div>
    );
  }
  if (status === "no-credentials") {
    return (
      <EmptyState icon={<PlugZap aria-hidden="true" />} title="Connect Dhan to see your broker positions">
        <p>Add your Dhan client ID and access token in Broker settings. Your positions and funds then appear here, read-only.</p>
        <Button asChild size="sm" className="mt-3">
          <Link to="/broker-settings">Open Broker settings</Link>
        </Button>
      </EmptyState>
    );
  }
  if (status === "reads-off") {
    return (
      <EmptyState icon={<Landmark aria-hidden="true" />} title="Account reads are switched off on this computer">
        <p>The proxy this app is using keeps broker account reads off by default, so your Dhan positions and funds are not read. Nothing is estimated.</p>
        <Button asChild size="sm" variant="outline" className="mt-3">
          <a href={SETUP_GUIDE_URL} target="_blank" rel="noreferrer">How to turn them on</a>
        </Button>
      </EmptyState>
    );
  }
  if (status === "unavailable") {
    return (
      <EmptyState icon={<Landmark aria-hidden="true" />} title="Broker data is not available">
        <p>The app is running on sample data, so it does not read your broker account. Switch to live data to see your Dhan positions here.</p>
      </EmptyState>
    );
  }
  if (status === "error") {
    return (
      <EmptyState icon={<AlertTriangle aria-hidden="true" />} title="Could not read your Dhan positions">
        <p>{error ? "Dhan did not answer just now." : "Something went wrong reading Dhan."} Nothing is estimated in the meantime.</p>
        <Button size="sm" variant="outline" className="mt-3" onClick={onRefresh}>
          <RefreshCw aria-hidden="true" /> Try again
        </Button>
      </EmptyState>
    );
  }
  return (
    <EmptyState icon={<Landmark aria-hidden="true" />} title="No open option positions at Dhan">
      <p>When you hold option positions in your Dhan account, their Greeks, scenarios and payoff appear here.</p>
    </EmptyState>
  );
}

/** Phone cards for broker rows (below 640 px), in place of the wide table. */
export function BrokerPositionCards({ rows }: { rows: PositionRow[] }) {
  return (
    <ul className="divide-y divide-separator" aria-label="Broker positions">
      {rows.map(({ p, live: l, quoteSource, quoteAsOf }) => (
        <li key={p.id} className="space-y-2 px-3 py-3">
          <div className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1.5 font-semibold">
              <span className="truncate">
                {p.symbol} {formatStrike(p.strike)}
              </span>
              <Badge variant={p.type === "CE" ? "bearish" : "bullish"}>{p.type}</Badge>
              <Lock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="sr-only">Read-only broker position</span>
            </span>
            <Badge variant={p.action === "BUY" ? "bullish" : "bearish"}>{p.action}</Badge>
          </div>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-body-sm">
            <dt className="text-muted-foreground">Lots</dt>
            <dd className="text-right font-num tabular-nums">
              {p.lots}
              <span className="ml-1 text-micro text-muted-foreground">×{p.lotSize}</span>
            </dd>
            <dt className="text-muted-foreground">Expiry</dt>
            <dd className="text-right">{l.expiryIso ? `${formatDateIST(l.expiryIso)} · ${l.expired ? "expired" : dteLabel(l.expiryIso)}` : DASH}</dd>
            <dt className="text-muted-foreground">Avg / CMP</dt>
            <dd className="flex items-center justify-end gap-1 font-num tabular-nums">
              {formatNumberIN(p.entryPrice, 2)} / {formatNumberIN(p.currentPrice, 2)}
              <SourceBadge source={quoteSource} asOf={quoteAsOf} />
            </dd>
            <dt className="text-muted-foreground">Δ lots</dt>
            <dd className={cn("text-right font-num tabular-nums", signedClass(l.deltaLots))}>{Number.isFinite(l.deltaLots) ? formatNumberIN(l.deltaLots, 2) : DASH}</dd>
            <dt className="text-muted-foreground">Net P&L</dt>
            <dd className={cn("text-right font-num font-semibold tabular-nums", signedClass(l.netPnl))}>{signedINR(l.netPnl)}</dd>
          </dl>
          <p className="font-num text-micro tabular-nums text-muted-foreground">{brokerAsOfLabel(quoteAsOf)}</p>
        </li>
      ))}
    </ul>
  );
}
