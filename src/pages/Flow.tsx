import { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Activity, Clock, FlaskConical, Waves } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { OptionsSheet, Picker } from "@/components/analytics/Controls";
import { Later } from "@/components/analytics/Later";
import { Notice } from "@/components/analytics/SectionCard";
import { usePhone } from "@/components/analytics/usePhone";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FlowFeeder } from "@/components/flow/FlowFeeder";
import { FlowFilterSheet, FlowFilters } from "@/components/flow/FlowFilters";
import { FlowTape } from "@/components/flow/FlowTape";
import { FlowExplainer } from "@/components/flow/FlowExplainer";
import { HedgePressureCard } from "@/components/flow/HedgePressureCard";
import { HotChains, OiSpurts, TopContracts } from "@/components/flow/HotChains";
import { PremiumTideChart } from "@/components/flow/PremiumTideChart";
import { UnusualScanner } from "@/components/flow/UnusualScanner";
import { ModeBadge, Panel, PanelSkeleton } from "@/components/flow/FlowUi";
import { FlowHero } from "@/components/flow/FlowHero";
import { FLOW_UNIVERSE, useFlowState, useSampleFeeds } from "@/components/flow/useFlow";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import {
  DEFAULT_TAPE_FILTERS,
  allPrints,
  filterPrints,
  premiumSummary,
  premiumTide,
  type FeedEntry,
  type FeedMode,
  type TapeFilters,
} from "@/lib/flow";

const TABS = [
  { value: "tape", label: "Tape" },
  { value: "tide", label: "Premium tide" },
  { value: "unusual", label: "Unusual" },
  { value: "leaders", label: "Leaderboards" },
  { value: "learn", label: "How it works" },
] as const;
type TabValue = (typeof TABS)[number]["value"];

