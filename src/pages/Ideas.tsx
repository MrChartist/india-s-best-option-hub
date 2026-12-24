/**
 * Ideas: today's market read (IV level, trend, PCR, max pain, expected move, days and events to
 * expiry) turned into ranked, explained strategy ideas with real legs on the chain. Rule-based and
 * for education; see src/lib/ideas for the engine.
 */
import { useCallback, useEffect, useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { SearchX } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { Skeleton } from "@/components/ui/skeleton";
import { SourceBadge } from "@/components/option-chain/SourceBadge";
import { IdeaCard } from "@/components/ideas/IdeaCard";
import { IdeasControls } from "@/components/ideas/IdeasControls";
import { MarketRead } from "@/components/ideas/MarketRead";
import { RulesPanel } from "@/components/ideas/RulesPanel";
import { useIdeas } from "@/components/ideas/useIdeas";
import { usePhone } from "@/components/strategy/usePhone";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { usePreferences } from "@/lib/preferences";
import { istDateString } from "@/lib/options";
import { IDEAS_DISCLAIMER, pinIdeaToCompare, useIdeasSettings, type RankedIdea } from "@/lib/ideas";

export default function Ideas() {
  useDocumentTitle("Ideas");
  const navigate = useNavigate();
  const prefs = usePreferences();
  const [settings, update] = useIdeasSettings();
  const symbol = settings.symbol ?? prefs.defaults.symbol ?? "NIFTY";
  const today = istDateString();
  // A stored expiry that has passed is ignored (the nearest expiry is used instead).
  const wantedExpiry = settings.expiry && settings.expiry >= today ? settings.expiry : null;
  const phone = usePhone();
  const data = useIdeas({ symbol, expiry: wantedExpiry, definedRiskOnly: settings.definedRiskOnly, maxMargin: settings.maxMargin });
  const { chain, regime, rules, ranked, isSample } = data;

  useEffect(() => {
    if (settings.expiry && settings.expiry < today) update({ expiry: null });
  }, [settings.expiry, today, update]);

  const onCompare = useCallback(
    (idea: RankedIdea) => {
      pinIdeaToCompare({ name: `${idea.label}${isSample ? " (sample)" : ""}`, symbol, legs: idea.legs });
      toast.success("Added to compare", {
        description: "Open the Strategy builder's Compare panel to see it side by side.",
        action: { label: "Open builder", onClick: () => navigate("/strategy-builder") },
      });
    },
    [symbol, isSample, navigate],
  );

  const source = chain ? (
    <SourceBadge source={chain.source} asOf={chain.asOf} stale={chain.stale} isLive={chain.isLive} reason={chain.reason} />
  ) : (
    <Skeleton className="h-5 w-24" />
  );

  const note = (
    <p role="note" className="!mt-1 max-w-3xl text-[12.5px] leading-[18px] text-muted-foreground">
      <span className="font-medium text-foreground">{IDEAS_DISCLAIMER}</span>{" "}
      {isSample ? "These are sample-based: the chain, IV history and closes are generated, not market data." : "Each idea shows where its numbers come from and what would make it wrong."}
    </p>
  );

  const emptyReason = useMemo(() => {
    if (!rules || data.settling) return null;
    if (rules.fired.length === 0) return rules.skipped.length > 0 ? "No rule could run with the data available. The reasons are listed below." : "No rule matches today's market read.";
    if (ranked.length === 0) {
      if (data.overBudget.length > 0) return "Every idea needs more margin than your cap. Raise the max margin to see them.";
      return "The rules fired, but no idea could be built on this chain. The reasons are listed below.";
    }
    return null;
  }, [rules, ranked.length, data.overBudget.length, data.settling]);

  return (
    <div className="w-full space-y-3 sm:space-y-4">
      {phone ? (
        <h1 className="sr-only">Ideas</h1>
      ) : (
        <PageHeader
          variant="compact"
          title="Ideas"
          description="Today's market read for one symbol (IV, trend, open interest and events), turned into explained strategy ideas with real legs on the chain."
          source={source}
        />
      )}

      <IdeasControls symbol={symbol} expiry={data.expiry} expiries={chain?.expiries ?? []} settings={settings} onChange={update} />

      {phone && chain && !isSample ? source : null}

      {data.isLoading || !regime ? (
        <div className="space-y-4" aria-busy="true" aria-label="Loading the market read">
          {note}
          <Skeleton className="h-[200px] w-full rounded-[20px] sm:h-[204px]" />
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            <Skeleton className="h-96 rounded-[20px]" />
            <Skeleton className="h-96 rounded-[20px]" />
            <Skeleton className="h-96 rounded-[20px]" />
          </div>
        </div>
      ) : (
        <>
          <MarketRead regime={regime} settling={data.settling} />

          <section aria-labelledby="ideas-heading" className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h2 id="ideas-heading" className="text-[19px] font-semibold leading-7 tracking-[-0.015em]">
                Top ideas{isSample ? " · sample-based" : ""}
              </h2>
              {/* Its own line on phones, always one line tall, so finding the ideas does not move the page. */}
              <p className="min-h-5 text-body-sm text-muted-foreground max-sm:w-full">
                {[ranked.length ? `Best ${ranked.length} of ${ranked.length + data.overBudget.length} built` : null, settings.definedRiskOnly ? "defined risk only" : null].filter(Boolean).join(" · ")}
              </p>
            </div>
            {note}
            {data.settling && ranked.length === 0 ? (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3" aria-busy="true" aria-label="Building ideas">
                <Skeleton className="h-96 rounded-[20px]" />
                <Skeleton className="h-96 rounded-[20px]" />
                <Skeleton className="h-96 rounded-[20px]" />
              </div>
            ) : emptyReason ? (
              <div className="flex flex-col items-center gap-2 rounded-tile border border-dashed border-border px-4 py-6 text-center">
                <SearchX className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
                <p className="text-headline text-foreground">No ideas right now</p>
                <p className="max-w-md text-body-sm text-muted-foreground">{emptyReason}</p>
                <Link to="/volatility" className="inline-flex min-h-11 items-center text-body-sm font-medium text-primary-ink underline-offset-4 hover:underline">
                  Open Volatility to build IV history
                </Link>
              </div>
            ) : (
              // auto-fit: two ideas share the row instead of leaving a third column empty.
              <div className="grid grid-cols-1 gap-4 md:grid-cols-[repeat(auto-fit,minmax(21rem,1fr))]">
                {ranked.map((idea) => (
                  <IdeaCard key={idea.id} idea={idea} symbol={symbol} spot={regime.spot} sample={isSample} onCompare={onCompare} />
                ))}
              </div>
            )}
          </section>

          {rules && !data.settling ? <RulesPanel rules={rules} failed={data.failed} overBudget={data.overBudget} maxMargin={settings.maxMargin} defaultOpen={!!emptyReason} /> : null}
        </>
      )}
    </div>
  );
}
