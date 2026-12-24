import { lazy, useCallback, useEffect, useMemo, useRef } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, ArrowUpRight, Loader2, MapPin, RefreshCw, WifiOff, X } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { SupportResistance } from "@/components/SupportResistance";
import { SymbolSearch } from "@/components/option-chain/SymbolSearch";
import { SourceBadge } from "@/components/option-chain/SourceBadge";
import { resolveFnoSymbol } from "@/components/option-chain/symbols";
import { UnknownSymbolNotice } from "@/components/option-chain/UnknownSymbolNotice";
import { AtmZone } from "@/components/oi/AtmZone";
import { BlockSkeleton, TabRow, HeroStat, LazyBlock, PageBar } from "@/components/oi/kit";
import { emMethodTag } from "@/components/oi/emMethod";
import { OI_TABS, readOiTab } from "@/components/oi/oiTabs";
import { OiHero } from "@/components/oi/OiHero";
import { usePhone } from "@/components/oi/usePhone";
import { EmptyState, ExpiryPills } from "@/components/oi/shared";
import { PageSampleContext } from "@/components/oi/pageSample";
import { EDU_NOTE, fmtOI, fmtOIChange, fmtRatio, fmtStrike } from "@/components/oi/format";
import { useExpiryList, useLiveOptionChain } from "@/hooks/useMarketData";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { inferOiUnit } from "@/lib/gexData";
import { lazyWithRetry } from "@/lib/lazyWithRetry";
import { findATMStrike, getMarketParams, normalizeExpiry } from "@/lib/options";
import { BUILDUP_LABEL, buildupCode, calculatePCR, dominantBuildup, expirySummary, getMaxPain, pcrSignal } from "@/lib/oiUtils";

const OiTabPanel = lazyWithRetry(() => import("@/components/oi/OiTabPanel"));
const IntradayOi = lazyWithRetry(() => import("@/components/oi/IntradayOi"));
const IVPercentileGauge = lazy(() => import("@/components/IVPercentileGauge").then((m) => ({ default: m.IVPercentileGauge })));

const SHORTCUTS = [
  ["Refresh data", "R"],
  ["Previous expiry", "["],
  ["Next expiry", "]"],
] as const;

function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || ["combobox", "slider"].includes(t.getAttribute("role") ?? "");
}

const code = (b: Parameters<typeof buildupCode>[0]) => buildupCode(b) ?? "—";

