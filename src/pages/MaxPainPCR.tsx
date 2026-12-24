import { useCallback, useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, ArrowUpRight, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { SymbolSearch } from "@/components/option-chain/SymbolSearch";
import { SourceBadge } from "@/components/option-chain/SourceBadge";
import { resolveFnoSymbol } from "@/components/option-chain/symbols";
import { UnknownSymbolNotice } from "@/components/option-chain/UnknownSymbolNotice";
import { BlockSkeleton, LazyBlock, PageBar } from "@/components/oi/kit";
import { usePhone } from "@/components/oi/usePhone";
import { ExpiryPills } from "@/components/oi/shared";
import { PageSampleContext } from "@/components/oi/pageSample";
import { EDU_NOTE } from "@/components/oi/format";
import { MaxPainCurve } from "@/components/oi/MaxPainCurve";
import { MaxPainTable, type ExpiryRow } from "@/components/oi/MaxPainTable";
import { PCRSuite } from "@/components/oi/PCRSuite";
import { useChainMulti, useExpiryList, useLiveOptionChain } from "@/hooks/useMarketData";
import { useSnapshotRecorder } from "@/hooks/useSnapshotRecorder";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { formatDateIST, getMarketParams, normalizeExpiry } from "@/lib/options";
import { expirySummary } from "@/lib/oiUtils";
import type { OptionData } from "@/lib/mockData";
import { lazyWithRetry } from "@/lib/lazyWithRetry";

const PcrCharts = lazyWithRetry(() => import("@/components/oi/PCRHistory"));

/**
 * Max pain & PCR: payout curve and max pain across expiries (distance in points, % and expected-move
 * multiples), the PCR family per expiry, intraday PCR vs spot from recorded snapshots, and 60-day
 * end-of-day history with percentile bands.
 */
export default function MaxPainPCR() {
  const [params, setParams] = useSearchParams();
  // A symbol with no F&O contracts falls back to NIFTY (with a notice) instead of a fake chain.
  const { symbol, unknown: unknownSymbol } = resolveFnoSymbol(params.get("symbol"));
  const expiryParam = normalizeExpiry(params.get("expiry") || "");
  // The table and PCR suite load the next 3 expiries by default; ?scope=all loads all (up to 8),
  // which costs the proxy one Dhan request per expiry on a 1-per-3-s queue.
  const scope: "next3" | "all" = params.get("scope") === "all" ? "all" : "next3";
  const phone = usePhone();
  useDocumentTitle(`Max pain & PCR · ${symbol}`);

  const setParam = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(params);
      for (const [k, v] of Object.entries(patch)) {
        if (v) next.set(k, v);
        else next.delete(k);
      }
      setParams(next, { replace: true });
    },
    [params, setParams],
  );

  const { data: expiryData } = useExpiryList(symbol);
  const live = useLiveOptionChain(symbol, expiryParam || undefined);
  const multi = useChainMulti(symbol, scope);
  const missing = multi.data?.missing ?? [];

  const expiries = useMemo(() => {
    const list = expiryData?.expiries?.length ? expiryData.expiries : live.data?.expiries ?? [];
    return list.filter((e) => !!e.value).map((e) => ({ ...e, value: normalizeExpiry(e.value) || e.value }));
  }, [expiryData, live.data?.expiries]);

  const expiry = expiryParam || live.data?.expiry || expiries[0]?.value || "";
  const chain = useMemo(() => live.data?.chain ?? [], [live.data]);
  const spot = live.data?.spotPrice ?? multi.data?.spot ?? 0;
  const lotSize = live.data?.lotSize ?? 0;
  const liveSample = live.data?.source === "sample";

  useSnapshotRecorder(expiry ? [{ symbol, expiry }] : []);

  const rows = useMemo((): ExpiryRow[] => {
    const { r } = getMarketParams();
    const now = new Date();
    const byExpiry = new Map<string, { chain: OptionData[]; sample: boolean }>();
    for (const e of multi.data?.expiries ?? []) {
      const key = normalizeExpiry(e.expiry) || e.expiry;
      if (key && e.chain.length > 0) byExpiry.set(key, { chain: e.chain, sample: multi.data?.source === "sample" });
    }
    // The selected expiry uses the faster single-expiry feed.
    if (expiry && chain.length > 0) byExpiry.set(expiry, { chain, sample: liveSample });
    return [...byExpiry.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([exp, v]) => ({ ...expirySummary(v.chain, spot, exp, { now, r }), sample: v.sample }));
  }, [multi.data, expiry, chain, liveSample, spot]);

  const current = rows.find((r) => r.expiry === expiry);
  const loading = live.isLoading && !live.data;
  const selectExpiry = (v: string) => setParam({ expiry: v });

  const refresh = () => {
    void live.refetch();
    void multi.refetch();
  };
  const refreshIcon = live.isFetching ? <Loader2 className="animate-spin" /> : <RefreshCw />;
  const oiTo = `/oi-analysis?symbol=${encodeURIComponent(symbol)}${expiry ? `&expiry=${expiry}` : ""}`;
  const pills = <ExpiryPills expiries={expiries} value={expiry} onChange={selectExpiry} className="flex-1" />;
  const scopeToggle = (
    <ToggleGroup type="single" value={scope} onValueChange={(v) => v && setParam({ scope: v === "all" ? "all" : null })} aria-label="Expiries in the table">
      <ToggleGroupItem value="next3" aria-label="Next 3 expiries">
        Next 3
      </ToggleGroupItem>
      <ToggleGroupItem value="all" aria-label="All expiries">
        All
      </ToggleGroupItem>
    </ToggleGroup>
  );

  const drift = (
    <LazyBlock label="max pain history" className="h-[250px]">
      <PcrCharts part="drift" symbol={symbol} expiry={expiry} spot={spot} currentPcr={0} />
    </LazyBlock>
  );

  return (
    <PageSampleContext.Provider value={liveSample}>
      <div className="space-y-3 sm:space-y-4">
        <PageBar
          title="Max pain & PCR"
          about={<p>Where option writers lose least at expiry, and how puts stack up against calls. Everything is computed in your browser from the option chain.</p>}
          lead={
            <>
              <div className="shrink-0 max-sm:[&>button]:h-11 max-sm:[&>button]:w-full max-sm:[&>button]:rounded-pill max-sm:[&>button]:px-4">
                <SymbolSearch value={symbol} onSelect={(v) => setParam({ symbol: v, expiry: null })} />
              </div>
              {phone ? null : pills}
            </>
          }
          actions={
            <>
              <Button variant="outline" size="icon" onClick={refresh} disabled={live.isFetching} aria-label="Refresh data">
                {refreshIcon}
              </Button>
              <Button asChild variant="outline" className="gap-1">
                <Link to={oiTo}>
                  OI analysis <ArrowUpRight />
                </Link>
              </Button>
            </>
          }
          options={(close) => (
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" className="h-11 gap-1.5" onClick={() => { refresh(); close(); }} disabled={live.isFetching}>
                {refreshIcon} Refresh
              </Button>
              <Button asChild variant="outline" className="h-11 gap-1">
                <Link to={oiTo}>
                  OI analysis <ArrowUpRight />
                </Link>
              </Button>
            </div>
          )}
        />
        {unknownSymbol ? <UnknownSymbolNotice symbol={unknownSymbol} /> : null}
        {phone ? <div className="min-h-[52px]">{pills}</div> : null}

        {live.isError && !live.data && (
          <p className="flex items-center gap-2 rounded-tile border border-bearish/40 px-4 py-3 text-body text-bearish" role="alert">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" /> Could not load the option chain. Try refresh.
          </p>
        )}

        {loading ? (
          <>
            <BlockSkeleton className="h-[520px] rounded-[20px] sm:h-[600px]" label={`Loading ${symbol} option chain`} />
            <BlockSkeleton className="h-[330px]" label="Loading expiries" />
          </>
        ) : (
          <>
            <MaxPainCurve
              key={`${symbol}-${expiry}`}
              symbol={symbol}
              chain={chain}
              spot={spot}
              expiry={expiry}
              lotSize={lotSize}
              summary={current}
              badges={live.data ? <SourceBadge source={live.data.source} asOf={live.data.asOf} stale={live.data.stale} isLive={live.data.isLive} reason={live.data.reason} /> : null}
            />
            <div className="grid items-start gap-3 sm:gap-4 xl:grid-cols-2">
              <div className="space-y-3 sm:space-y-4">
              <MaxPainTable
                rows={rows}
                spot={spot}
                selected={expiry}
                onSelect={selectExpiry}
                loading={multi.isLoading}
                right={scopeToggle}
                note={
                  missing.length > 0 ? (
                    <span className="flex items-start gap-1.5 text-warning" role="status">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                      {`${missing.length === 1 ? "1 expiry" : `${missing.length} expiries`} not loaded this time (${missing.map((e) => formatDateIST(e)).join(", ")}); retrying on the next refresh.`}
                    </span>
                  ) : undefined
                }
              />
              {phone ? null : drift}
              </div>
              <PCRSuite rows={rows} selected={expiry} onSelect={selectExpiry} />
            </div>
            <LazyBlock label="PCR charts" className="h-[880px]">
              <PcrCharts part="pcr" symbol={symbol} expiry={expiry} spot={spot} currentPcr={current?.pcr.pcrOI ?? 0} sample={liveSample} />
            </LazyBlock>
            {phone ? drift : null}
          </>
        )}

        <p className="px-1 text-body-sm text-muted-foreground">
          {EDU_NOTE} Max pain, expected move and PCR are computed in your browser from the option chain; intraday and daily history exist only for the time this terminal was open.
        </p>
      </div>
    </PageSampleContext.Provider>
  );
}
