/**
 * Small option-chain slices recorded from the live Dhan feed (market data only). Dhan reports
 * volume and OI in units (lots × lot size), which several defects tripped over.
 */
import type { OptionData } from "@/lib/mockData";
import type { ChainSnapshot, StrikeSnap } from "@/lib/snapshotStore";
import raw from "./fixtures/liveChains.dhan.json";

export interface LiveChainFixture {
  asOf: number;
  source: string;
  spot: number;
  expiry: string;
  lotSize: number;
  chain: OptionData[];
}

type Key = "NIFTY" | "NIFTY_LATER" | "SENSEX" | "RELIANCE";

export function liveChain(key: Key): LiveChainFixture {
  const f = (raw as unknown as Record<Key, LiveChainFixture>)[key];
  return { ...f, chain: structuredClone(f.chain) };
}

/** The fixture as a recorder snapshot (what the flow tape diffs). */
export function liveSnapshot(key: Key, symbol = key.split("_")[0]): ChainSnapshot {
  const f = liveChain(key);
  const rows: StrikeSnap[] = [];
  for (const r of f.chain) {
    for (const [side, leg] of [["CE", r.ce], ["PE", r.pe]] as const) {
      rows.push({ strike: r.strikePrice, side, ltp: leg.ltp, oi: leg.oi, vol: leg.volume, iv: leg.iv, bid: leg.bidPrice, ask: leg.askPrice });
    }
  }
  return { id: `${symbol}|${f.expiry}|${f.asOf}`, symbol, expiry: f.expiry, ts: f.asOf, spot: f.spot, rows };
}