export default function Flow() {
  useDocumentTitle("Options flow");
  const [params, setParams] = useSearchParams();
  const tabParam = params.get("tab");
  const tab: TabValue = TABS.some((t) => t.value === tabParam) ? (tabParam as TabValue) : "tape";
  const setTab = useCallback(
    (t: string) => {
      const next = new URLSearchParams(params);
      if (t === "tape") next.delete("tab");
      else next.set("tab", t);
      setParams(next, { replace: true });
    },
    [params, setParams],
  );

  const [extraSymbols, setExtraSymbols] = useState<string[]>([]);
  const phone = usePhone();
  const [demo, setDemo] = useState(false);
  const [filters, setFilters] = useState<TapeFilters>(DEFAULT_TAPE_FILTERS);
  const [hedgeSymbol, setHedgeSymbol] = useState<string>("NIFTY");

  const followed = useMemo(() => [...FLOW_UNIVERSE, ...extraSymbols], [extraSymbols]);
  const { feeds: storeFeeds } = useFlowState();
  const realFeeds = useMemo(() => {
    const out: Record<string, FeedEntry> = {};
    for (const s of followed) if (storeFeeds[s]) out[s] = storeFeeds[s];
    return out;
  }, [storeFeeds, followed]);
  const spots = useMemo(() => Object.fromEntries(Object.values(realFeeds).map((f) => [f.symbol, f.spot])), [realFeeds]);
  const sampleFeeds = useSampleFeeds(followed, demo, spots);
  const feeds = demo ? sampleFeeds : realFeeds;
  const feedList = Object.values(feeds);

  const prints = useMemo(() => allPrints(feeds), [feeds]);
  const loading = !demo && feedList.length === 0;
  const anySample = feedList.some((f) => f.mode === "sample");
  const anyLive = feedList.some((f) => f.mode === "live");
  const modes = new Set(feedList.map((f) => f.mode));
  const mixedModes = modes.size > 1;
  // One source label for the page: sample wins (never present simulated numbers as live).
  const pageMode: FeedMode | null = feedList.length === 0 ? null : anySample ? "sample" : anyLive ? "live" : "recorded";
  const sampleSymbols = feedList.filter((f) => f.mode === "sample").map((f) => f.symbol);
  const hedgeSymbols = feedList.map((f) => f.symbol);
  const hedgeSym = hedgeSymbols.includes(hedgeSymbol) ? hedgeSymbol : (hedgeSymbols[0] ?? "NIFTY");
  const noRealFlow = !demo && !loading && !anySample && prints.length === 0;

  const filtered = useMemo(() => filterPrints(prints, filters), [prints, filters]);
  const scoped = useMemo(
    () => (filters.symbol === "ALL" ? prints : prints.filter((p) => p.symbol === filters.symbol)),
    [prints, filters.symbol],
  );
  const summary = useMemo(() => premiumSummary(scoped), [scoped]);
  const marketSummary = useMemo(() => premiumSummary(prints), [prints]);
  const expiries = useMemo(() => [...new Set(prints.map((p) => p.expiry))].sort(), [prints]);
  const symbolsWithFlow = useMemo(
    () => [...new Set([...Object.keys(feeds), ...prints.map((p) => p.symbol)])],
    [feeds, prints],
  );

  const marketTide = useMemo(() => premiumTide(prints), [prints]);
  const tides = useMemo(() => Object.fromEntries(feedList.map((f) => [f.symbol, premiumTide(f.prints)])), [feedList]);

  const addSymbol = useCallback(
    (s: string) =>
      setExtraSymbols((xs) =>
        xs.includes(s) || (FLOW_UNIVERSE as readonly string[]).includes(s) ? xs : [...xs, s].slice(-4),
      ),
    [],
  );

  const sampleSwitch = (
    <div className="flex items-center justify-between gap-2 max-md:min-h-11">
      <Label htmlFor="flow-demo" className="inline-flex items-center gap-1.5 text-[13px] max-md:text-[15px]">
        <FlaskConical className="h-4 w-4" aria-hidden="true" /> Sample session
      </Label>
      <Switch id="flow-demo" checked={demo} onCheckedChange={setDemo} />
    </div>
  );

  return (
    <div className="w-full space-y-3 sm:space-y-4">
      {followed.map((s) => (
        <FlowFeeder key={s} symbol={s} />
      ))}

      <PageHeader
        icon={Activity}
        title="Options flow"
        variant="compact"
        description={
          <>
            <p>
              Where premium is moving in NSE and BSE options: an interval tape, premium tide, writers&apos; hedging
              pressure, unusual activity and the hottest chains, built from successive option-chain snapshots.
            </p>
            <p>
              Derived from snapshots; NSE does not publish trade-level data. Each print is the change in volume and OI
              between two chain polls, priced at LTP × lot size: an interval aggregate, not a single trade.
            </p>
          </>
        }
        source={
          <>
            {pageMode ? (
              <ModeBadge
                mode={pageMode}
                reason={
                  demo
                    ? "Sample session switched on"
                    : mixedModes && sampleSymbols.length
                      ? `Simulated: ${sampleSymbols.join(", ")}`
                      : undefined
                }
              />
            ) : null}
          </>
        }
        actions={phone ? undefined : sampleSwitch}
      />

      <Tabs value={tab} onValueChange={setTab} className="space-y-3 sm:space-y-4">
        {phone ? (
          <div className="flex items-center gap-2">
            <Picker label="View" value={tab} onChange={setTab} options={TABS} className="min-w-0 flex-1" />
            {tab === "tape" ? (
              <>
                <Picker
                  label="Underlying"
                  value={filters.symbol}
                  onChange={(v) => setFilters((f) => ({ ...f, symbol: v }))}
                  options={[{ value: "ALL", label: "All symbols" }, ...symbolsWithFlow.map((x) => ({ value: x, label: x }))]}
                  className="min-w-0 flex-1"
                />
                <FlowFilterSheet value={filters} onChange={setFilters} symbols={symbolsWithFlow} expiries={expiries} extra={sampleSwitch} />
              </>
            ) : tab !== "learn" ? (
              <OptionsSheet title="Flow settings">{sampleSwitch}</OptionsSheet>
            ) : null}
          </div>
        ) : (
          <TabsList className="w-max">
            {TABS.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
        )}

        {noRealFlow ? (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <Notice icon={anyLive ? Activity : Clock} tone="blue" role="status">
              {anyLive
                ? "Watching the chains. The first prints appear after the next poll with trading (about 10 to 20 seconds)."
                : "Market is closed or the feed is delayed, and no snapshots were recorded in this browser for the last session. The tape fills while this page is open during market hours."}
            </Notice>
            <Button size="sm" variant="outline" onClick={() => setDemo(true)} className="shrink-0 [@media(pointer:coarse)]:h-11">
              <FlaskConical aria-hidden="true" /> Show a sample session
            </Button>
          </div>
        ) : null}

        {tab === "tape" ? <FlowHero summary={summary} scope={filters.symbol === "ALL" ? "all symbols today" : `${filters.symbol} today`} loading={loading} /> : null}
        {tab === "tide" ? <FlowHero summary={marketSummary} scope="all symbols today" loading={loading} /> : null}

        <TabsContent value="tape" className="mt-0">
          {loading ? (
            <PanelSkeleton height={360} />
          ) : (
            <Panel
              title="Flow tape"
              icon={Activity}
              tone="blue"
              about="Every interval print, newest first. Open a contract for its page, or see it in the chain."
              controls={phone ? undefined : <FlowFilters value={filters} onChange={setFilters} symbols={symbolsWithFlow} expiries={expiries} />}
            >
              <div>
                <FlowTape
                  prints={filtered}
                  totalCount={prints.length}
                  isSample={anySample}
                  onResetFilters={() => setFilters(DEFAULT_TAPE_FILTERS)}
                />
              </div>
            </Panel>
          )}
        </TabsContent>

        <TabsContent value="tide" className="mt-0">
          {loading ? (
            <PanelSkeleton height={320} />
          ) : (
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              <Panel
                title="Market aggregate"
                icon={Waves}
                tone="teal"
                about={`All followed underlyings (${feedList.map((f) => f.symbol).join(", ")})`}
                className="xl:col-span-2"
              >
                <PremiumTideChart
                  points={marketTide}
                  height={phone ? 260 : 320}
                  showSpot={false}
                  ariaLabel="Market aggregate premium tide"
                />
              </Panel>
              <div className="min-w-0 xl:col-span-2">
                <Later height={560}>
              <HedgePressureCard
                symbol={hedgeSym}
                feed={feeds[hedgeSym]}
                symbols={hedgeSymbols}
                onSymbolChange={setHedgeSymbol}
              />
                </Later>
              </div>
              {feedList.map((f) => (
                <Later key={f.symbol} height={390}>
                <Panel
                  title={`${f.symbol} premium tide`}
                  icon={Waves}
                  tone="blue"
                  about="Call and put premium (ask − bid), spot on the right axis"
                  actions={mixedModes ? <ModeBadge mode={f.mode} asOf={f.asOf} reason={f.reason} /> : undefined}
                >
                  <PremiumTideChart
                    points={tides[f.symbol] ?? []}
                    height={260}
                    ariaLabel={`${f.symbol} premium tide`}
                  />
                </Panel>
                </Later>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="unusual" className="mt-0">
          {loading ? (
            <PanelSkeleton height={360} />
          ) : (
            <UnusualScanner feeds={feeds} onAddSymbol={demo ? undefined : addSymbol} extraSymbols={extraSymbols} />
          )}
        </TabsContent>

        <TabsContent value="leaders" className="mt-0">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <HotChains prints={prints} isSample={anySample} />
            <TopContracts prints={prints} isSample={anySample} />
            <div className="lg:col-span-2">
              <OiSpurts />
            </div>
          </div>
        </TabsContent>

        <TabsContent value="learn" className="mt-0">
          <FlowExplainer />
        </TabsContent>
      </Tabs>

      <p className="text-center text-[13px] leading-5 text-muted-foreground">
        Data for education and research. Not investment advice. Flow is derived in your browser from NSE/Dhan
        option-chain snapshots via your local proxy; snapshots stay on this device.
      </p>
    </div>
  );
}
