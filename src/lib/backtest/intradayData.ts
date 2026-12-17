/**
 * Read recorded option-chain snapshots from this device for the intraday backtester.
 *
 * Only the nearest unexpired expiry of each recorded day is read (that is the contract the intraday
 * rules trade), so a month of recording stays a modest read. Nothing is fetched from the network and
 * nothing is generated: if the recorder never ran, the result is empty.
 */
import { STORE_CHAIN_SNAPSHOTS, isIndexedDBAvailable, openMarketDB } from "@/lib/localDatabase";
import { istDateString, toISTDate } from "@/lib/options";
import { getSnapshots, type ChainSnapshot } from "@/lib/snapshotStore";

export interface SnapshotIndex {
  /** Symbols with any stored snapshot. */
  symbols: string[];
  /** For the requested symbol: IST date → expiries recorded that day. */
  days: Map<string, Set<string>>;
}

/** Parse a snapshot id "SYMBOL|EXPIRY|ts". */
export function parseSnapshotId(id: unknown): { symbol: string; expiry: string; ts: number } | null {
  if (typeof id !== "string") return null;
  const parts = id.split("|");
  if (parts.length !== 3) return null;
  const ts = Number(parts[2]);
  return parts[0] && parts[1] && Number.isFinite(ts) ? { symbol: parts[0], expiry: parts[1], ts } : null;
}

/** Group snapshot ids of one symbol into IST day → expiries. Pure; exported for tests. */
export function indexIds(ids: unknown[], symbol: string): SnapshotIndex {
  const sym = symbol.toUpperCase();
  const symbols = new Set<string>();
  const days = new Map<string, Set<string>>();
  for (const raw of ids) {
    const p = parseSnapshotId(raw);
    if (!p) continue;
    symbols.add(p.symbol);
    if (p.symbol !== sym) continue;
    const d = istDateString(new Date(p.ts));
    const set = days.get(d) ?? new Set<string>();
    set.add(p.expiry);
    days.set(d, set);
  }
  return { symbols: [...symbols].sort(), days };
}

/** The expiry the intraday rules trade on each day: the nearest one on or after it. */
export function nearestExpiryByDay(days: Map<string, Set<string>>): Array<{ date: string; expiry: string }> {
  const out: Array<{ date: string; expiry: string }> = [];
  for (const [date, set] of [...days.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const e = [...set].filter((x) => x >= date).sort()[0];
    if (e) out.push({ date, expiry: e });
  }
  return out;
}

async function allIds(): Promise<unknown[]> {
  if (!isIndexedDBAvailable()) return [];
  let d: IDBDatabase;
  try {
    d = await openMarketDB();
  } catch {
    return [];
  }
  if (!d.objectStoreNames.contains(STORE_CHAIN_SNAPSHOTS)) return [];
  const tx = d.transaction(STORE_CHAIN_SNAPSHOTS, "readonly");
  return new Promise<unknown[]>((resolve, reject) => {
    const req = tx.objectStore(STORE_CHAIN_SNAPSHOTS).getAllKeys();
    req.onsuccess = () => resolve(req.result as unknown[]);
    req.onerror = () => reject(req.error);
  });
}

export interface IntradayLoad {
  snapshots: ChainSnapshot[];
  /** Symbols with any recording on this device (to suggest another symbol). */
  symbolsRecorded: string[];
  /** Recorded days for the requested symbol. */
  days: number;
}

/** Load the snapshots the intraday backtest needs for `symbol`. */
export async function loadIntradaySnapshots(symbol: string, o: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {}): Promise<IntradayLoad> {
  const idx = indexIds(await allIds(), symbol);
  const plan = nearestExpiryByDay(idx.days);
  const snapshots: ChainSnapshot[] = [];
  let done = 0;
  for (const { date, expiry } of plan) {
    if (o.signal?.aborted) break;
    const from = toISTDate(date, "00:00").getTime();
    const list = await getSnapshots(symbol, expiry, from, from + 86_400_000 - 1);
    snapshots.push(...list);
    o.onProgress?.(++done, plan.length);
  }
  return { snapshots, symbolsRecorded: idx.symbols, days: idx.days.size };
}

export interface SnapshotAvailability {
  /** Recorded days for the symbol that the intraday rules can trade (an unexpired contract that day). */
  days: number;
  /** Symbols with any recording on this device. */
  symbolsRecorded: string[];
}

/** Cheap check (snapshot ids only) of whether `symbol` has anything to replay, before a run. */
export async function intradayAvailability(symbol: string): Promise<SnapshotAvailability> {
  const idx = indexIds(await allIds(), symbol);
  return { days: nearestExpiryByDay(idx.days).length, symbolsRecorded: idx.symbols };
}