export default function OIAnalysis() {
  const [params, setParams] = useSearchParams();
  // A symbol with no F&O contracts falls back to NIFTY (with a notice) instead of a fake chain.
  const { symbol, unknown: unknownSymbol } = resolveFnoSymbol(params.get("symbol"));
  const expiryParam = normalizeExpiry(params.get("expiry") || "");
  const strikeParam = Number(params.get("strike"));
  const tab = readOiTab(params.get("tab"));
  const phone = usePhone();
  // Phones start with the five strikes round ATM; wide screens have room for eleven.
  const zoneDefault = phone ? 2 : 5;
  const zonePerSide = [2, 5].find((n) => n === Number(params.get("zone"))) ?? zoneDefault;
  useDocumentTitle(`OI analysis · ${symbol}`);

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

  const { data: liveData, refetch, isLoading, isFetching, isError } = useLiveOptionChain(symbol, expiryParam || undefined);
  const { data: expiryData } = useExpiryList(symbol);
  const chain = useMemo(() => liveData?.chain ?? [], [liveData]);
  const spotPrice = liveData?.spotPrice ?? 0;
  const lotSize = liveData?.lotSize ?? 0;
  const isSample = liveData?.source === "sample";
  const afterHours = !!liveData?.afterHours && !isSample;
  const hasData = chain.length > 0;

  const expiries = useMemo(() => {
    const list = expiryData?.expiries?.length ? expiryData.expiries : liveData?.expiries ?? [];
    return list.filter((e) => !!e.value).map((e) => ({ ...e, value: normalizeExpiry(e.value) || e.value }));
  }, [expiryData, liveData?.expiries]);
  const expiry = expiryParam || liveData?.expiry || expiries[0]?.value || "";

  // Picking the nearest expiry clears the param so this page shares one poll with the IV panel.
  const selectExpiry = useCallback((v: string) => setParam({ expiry: v === expiries[0]?.value ? null : v, strike: null }), [setParam, expiries]);
  const handleRefetch = useCallback(() => void refetch(), [refetch]);

  // Real keyboard shortcuts: R refresh, [ and ] previous / next expiry.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        handleRefetch();
      } else if ((e.key === "[" || e.key === "]") && expiries.length > 1) {
        const i = Math.max(0, expiries.findIndex((x) => x.value === expiry));
        const j = e.key === "]" ? Math.min(expiries.length - 1, i + 1) : Math.max(0, i - 1);
        if (j !== i) selectExpiry(expiries[j].value);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleRefetch, expiries, expiry, selectExpiry]);

  const highlight = Number.isFinite(strikeParam) && chain.some((r) => r.strikePrice === strikeParam) ? strikeParam : undefined;
  const maxPain = useMemo(() => getMaxPain(chain), [chain]);
  const pcr = useMemo(() => calculatePCR(chain), [chain]);
  const signal = pcrSignal(pcr.pcrOI);
  const oiUnit = useMemo(() => inferOiUnit(chain, lotSize), [chain, lotSize]);
  const summary = useMemo(() => (hasData && expiry ? expirySummary(chain, spotPrice, expiry, { r: getMarketParams().r }) : null), [chain, spotPrice, expiry, hasData]);
  const ce = useMemo(() => dominantBuildup(chain, "CE"), [chain]);
  const pe = useMemo(() => dominantBuildup(chain, "PE"), [chain]);

  // A link that names a tab goes to it: the tabs sit below the first screen.
  const explorer = useRef<HTMLDivElement>(null);
  const jump = useRef(params.has("tab"));
  useEffect(() => {
    if (!hasData || !jump.current) return;
    jump.current = false;
    explorer.current?.scrollIntoView?.({ block: "start" });
  }, [hasData]);
  const painGap = maxPain - spotPrice;
  const painTo = `/max-pain-pcr?symbol=${encodeURIComponent(symbol)}${expiry ? `&expiry=${expiry}` : ""}`;
  const pills = <ExpiryPills expiries={expiries} value={expiry} onChange={selectExpiry} className="flex-1" />;
  const refreshIcon = isFetching ? <Loader2 className="animate-spin" /> : <RefreshCw />;

  return (
    <PageSampleContext.Provider value={isSample}>
      <div className="space-y-3 sm:space-y-4">
        <PageBar
          title="OI analysis"
          about={
            <>
              <p>Open interest walls, intraday OI change, buildup and PCR by strike for one expiry.</p>
              {phone ? null : (
                <dl className="space-y-1.5" aria-label="Keyboard shortcuts">
                  {SHORTCUTS.map(([label, key]) => (
                    <div key={key} className="flex items-center justify-between">
                      <dt>{label}</dt>
                      <dd>
                        <kbd className="rounded-chip border border-border px-1.5 py-0.5 font-mono text-micro text-foreground">{key}</kbd>
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
            </>
          }
          lead={
            <>
              <div className="shrink-0 max-sm:[&>button]:h-11 max-sm:[&>button]:w-full max-sm:[&>button]:rounded-pill max-sm:[&>button]:px-4">
                <SymbolSearch value={symbol} onSelect={(v) => setParam({ symbol: v, expiry: null, strike: null })} />
              </div>
              {phone ? null : pills}
            </>
          }
          actions={
            <>
              <Button variant="outline" size="icon" onClick={handleRefetch} disabled={isFetching} aria-label="Refresh data (R)">
                {refreshIcon}
              </Button>
              <Button asChild variant="outline" className="gap-1">
                <Link to={painTo}>
                  Max pain &amp; PCR <ArrowUpRight />
                </Link>
              </Button>
            </>
          }
          options={(close) => (
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" className="h-11 gap-1.5" onClick={() => { handleRefetch(); close(); }} disabled={isFetching}>
                {refreshIcon} Refresh
              </Button>
              <Button asChild variant="outline" className="h-11 gap-1">
                <Link to={painTo}>
                  Max pain &amp; PCR <ArrowUpRight />
                </Link>
              </Button>
            </div>
          )}
        />
        {unknownSymbol ? <UnknownSymbolNotice symbol={unknownSymbol} /> : null}
        {phone ? <div className="min-h-[52px]">{pills}</div> : null}

        {afterHours && (
          <p className="flex items-center gap-2 rounded-tile border border-warning/40 px-3 py-2 text-body-sm font-medium text-warning" role="status">
            <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
            Market closed. {hasData ? "Showing the last available OI from the closing session." : "No saved chain yet; data appears when the market opens."}
          </p>
        )}

        {isError && !liveData && (
          <Card>
            <EmptyState icon={<AlertTriangle className="h-5 w-5" />} title="Could not load the option chain" action={<Button size="sm" variant="outline" onClick={handleRefetch}>Try again</Button>} />
          </Card>
        )}

        {isLoading && !liveData ? (
          <>
            <BlockSkeleton className="h-[520px] rounded-[20px] sm:h-[500px]" label={`Loading ${symbol} option chain`} />
            <BlockSkeleton className="h-[430px]" label="Loading strikes" />
          </>
        ) : !hasData ? (
          liveData && (
            <Card>
              <EmptyState icon={<WifiOff className="h-5 w-5" />} title="No option chain for this symbol and expiry" action={<Button size="sm" variant="outline" onClick={handleRefetch}>Retry</Button>}>
                Data refreshes every few seconds during market hours (09:15 to 15:30 IST). Check that the local proxy is running.
              </EmptyState>
            </Card>
          )
        ) : (
          <>
            <OiHero
              key={`${symbol}-${expiry}`}
              symbol={symbol}
              expiry={expiry}
              chain={chain}
              spot={spotPrice}
              maxPain={maxPain}
              highlight={highlight}
              badges={liveData ? <SourceBadge source={liveData.source} asOf={liveData.asOf} stale={liveData.stale} isLive={liveData.isLive} reason={liveData.reason} /> : null}
            >
              {highlight ? (
                <p className="mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-pill border border-primary/50 pl-3 text-body-sm">
                  <MapPin className="h-3.5 w-3.5 text-primary-ink" aria-hidden="true" />
                  Strike {fmtStrike(highlight)} highlighted
                  <button type="button" className="inline-flex h-9 w-9 items-center justify-center rounded-full hover:bg-foreground/[0.06] focus-visible:shadow-focus focus-visible:outline-none [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" onClick={() => setParam({ strike: null })} aria-label="Clear highlighted strike">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </p>
              ) : null}
              <div className="mt-3 grid grid-cols-4 gap-1.5 sm:gap-2 xl:grid-cols-8">
                <HeroStat
                  tone="orange"
                  label="Max pain"
                  metric="maxPain"
                  metricValue={maxPain || undefined}
                  value={fmtStrike(maxPain)}
                  sub={spotPrice > 0 && maxPain > 0 ? `${painGap >= 0 ? "+" : "−"}${Math.abs(painGap).toLocaleString("en-IN", { maximumFractionDigits: 0 })} from spot` : undefined}
                  hint="The settlement price at which option writers would pay out the least."
                />
                <HeroStat tone="purple" label="PCR" metric="pcr" metricValue={pcr.pcrOI || undefined} value={fmtRatio(pcr.pcrOI)} sub={signal.label} valueClass={signal.className} hint={`Put OI divided by call OI for this expiry. ${signal.description}`} />
                <HeroStat
                  tone="blue"
                  label={phone ? "Move" : "Expected move"}
                  metric="em"
                  value={summary?.expectedMove ? `±${summary.expectedMove.toLocaleString("en-IN", { maximumFractionDigits: 0 })}` : "—"}
                  sub={summary?.emSource ? `${emMethodTag(summary.emSource)}, to expiry` : "Needs IV or a straddle"}
                  hint="The range options price in by expiry, in points either side of spot."
                />
                <HeroStat
                  tone="indigo"
                  label="Buildup"
                  metric="buildup"
                  value={
                    <>
                      <span className="text-chart-call">{code(ce.buildup)}</span>
                      <span className="mx-1 text-muted-foreground">/</span>
                      <span className="text-chart-put">{code(pe.buildup)}</span>
                    </>
                  }
                  sub={ce.share > 0 || pe.share > 0 ? `${Math.round(ce.share * 100)}% / ${Math.round(pe.share * 100)}% of change` : "Premium changes not sent"}
                  hint={`Buildup with the largest share of today's OI change. Calls: ${BUILDUP_LABEL[ce.buildup]} (${Math.round(ce.share * 100)}%). Puts: ${BUILDUP_LABEL[pe.buildup]} (${Math.round(pe.share * 100)}%).`}
                />
                <HeroStat tone="pink" label="Call OI" value={fmtOI(pcr.totalCEOI)} sub="Resistance side" hint="Call open interest across every strike of this expiry." />
                <HeroStat tone="green" label="Put OI" value={fmtOI(pcr.totalPEOI)} sub="Support side" hint="Put open interest across every strike of this expiry." />
                <HeroStat tone="pink" label="Call chg" value={fmtOIChange(pcr.totalCEOIChg)} sub={pcr.totalCEOIChg >= 0 ? "Writers adding" : "Writers exiting"} hint="Today's change in call open interest, all strikes." />
                <HeroStat tone="green" label="Put chg" value={fmtOIChange(pcr.totalPEOIChg)} sub={pcr.totalPEOIChg >= 0 ? "Writers adding" : "Writers exiting"} hint="Today's change in put open interest, all strikes." />
              </div>
            </OiHero>

            <div className="grid items-start gap-3 sm:gap-4 lg:grid-cols-2">
              <AtmZone symbol={symbol} expiry={expiry} chain={chain} spot={spotPrice} perSide={zonePerSide} onPerSide={(n) => setParam({ zone: n === zoneDefault ? null : String(n) })} highlight={highlight} />
              <SupportResistance chain={chain} spotPrice={spotPrice} symbol={symbol} expiry={expiry} asOf={liveData?.asOf} />
            </div>

            <div ref={explorer} className="scroll-mt-16">
              <Tabs value={tab} onValueChange={(v) => setParam({ tab: v === "oi-dist" ? null : v })}>
                <TabRow active={tab}>
                  <TabsList className="w-max" aria-label="OI charts">
                    {OI_TABS.map((t) => (
                      <TabsTrigger key={t.value} value={t.value} className="text-body-sm">
                        {t.label}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                </TabRow>
                <TabsContent value={tab}>
                  <LazyBlock label="chart" className="h-[396px] sm:h-[476px]">
                    <OiTabPanel
                      tab={tab}
                      symbol={symbol}
                      expiry={expiry}
                      expiries={expiries}
                      chain={chain}
                      spot={spotPrice}
                      atm={findATMStrike(chain, spotPrice)}
                      maxPain={maxPain}
                      lotSize={lotSize}
                      oiUnit={oiUnit}
                      sample={isSample}
                      highlight={highlight}
                      onExpiry={selectExpiry}
                    />
                  </LazyBlock>
                </TabsContent>
              </Tabs>
            </div>

            <LazyBlock label="intraday OI" className="h-[1820px] sm:h-[1540px] xl:h-[1120px]">
              <IntradayOi symbol={symbol} expiry={expiry} spot={spotPrice} unit={oiUnit} />
            </LazyBlock>
            <LazyBlock label="IV panel" className="h-[860px] lg:h-[420px]">
              <IVPercentileGauge chain={chain} spotPrice={spotPrice} symbol={symbol} expiry={expiry} isSample={isSample} />
            </LazyBlock>
          </>
        )}

        <p className="px-1 text-body-sm text-muted-foreground">
          {EDU_NOTE} OI walls, buildup and PCR describe positioning, not direction. Thresholds are relative to the largest OI in the chain.
        </p>
      </div>
    </PageSampleContext.Provider>
  );
}
