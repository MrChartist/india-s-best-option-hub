import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertTriangle, Crosshair, Info, Magnet, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { FlowFeeder } from "@/components/flow/FlowFeeder";
import { HedgePressureCard } from "@/components/flow/HedgePressureCard";
import { useFlowState } from "@/components/flow/useFlow";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { OptionsSheet, Picker, SheetField } from "@/components/analytics/Controls";
import { Later } from "@/components/analytics/Later";
import { Notice, SectionCard } from "@/components/analytics/SectionCard";
import { usePhone } from "@/components/analytics/usePhone";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ConventionToggle } from "@/components/gex/ConventionToggle";
import { ExposureBars } from "@/components/gex/ExposureBars";
import { ExposureHeatmap } from "@/components/gex/ExposureHeatmap";
import { GammaLevelsPanel } from "@/components/gex/GammaLevelsCard";
import { GexExplainer } from "@/components/gex/GexExplainer";
import { GexHero } from "@/components/gex/GexHero";
import { GexProfileChart } from "@/components/gex/GexProfileChart";
import { LevelsHistoryCard } from "@/components/gex/LevelsHistoryCard";
import { EDU_NOTE, fmtLevel } from "@/components/gex/format";
import { GexSourceTag, type SourceInfo } from "@/components/gex/SourceTag";
import { gexSourceKind } from "@/components/gex/sourceKind";
import { useGexConvention } from "@/components/gex/useGexConvention";
import { formatDocumentTitle } from "@/hooks/useDocumentTitle";
import { useAllIndices, useLiveOptionChain } from "@/hooks/useMarketData";
import { ChainMultiGate } from "@/components/gex/ChainMultiGate";
import { IDLE_CHAIN_MULTI, type ChainMultiState } from "@/components/gex/chainMultiState";
import { buildGexView, GEX_CONVENTION_LABEL, inferOiUnit, type GexChainInput } from "@/lib/gexData";
import {
  dteLabel,
  formatDateIST,
  getContractSpec,
  getLotSize,
  isIndexSymbol,
  maxPain as maxPainOf,
  normalizeSymbol,
} from "@/lib/options";

const SYMBOLS = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX"] as const;
type ViewMode = "nearest" | "all";

