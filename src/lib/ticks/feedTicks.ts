/**
 * Live ticks for contracts priced from chain feeds (paper positions and open orders).
 *
 * The chain feeds stay the source of truth; ticks overlay the legs of the contracts held, using
 * the same merge as the option chain, so marks move with the market between chain polls.
 */
import type { OptionData } from "@/lib/mockData";
import { feedSecurityId, optionFeedSegment, tickKey, type InstrumentRef } from "@/lib/instrumentKeys";
import { mergeTicksIntoChain, type TickPatchMap } from "./chainTicks";

/** The fields of a chain feed this module reads (FeedSnapshot in components/positions/helpers). */
export interface TickableFeed {
  symbol: string;
  expiry: string;
  expiryMatch: boolean;
  spot: number;
  chain: OptionData[];
  source: string;
  stale: boolean;
  asOf: number;
  loading: boolean;
}

export interface HeldContract {
  symbol: string;
  expiry: string;
  strike: number;
  type: "CE" | "PE";
}

/** Only a fresh Dhan chain carries feed security ids worth subscribing. */
export function feedTickable(f: TickableFeed | undefined): f is TickableFeed {
  return !!f && !f.loading && f.expiryMatch && f.source === "dhan" && !f.stale && f.chain.length > 0;
}

/** Feed instruments for the held contracts (deduplicated, at most `cap`). */
export function contractTickRefs(
  contracts: readonly HeldContract[],
  feedFor: (c: HeldContract) => TickableFeed | undefined,
  cap = 200,
): InstrumentRef[] {
  const out: InstrumentRef[] = [];
  const seen = new Set<string>();
  for (const c of contracts) {
    if (out.length >= cap) break;
    const f = feedFor(c);
    if (!feedTickable(f)) continue;
    const row = f.chain.find((r) => r.strikePrice === c.strike);
    const id = feedSecurityId((c.type === "CE" ? row?.ce : row?.pe)?.securityId);
    if (!id) continue;
    const segment = optionFeedSegment(c.symbol);
    const key = tickKey(segment, id);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ exchangeSegment: segment, securityId: id });
  }
  return out;
}

/**
 * The feeds with ticks merged into their chains. Feeds no tick touched keep their identity, and
 * with nothing to merge the input record itself is returned.
 */
export function applyTicksToFeeds<F extends TickableFeed>(feeds: Record<string, F>, patches: TickPatchMap): Record<string, F> {
  if (patches.size === 0) return feeds;
  let out: Record<string, F> | null = null;
  for (const [k, f] of Object.entries(feeds)) {
    if (!feedTickable(f)) continue;
    const merged = mergeTicksIntoChain(f.chain, patches, { symbol: f.symbol, spot: f.spot, expiry: f.expiry, asOf: f.asOf });
    if (merged.chain === f.chain) continue;
    out ??= { ...feeds };
    out[k] = { ...f, chain: merged.chain };
  }
  return out ?? feeds;
}
