/**
 * Ideas data: the shared chain, IV rank, daily-close and events hooks, fed into the pure engine in
 * src/lib/ideas. Nothing here computes market maths of its own.
 */
import { useMemo } from "react";
import { useLiveOptionChain, type OptionChainHookData } from "@/hooks/useMarketData";
import { useDailyBars, useIvRank } from "@/components/volatility/useVolatility";
import { useEvents } from "@/components/events/useEvents";
import { getMarketParams, getStrikeStep, istDateString, normalizeExpiry } from "@/lib/options";
import type { MarketEvent } from "@/lib/events";
import {
  buildIdeas,
  buildRegime,
  evaluateRules,
  rankIdeas,
  type FamilyId,
  type Idea,
  type RankedIdea,
  type Regime,
  type RulesResult,
} from "@/lib/ideas";

const SOURCE_NAME: Record<string, string> = { dhan: "Dhan", bridge: "API Bridge", nse: "NSE", bse: "BSE", yahoo: "Yahoo", cache: "Saved", database: "Local DB" };

/** "NSE chain", "Dhan chain"; sample chains are just "Option chain" (the page header carries the one Sample tag). */
export function chainSourceLabel(source: string | undefined): string {
  if (!source || source === "sample" || source === "none") return "Option chain";
  return `${SOURCE_NAME[source] ?? source.toUpperCase()} chain`;
}

export interface IdeasData {
  chain: OptionChainHookData | undefined;
  isLoading: boolean;
  /** IV history, daily closes or events are still loading: ideas may change, so hold the empty state. */
  settling: boolean;
  isSample: boolean;
  expiry: string;
  regime: Regime | null;
  rules: RulesResult | null;
  ranked: RankedIdea[];
  overBudget: Idea[];
  failed: Array<{ family: FamilyId; reason: string }>;
}

export function useIdeas(o: { symbol: string; expiry: string | null; definedRiskOnly: boolean; maxMargin: number | null }): IdeasData {
  const { symbol } = o;
  const frontQ = useLiveOptionChain(symbol, o.expiry || undefined);
  const front = frontQ.data;
  const expiry = front?.expiry ? normalizeExpiry(front.expiry) || front.expiry : "";
  const backExpiry = useMemo(() => {
    const later = (front?.expiries ?? []).map((e) => normalizeExpiry(e.value)).filter((e) => e && e > expiry).sort();
    return later[0] ?? "";
  }, [front?.expiries, expiry]);
  // Same query key as the front chain when there is no later expiry, so no extra request.
  const backQ = useLiveOptionChain(symbol, backExpiry || o.expiry || undefined);
  const back = backExpiry && backQ.data && normalizeExpiry(backQ.data.expiry) === backExpiry ? backQ.data : undefined;

  const isSample = front?.source === "sample";
  const ivr = useIvRank(symbol);
  const bars = useDailyBars(symbol);
  const today = istDateString();
  const ev = useEvents({ from: today, to: expiry && expiry >= today ? expiry : today, symbol, enabled: !!expiry });

  const closes = useMemo((): { closes: number[] | null; source: string; reason?: string } => {
    if (bars.data && bars.data.length > 0) return { closes: bars.data.map((b) => b.c), source: "Daily closes · Yahoo" };
    // The labelled sample history comes with its own sample bars; only ever used on a sample chain.
    if (isSample && ivr.sampleBars && ivr.sampleBars.length > 0) return { closes: ivr.sampleBars.map((b) => b.c), source: "Daily closes" };
    if (bars.isLoading) return { closes: null, source: "Daily closes", reason: "Loading daily closes…" };
    return { closes: null, source: "Daily closes", reason: "Daily closes are unavailable (the data proxy or Yahoo did not answer)." };
  }, [bars.data, bars.isLoading, isSample, ivr.sampleBars]);

  const events = useMemo((): { list: MarketEvent[] | null; reason?: string } => {
    if (!expiry) return { list: null, reason: "No expiry selected." };
    if (ev.isLoading) return { list: null, reason: "Loading the events calendar…" };
    // On a live chain, never mix in the sample results season: keep the computed schedule only.
    if (!isSample && ev.corporate?.mode === "sample") return { list: ev.events.filter((e) => e.source !== "sample") };
    return { list: ev.events };
  }, [expiry, ev.isLoading, ev.corporate?.mode, ev.events, isSample]);

  const regime = useMemo((): Regime | null => {
    if (!front || !expiry) return null;
    const iv = ivr.isLoading
      ? null
      : {
          rank: ivr.stats.ivRank,
          percentile: ivr.stats.ivPercentile,
          current: ivr.current,
          days: ivr.stats.n,
          insufficient: ivr.stats.insufficient,
          basisLabel: ivr.basisLabel,
          historySummary: ivr.historySummary,
        };
    const eventsSource =
      ev.corporate?.mode === "live" ? "Events calendar · NSE results and macro schedule" : isSample ? "Events calendar" : "Events calendar · macro schedule (NSE results unavailable)";
    return buildRegime({
      symbol,
      expiry,
      spot: front.spotPrice,
      r: getMarketParams().r,
      chain: front.chain,
      chainSource: chainSourceLabel(front.source),
      iv,
      ivReason: ivr.isLoading ? "Loading IV history…" : undefined,
      closes: closes.closes,
      closesSource: closes.source,
      closesReason: closes.reason,
      events: events.list,
      eventsSource,
      eventsReason: events.reason,
    });
  }, [front, expiry, symbol, ivr, closes, events, ev.corporate?.mode, isSample]);

  const engine = useMemo(() => {
    if (!regime || !front) return { rules: null, ranked: [], overBudget: [], failed: [] };
    const rules = evaluateRules(regime, { definedRiskOnly: o.definedRiskOnly });
    const step = front.stepSize > 0 ? front.stepSize : getStrikeStep(symbol);
    const { ideas, failed } = buildIdeas(
      rules.picks,
      {
        symbol,
        spot: front.spotPrice,
        now: new Date(),
        r: getMarketParams().r,
        front: { expiry, chain: front.chain },
        back: back ? { expiry: backExpiry, chain: back.chain } : null,
        lotSize: front.lotSize,
        strikeStep: step,
      },
      regime,
    );
    const { ranked, overBudget } = rankIdeas(ideas, { maxMargin: o.maxMargin });
    return { rules, ranked, overBudget, failed };
  }, [regime, front, back, backExpiry, expiry, symbol, o.definedRiskOnly, o.maxMargin]);

  return {
    chain: front,
    isLoading: frontQ.isLoading || (!!front && !regime),
    settling: ivr.isLoading || bars.isLoading || ev.isLoading,
    isSample,
    expiry,
    regime,
    ...engine,
  };
}