export default function GammaExposure() {
  const [params, setParams] = useSearchParams();
  const paramSymbol = normalizeSymbol(params.get("symbol") || "");
  // Indices and F&O stocks both work (dealer gamma is computed from any option chain). An unknown
  // symbol keeps its ?symbol= in the URL and the page says it is showing NIFTY instead.
  const known =
    !!paramSymbol && ((SYMBOLS as readonly string[]).includes(paramSymbol) || !!getContractSpec(paramSymbol));
  const symbol = known ? paramSymbol : "NIFTY";
  const unknownParam = !!paramSymbol && !known ? paramSymbol : null;
  const isStock = !isIndexSymbol(symbol);
  const pickerSymbols = (SYMBOLS as readonly string[]).includes(symbol) ? SYMBOLS : [...SYMBOLS, symbol];
  const symbolOptions = pickerSymbols.map((s) => ({ value: s, label: s }));
  const phone = usePhone();
  const [mode, setMode] = useState<ViewMode>("nearest");
  const [convention, setConvention] = useGexConvention();
  const { feeds } = useFlowState();
  const flowFeed = feeds[symbol] ?? null;

  useEffect(() => {
    document.title = formatDocumentTitle(`Gamma exposure · ${symbol}`);
  }, [symbol]);

  const setSymbol = useCallback(
    (s: string) => {
      const next = new URLSearchParams(params);
      next.set("symbol", s);
      setParams(next, { replace: true });
    },
    [params, setParams],
  );

  const near = useLiveOptionChain(symbol);
  // All expiries are fetched only in "All expiries" mode (see ChainMultiGate); nearest mode and the
  // heatmap then use the single nearest chain.
  const [multiState, setMultiState] = useState<ChainMultiState>(IDLE_CHAIN_MULTI);
  const multi: ChainMultiState = mode === "all" ? multiState : IDLE_CHAIN_MULTI;
  // Before the gate's first report the query has not started: count that as loading, not "unavailable".
  const multiLoading = mode === "all" && (multiState === IDLE_CHAIN_MULTI || multiState.isLoading);
  const { data: indices } = useAllIndices();
  const vix = indices?.vix ?? null;

  const nearData = near.data;
  const multiData = multi.data;

  const nearChains = useMemo<GexChainInput[]>(
    () =>
      nearData && nearData.chain.length > 0
        ? [{ expiry: nearData.expiry, chain: nearData.chain, lotSize: nearData.lotSize }]
        : [],
    [nearData],
  );

  const fallbackLot = nearData?.lotSize ?? getLotSize(symbol) ?? 1;
  const multiChains = useMemo<GexChainInput[]>(
    () =>
      (multiData?.expiries ?? [])
        .filter((e) => e.chain.length > 0)
        .map((e) => ({ expiry: e.expiry, chain: e.chain, lotSize: getLotSize(symbol, e.expiry) ?? fallbackLot })),
    [multiData, symbol, fallbackLot],
  );

  const activeChains = mode === "nearest" ? nearChains : multiChains.length > 0 ? multiChains : nearChains;
  const spot =
    mode === "nearest"
      ? (nearData?.spotPrice ?? 0)
      : multiData?.spot && multiData.spot > 0
        ? multiData.spot
        : (nearData?.spotPrice ?? 0);
  const lotSize = activeChains[0]?.lotSize ?? fallbackLot;

  const oiUnit = useMemo<"contracts" | "qty">(() => {
    const first = activeChains[0];
    return first ? inferOiUnit(first.chain, first.lotSize) : "contracts";
  }, [activeChains]);

  const view = useMemo(
    () => (activeChains.length > 0 && spot > 0 ? buildGexView(activeChains, spot, { convention, oiUnit }) : null),
    [activeChains, spot, convention, oiUnit],
  );

  const maxPain = useMemo(() => {
    if (mode === "nearest") {
      if (!nearData || nearData.chain.length === 0) return NaN;
      return Number.isFinite(nearData.maxPain) && nearData.maxPain > 0 ? nearData.maxPain : maxPainOf(nearData.chain);
    }
    const first = activeChains[0];
    return first ? maxPainOf(first.chain) : NaN;
  }, [mode, nearData, activeChains]);

  const multiSource: SourceInfo | null = multiData
    ? {
        source: multiData.source,
        isLive: multiData.isLive,
        stale: multiData.stale,
        asOf: multiData.asOf,
        reason: multiData.reason,
      }
    : null;
  const nearSource: SourceInfo | null = nearData
    ? {
        source: nearData.source,
        isLive: nearData.isLive,
        stale: nearData.stale,
        afterHours: nearData.afterHours,
        asOf: nearData.asOf,
        reason: nearData.reason,
      }
    : null;
  const sourceInfo = mode === "all" && multiChains.length > 0 ? multiSource : nearSource;
  const pageIsSample = sourceInfo ? gexSourceKind(sourceInfo) === "Sample data" : false;

  const loading = mode === "nearest" ? near.isLoading : multiLoading && near.isLoading;
  const heatLoading = multiLoading;
  const isError = mode === "nearest" ? near.isError && !nearData : multi.isError && near.isError;
  const refetch = () => {
    void Promise.all([near.refetch(), multi.refetch()]).then(() => toast.success("Gamma exposure refreshed", { id: "gex-refresh" }));
  };
  const fetching = near.isFetching || multi.isFetching;

  const nearestExpiry = nearData?.expiry;
  const scopeText =
    mode === "nearest"
      ? nearestExpiry
        ? `${formatDateIST(nearestExpiry)} · ${dteLabel(nearestExpiry)}`
        : "Nearest expiry"
      : view && view.expiries.length > 0
        ? `${view.expiries.length} expiries · ${formatDateIST(view.expiries[0])} to ${formatDateIST(view.expiries[view.expiries.length - 1])}`
        : "All expiries";

  return (
    <div className="w-full space-y-3 sm:space-y-4">
      {mode === "all" && <ChainMultiGate symbol={symbol} onChange={setMultiState} />}
      <FlowFeeder symbol={symbol} />
      <PageHeader
        variant="compact"
        icon={Magnet}
        title="Gamma exposure"
        description={
          <>
            Where option hedging is likely to damp or amplify moves in {symbol}: gamma profile, walls, flip, levels
            through the session, writers' hedging pressure and DEX / VEX / CEX by strike.
          </>
        }
        source={<GexSourceTag info={sourceInfo} showDerived={!phone} />}
        actions={phone ? undefined : (
          <>
            <Picker label="Underlying" value={symbol} onChange={setSymbol} options={symbolOptions} className="w-[150px]" />
            <Button variant="outline" size="sm" onClick={refetch} disabled={fetching} aria-label="Refresh data">
              <RefreshCw className={fetching ? "animate-spin motion-reduce:animate-none" : undefined} aria-hidden />
              Refresh
            </Button>
          </>
        )}
      />

      {phone ? (
        <div className="flex items-center gap-2">
          <Picker label="Underlying" value={symbol} onChange={setSymbol} options={symbolOptions} className="min-w-0 flex-1" />
          <Picker
            label="Expiry scope"
            value={mode}
            onChange={(v) => setMode(v as ViewMode)}
            options={[
              { value: "nearest", label: "Nearest" },
              { value: "all", label: "All expiries" },
            ]}
            className="min-w-0 flex-1"
          />
          <OptionsSheet
            title="Gamma settings"
            description="Who is assumed to hold the options decides the sign of every number here."
            footer={(close) => (
              <div className="flex gap-2">
                <Button variant="outline" className="h-11 flex-1 rounded-pill" onClick={refetch} disabled={fetching}>
                  <RefreshCw className={fetching ? "animate-spin motion-reduce:animate-none" : undefined} aria-hidden />
                  Refresh
                </Button>
                <Button className="h-11 flex-1 rounded-pill" onClick={close}>
                  Done
                </Button>
              </div>
            )}
          >
            <SheetField label="Positioning model">
              <ConventionToggle value={convention} onChange={setConvention} />
            </SheetField>
          </OptionsSheet>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <ToggleGroup type="single" value={mode} onValueChange={(v) => v && setMode(v as ViewMode)} aria-label="Expiry scope">
            <ToggleGroupItem value="nearest">{isStock ? "Nearest expiry" : "Nearest expiry"}</ToggleGroupItem>
            <ToggleGroupItem value="all">All expiries</ToggleGroupItem>
          </ToggleGroup>
          <ConventionToggle value={convention} onChange={setConvention} />
        </div>
      )}

      {unknownParam && (
        <Notice icon={AlertTriangle} tone="orange" role="status">
          &ldquo;{unknownParam}&rdquo; is not an F&amp;O underlying, so this page is showing NIFTY.
        </Notice>
      )}
      {isStock && (
        <Notice icon={Info}>
          Single-stock GEX: stock options are monthly, less liquid and physically settled, so dealer positioning is a
          weaker guide than for indices.
        </Notice>
      )}

      {mode === "all" && !multiLoading && multiChains.length === 0 && nearChains.length > 0 && (
        <Notice icon={AlertTriangle} tone="orange" role="status">
          Multi-expiry data is unavailable, so this view shows the nearest expiry only.
        </Notice>
      )}

      {isError ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-6 text-center">
            <AlertTriangle className="h-6 w-6 text-warning" aria-hidden />
            <p className="text-body text-muted-foreground">Could not load the option chain for {symbol}.</p>
            <Button variant="outline" size="sm" onClick={refetch}>
              Try again
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <GexHero
            symbol={symbol}
            scope={scopeText}
            spot={spot}
            levels={view?.levels ?? null}
            dealerFlip={view?.dealerFlip ?? null}
            maxPain={maxPain}
            regime={view?.regime ?? "neutral"}
            totals={view?.totals ?? null}
            convention={convention}
            loading={loading}
          />

          <section className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]" aria-label="Gamma profile and levels">
            <Later height={phone ? 430 : 440}>
              <GexProfileChart
                profile={view?.profile ?? []}
                spot={spot}
                levels={view?.levels ?? null}
                dealerFlip={view?.dealerFlip ?? null}
                convention={convention}
                loading={loading}
                symbol={symbol}
                title={`GEX profile · ${GEX_CONVENTION_LABEL[convention]}`}
              />
            </Later>
            <SectionCard
              title="Key levels"
              icon={Crosshair}
              tone="blue"
              actions={
                <p className="font-num text-[13px] tabular-nums text-muted-foreground">
                  Spot <span className="font-semibold text-foreground">{fmtLevel(spot)}</span>
                  {lotSize > 0 && <> · Lot {lotSize}</>}
                </p>
              }
            >
              <GammaLevelsPanel
                levels={view?.levels ?? null}
                dealerFlip={view?.dealerFlip ?? null}
                spot={spot}
                maxPain={maxPain}
                regime={view?.regime ?? "neutral"}
                convention={convention}
                loading={loading}
              />
              {view?.gammaPeak ? (
                <p className="mt-2 text-[13px] text-muted-foreground">
                  Gamma would peak with spot near <span className="font-num font-semibold text-foreground">{fmtLevel(view.gammaPeak)}</span>.
                </p>
              ) : null}
            </SectionCard>
          </section>

          <Later height={phone ? 480 : 470}>
            <ExposureBars
              rows={view?.byStrike ?? []}
              spot={spot}
              levels={view?.levels ?? null}
              totals={view?.totals ?? null}
              vix={vix}
              loading={loading}
              symbol={symbol}
            />
          </Later>
          <Later height={phone ? 780 : 470}>
            <LevelsHistoryCard symbol={symbol} feed={flowFeed} convention={convention} pageIsSample={pageIsSample} />
          </Later>
          <Later height={phone ? 560 : 520}>
            <HedgePressureCard symbol={symbol} feed={flowFeed} pageIsSample={pageIsSample} />
          </Later>
          <Later height={620}>
            <ExposureHeatmap
              chains={multiChains.length > 0 ? multiChains : nearChains}
              spot={spot}
              convention={convention}
              oiUnit={oiUnit}
              loading={heatLoading && nearChains.length === 0}
              source={multiChains.length > 0 ? multiSource : nearSource}
              pageSource={sourceInfo}
            />
          </Later>
        </>
      )}

      <GexExplainer convention={convention} lotSize={lotSize} oiUnit={oiUnit} />

      <p className="pb-2 text-center text-[13px] text-muted-foreground">{EDU_NOTE}</p>
    </div>
  );
}
