/**
 * Option chain for the dashboard summary tiles (KeyMetrics: PCR and max pain).
 *
 * Same result shape and fallbacks as useLiveOptionChain (live chain → last-good copy → labelled
 * sample), but it polls every 30 s while live instead of every 3 s and asks the proxy for the
 * "background" lane of the Dhan option-chain queue, so the dashboard never delays the chain a user
 * has open on another page. It has its own query key, so the Option Chain page keeps its 3 s poll.
 */
import { useQuery } from "@tanstack/react-query";
import { buildSampleChainData, isLiveSession, type OptionChainHookData } from "@/hooks/useMarketData";
import { shouldTryProxy } from "@/lib/api/proxyClient";
import { fetchLiveOptionChain } from "@/lib/marketApi";
import { fallbackReason, summaryChainRefetchInterval } from "@/lib/marketData/policy";
import { getLotSize, maxPain, modalStrikeStep, normalizeExpiry } from "@/lib/options";

export async function loadDashChain(symbol: string): Promise<OptionChainHookData> {
  let reason = "Proxy offline";
  if (shouldTryProxy()) {
    try {
      const result = await fetchLiveOptionChain(symbol, undefined, { priority: "background" });
      const exp = result.expiry || result.expiries[0]?.value || "";
      return {
        chain: result.chain,
        spotPrice: result.spotPrice,
        expiries: result.expiries,
        expiry: normalizeExpiry(exp) || exp,
        lotSize: getLotSize(symbol, exp || undefined) ?? 1,
        stepSize: modalStrikeStep(result.chain, result.spotPrice),
        maxPain: result.chain.length > 0 ? maxPain(result.chain) : 0,
        totalCEOI: result.totalCEOI,
        totalPEOI: result.totalPEOI,
        isLive: !result.stale && isLiveSession(),
        afterHours: result.afterHours || result.stale || !isLiveSession(),
        source: result.stale ? "cache" : result.source,
        cachedAt: result.cachedAt,
        asOf: result.asOf,
        stale: result.stale,
        reason: result.stale ? `Last saved ${result.source.toUpperCase()} chain` : undefined,
      };
    } catch (e) {
      const why = fallbackReason(e, "");
      reason = why === "Proxy offline" || why === "Proxy timed out" ? why : "Live sources returned no chain";
    }
  }
  return buildSampleChainData(symbol, undefined, reason);
}

export function useDashChain(symbol: string) {
  return useQuery({
    queryKey: ["dash-option-chain", symbol],
    queryFn: () => loadDashChain(symbol),
    refetchInterval: (query) => summaryChainRefetchInterval(query.state.data),
    staleTime: 10_000,
    retry: 1,
  });
}
