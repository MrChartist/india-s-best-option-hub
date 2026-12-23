import { useMemo } from "react";
import { Activity, Layers } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { DerivedBadge, EmptyState, PanelHeader } from "@/components/screener/ScreenerUi";
import { formatDateIST, formatNumberIN } from "@/lib/options";
import type { FuturesMode, Overview } from "@/lib/futures/api";
import { useFuturesScan, useLotSizes } from "@/lib/futures/useFuturesExtras";
import { BuildupScanner } from "./BuildupScanner";
import { TopMovers } from "./TopMovers";

export interface MarketScanProps {
  mode: FuturesMode | null;
  overview: Overview | undefined;
  stocks: readonly string[];
  onSelect: (symbol: string) => void;
}

/** Build-up scanner and top movers across F&O stocks (near-month futures, end of day). */
export function MarketScan({ mode, overview, stocks, onSelect }: MarketScanProps) {
  const stockSet = useMemo(() => new Set(stocks), [stocks]);
  const snapshots = useMemo(() => overview?.snapshots ?? [], [overview]);
  // Near monthly expiry from any stock in the overview (stock futures share one monthly expiry).
  const expiry = useMemo(
    () => snapshots.find((s) => stockSet.has(s.symbol) && s.latest?.contracts[0])?.latest?.contracts[0]?.expiry ?? null,
    [snapshots, stockSet],
  );
  const lots = useLotSizes(mode !== null && mode !== "sample");
  const scan = useFuturesScan({
    mode,
    date: overview?.asOfDate ?? null,
    expiry,
    snapshots,
    stocks: stockSet,
    lots: lots.data,
  });
  const rows = scan.data?.rows ?? [];
  const coverage = scan.data?.coverage;
  const derived =
    mode && mode !== "sample" ? (
      <DerivedBadge title="EOD · derived" hint="Computed in your browser from NSE bhavcopy rows" />
    ) : null;
  const note =
    coverage === "market"
      ? `${formatNumberIN(rows.length)} stock futures, near month, ${scan.data?.date ? formatDateIST(scan.data.date) : ""} against the session before.`
      : coverage === "overview"
        ? `The whole-market file could not be loaded, so this covers only the ${formatNumberIN(rows.length)} stocks in the overview.`
        : coverage === "sample"
          ? `Covers ${formatNumberIN(rows.length)} F&O stocks.`
          : null;

  return (
    <section aria-labelledby="fut-scan-h" className="space-y-4">
      <h2 id="fut-scan-h" className="font-display text-title">
        F&amp;O stocks scan
      </h2>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card className="min-w-0 overflow-hidden">
          <PanelHeader
            title="Build-up scanner"
            icon={<Layers className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
            help="Near-month stock futures. Price up with OI up is long build-up; price down with OI up is short build-up; price up with OI down is short covering; price down with OI down is long unwinding. Moves inside ±0.05% count as neutral."
          >
            {derived}
          </PanelHeader>
          {scan.isLoading || !mode ? (
            <div className="space-y-2 p-4" role="status" aria-busy="true" aria-label="Loading scanner">
              {[0, 1, 2, 3, 4].map((n) => (
                <Skeleton key={n} className="h-8 w-full" />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <EmptyState title="Nothing to scan yet" body="Start the local proxy and refresh to load the NSE F&O bhavcopy." />
          ) : (
            <>
              <BuildupScanner rows={rows} onSelect={onSelect} />
              {note ? <p className="px-4 pb-3 text-body-sm text-muted-foreground">{note}</p> : null}
            </>
          )}
        </Card>
        <div className="grid min-w-0 content-start gap-4 sm:grid-cols-2 xl:grid-cols-1">
          <Card className="min-w-0">
            <PanelHeader
              title="Top movers by OI change"
              icon={<Activity className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
              help="Near-month futures OI change against the previous session, percent."
            />
            {scan.isLoading || !mode ? (
              <Skeleton className="m-4 h-40" />
            ) : (
              <TopMovers rows={rows} metric="oiChgPct" title="Top movers by OI change" onSelect={onSelect} />
            )}
          </Card>
          <Card className="min-w-0">
            <PanelHeader
              title="Top movers by price change"
              icon={<Activity className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
              help="Near-month futures price change against the previous session, percent."
            />
            {scan.isLoading || !mode ? (
              <Skeleton className="m-4 h-40" />
            ) : (
              <TopMovers rows={rows} metric="priceChgPct" title="Top movers by price change" onSelect={onSelect} />
            )}
          </Card>
        </div>
      </div>
    </section>
  );
}
