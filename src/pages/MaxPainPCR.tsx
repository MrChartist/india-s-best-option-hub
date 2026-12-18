import { useCallback, useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, ArrowUpRight, Layers, Loader2, RefreshCw, Target } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { PageHeader } from "@/components/PageHeader";
import { SymbolSearch } from "@/components/option-chain/SymbolSearch";
import { SourceBadge } from "@/components/option-chain/SourceBadge";
import { resolveFnoSymbol } from "@/components/option-chain/symbols";
import { UnknownSymbolNotice } from "@/components/option-chain/UnknownSymbolNotice";
import { ExpiryPills } from "@/components/oi/shared";
import { PageSampleContext } from "@/components/oi/pageSample";
import { EDU_NOTE, fmtStrike } from "@/components/oi/format";
import { MaxPainCurve } from "@/components/oi/MaxPainCurve";
import { MaxPainTable, type ExpiryRow } from "@/components/oi/MaxPainTable";
import { PCRSuite } from "@/components/oi/PCRSuite";
import { IntradayPCR, MaxPainDrift, PCRHistory } from "@/components/oi/PCRHistory";
import { useChainMulti, useExpiryList, useLiveOptionChain } from "@/hooks/useMarketData";
import { useSnapshotRecorder } from "@/hooks/useSnapshotRecorder";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { formatDateIST, formatNumberIN, getMarketParams, normalizeExpiry } from "@/lib/options";
import { expirySummary } from "@/lib/oiUtils";
import type { OptionData } from "@/lib/mockData";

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

  return (
    <PageSampleContext.Provider value={liveSample}>
    <div className="space-y-4">
      <PageHeader
        variant="compact"
        icon={Target}
        title="Max pain & PCR"
        description="Where option writers lose least at expiry, and how puts stack up against calls."
        source={
          <>
            {live.data && <SourceBadge source={live.data.source} asOf={live.data.asOf} stale={live.data.stale} isLive={live.data.isLive} reason={live.data.reason} />}
            {spot > 0 && (
              <span className="font-num text-body-sm tabular-nums text-muted-foreground">
                Spot <span className="font-semibold text-foreground">{formatNumberIN(spot, 2)}</span>
                {current?.maxPain ? (
                  <>
                    {" "}· Max pain <span className="font-semibold text-warning">{fmtStrike(current.maxPain)}</span>
                  </>
                ) : null}
              </span>
            )}
          </>
        }
        actions={
          <>
            <SymbolSearch value={symbol} onSelect={(v) => setParam({ symbol: v, expiry: null })} />
            <Button
              variant="outline"
              className="gap-1.5"
              onClick={() => {
                void live.refetch();
                void multi.refetch();
              }}
              disabled={live.isFetching}
              aria-label="Refresh data"
            >
              {live.isFetching ? <Loader2 className="animate-spin" /> : <RefreshCw />}
              Refresh
            </Button>
            <Button asChild variant="ghost" className="gap-1">
              <Link to={`/oi-analysis?symbol=${encodeURIComponent(symbol)}${expiry ? `&expiry=${expiry}` : ""}`}>
                OI analysis <ArrowUpRight />
              </Link>
            </Button>
          </>
        }
      />
      {unknownSymbol ? <UnknownSymbolNotice symbol={unknownSymbol} /> : null}
      <ExpiryPills expiries={expiries} value={expiry} onChange={selectExpiry} />

      {live.isError && !live.data && (
        <Card>
          <CardContent className="flex items-center gap-2 py-4 text-body text-bearish" role="alert">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" /> Could not load the option chain. Try refresh.
          </CardContent>
        </Card>
      )}

      {loading ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-12 text-body text-muted-foreground" role="status">
            <Loader2 className="h-6 w-6 animate-spin text-primary-ink" /> Loading {symbol} option chain…
          </CardContent>
        </Card>
      ) : (
        <>
          <MaxPainCurve symbol={symbol} chain={chain} spot={spot} expiry={expiry} lotSize={lotSize} sample={liveSample} />
          <div className="flex flex-wrap items-center gap-2">
            <ToggleGroup
              type="single"
              value={scope}
              onValueChange={(v) => v && setParam({ scope: v === "all" ? "all" : null })}
              aria-label="Expiries in the table"
            >
              <ToggleGroupItem value="next3">Next 3 expiries</ToggleGroupItem>
              <ToggleGroupItem value="all">
                <Layers aria-hidden />
                All expiries
              </ToggleGroupItem>
            </ToggleGroup>
            {missing.length > 0 && (
              <span className="flex items-center gap-1.5 text-body-sm text-warning" role="status">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
                {missing.length === 1 ? "1 expiry" : `${missing.length} expiries`} not loaded this time ({missing.map((e) => formatDateIST(e)).join(", ")}); retrying on the next refresh.
              </span>
            )}
          </div>
          <div className="grid items-start gap-4 xl:grid-cols-2">
            <MaxPainTable rows={rows} spot={spot} selected={expiry} onSelect={selectExpiry} loading={multi.isLoading} />
            <PCRSuite rows={rows} selected={expiry} onSelect={selectExpiry} />
          </div>
          <IntradayPCR symbol={symbol} expiry={expiry} spot={spot} />
          <div className="grid items-start gap-4 xl:grid-cols-2">
            <PCRHistory symbol={symbol} currentPcr={current?.pcr.pcrOI ?? 0} sample={liveSample} />
            <MaxPainDrift symbol={symbol} />
          </div>
        </>
      )}

      <p className="hairline-t pt-3 text-body-sm text-muted-foreground">
        {EDU_NOTE} Max pain, expected move and PCR are computed in your browser from the option chain; intraday and daily history exist only for the time this terminal was open.
      </p>
    </div>
    </PageSampleContext.Provider>
  );
}
