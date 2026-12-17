/**
 * Past-date builder (replay): the option chains for a symbol as they were on an earlier day, read
 * only from data already stored on this device.
 *
 *  1. Chain snapshots this browser recorded (src/lib/snapshotStore.ts): the last snapshot at or
 *     before the chosen time on that day, per expiry.
 *  2. Otherwise the NSE F&O bhavcopy close for that day, if the backtest cache already holds it
 *     (src/lib/backtest/data.ts). Nothing is downloaded here.
 *
 * When neither has the day, the result says so. Prices are never modelled or filled in.
 */
import type { OptionData } from "@/lib/mockData";
import { enrichChain, formatDateIST, formatTimeIST, getExpiries, getMarketParams, isTradingDay, isValidIsoDate, normalizeExpiry, toISTDate } from "@/lib/options";
import { getSnapshots, snapshotToChain, type ChainSnapshot } from "@/lib/snapshotStore";
import type { EodDay } from "@/lib/backtest/types";

export type ReplaySource = "snapshots" | "bhavcopy";

export const REPLAY_SOURCE_LABEL: Record<ReplaySource, string> = {
  snapshots: "Chain snapshots recorded in this browser",
  bhavcopy: "NSE F&O bhavcopy close (cached on this device)",
};

export interface ReplayReader {
  /** Stored chain snapshots for one symbol and expiry between two epoch-ms times. */
  snapshots(symbol: string, expiry: string, fromTs: number, toTs: number): Promise<ChainSnapshot[]>;
  /** The cached end-of-day record for a symbol and date, or null. Must not download. */
  eod?(symbol: string, date: string): Promise<EodDay | null>;
}

export interface ReplayData {
  symbol: string;
  /** IST trading date (yyyy-mm-dd). */
  date: string;
  /** The moment the prices are from. */
  at: Date;
  spot: number;
  /** Chains by expiry (ISO), only expiries that were stored for that day. */
  chains: Map<string, OptionData[]>;
  expiries: string[];
  source: ReplaySource;
}

export type ReplayResult =
  | { status: "ok"; data: ReplayData }
  | { status: "no-data"; message: string }
  | { status: "invalid"; message: string };

export interface ReplayRequest {
  symbol: string;
  date: string;
  /** IST time on that day, "HH:MM" (default the 15:30 close). */
  time?: string;
  /** Today's IST date: only earlier days can be replayed. */
  today: string;
  /** Expiries to look for besides the calendar ones (for example the legs' own). */
  extraExpiries?: string[];
  reader: ReplayReader;
}

/** "As of 12 Dec 2026, 15:29 IST" */
export function replayLabel(d: Pick<ReplayData, "at">): string {
  return `As of ${formatDateIST(d.at)}, ${formatTimeIST(d.at)}`;
}

/** Expiries that could have been listed on `date`: the calendar ones plus any extras on or after it. */
export function replayCandidateExpiries(symbol: string, date: string, extra: string[] = []): string[] {
  const from = toISTDate(date, "09:00");
  const cal = getExpiries(symbol, from, 6).map((e) => e.date);
  const more = extra.map((e) => normalizeExpiry(e)).filter((e): e is string => !!e && e >= date);
  return Array.from(new Set([...cal, ...more])).sort();
}

function eodToChain(day: EodDay, expiry: string, at: Date): OptionData[] | null {
  const c = day.chains.find((x) => x.expiry === expiry);
  if (!c) return null;
  const rows: OptionData[] = [];
  const leg = (px: number | null) => ({ ltp: px ?? 0, oi: 0, oiChange: 0, volume: 0, iv: 0, delta: 0, gamma: 0, theta: 0, vega: 0, bidPrice: 0, askPrice: 0 });
  c.strikes.forEach((k, i) => {
    if (c.ce[i] === null && c.pe[i] === null) return;
    rows.push({ strikePrice: k, ce: leg(c.ce[i]), pe: leg(c.pe[i]) });
  });
  if (rows.length === 0) return null;
  // IVs are solved from the closes with Black-76 (the same solver the live chain uses).
  return enrichChain(rows, { expiry, now: at, spot: day.spot, r: getMarketParams().r });
}

export async function loadReplay(req: ReplayRequest): Promise<ReplayResult> {
  const { symbol, date, today, reader } = req;
  if (!isValidIsoDate(date)) return { status: "invalid", message: "Pick a valid date." };
  if (date >= today) return { status: "invalid", message: "Pick a day before today. Today's prices are on the live builder." };
  if (!isTradingDay(date)) return { status: "no-data", message: `${formatDateIST(date)} was not a trading day, so there are no prices for it.` };
  const time = /^\d{2}:\d{2}$/.test(req.time ?? "") ? (req.time as string) : "15:30";
  const dayStart = toISTDate(date, "09:00").getTime();
  const target = toISTDate(date, time).getTime();
  const expiries = replayCandidateExpiries(symbol, date, req.extraExpiries);

  // 1. Recorded snapshots: the last one at or before the target time, per expiry.
  const chains = new Map<string, OptionData[]>();
  let front: ChainSnapshot | null = null;
  for (const e of expiries) {
    let snaps: ChainSnapshot[] = [];
    try {
      snaps = await reader.snapshots(symbol, e, dayStart, target);
    } catch {
      snaps = [];
    }
    const last = snaps.filter((s) => s.ts <= target && s.rows.length > 0).sort((a, b) => a.ts - b.ts).pop();
    if (!last) continue;
    chains.set(e, snapshotToChain(last));
    // Spot and time come from the nearest expiry that has a snapshot with a spot.
    if (!front && last.spot > 0) front = last;
  }
  if (chains.size > 0 && front) {
    return { status: "ok", data: { symbol, date, at: new Date(front.ts), spot: front.spot, chains, expiries: [...chains.keys()].sort(), source: "snapshots" } };
  }

  // 2. A cached bhavcopy day (end of day only).
  let day: EodDay | null = null;
  try {
    day = reader.eod ? await reader.eod(symbol, date) : null;
  } catch {
    day = null;
  }
  if (day && day.spot > 0 && day.chains.length) {
    const close = toISTDate(date, "15:30");
    const eodChains = new Map<string, OptionData[]>();
    for (const c of day.chains) {
      if (c.expiry < date) continue;
      const chain = eodToChain(day, c.expiry, close);
      if (chain) eodChains.set(c.expiry, chain);
    }
    if (eodChains.size) {
      return { status: "ok", data: { symbol, date, at: close, spot: day.spot, chains: eodChains, expiries: [...eodChains.keys()].sort(), source: "bhavcopy" } };
    }
  }

  return {
    status: "no-data",
    message: `No stored prices for ${symbol} on ${formatDateIST(date)}. Replay only uses chain snapshots this browser recorded or NSE bhavcopy files already cached by the backtester, and neither has that day.`,
  };
}

/** The reader the page uses: IndexedDB snapshots and the backtest's cached bhavcopy days. */
export function defaultReplayReader(): ReplayReader {
  return {
    snapshots: (symbol, expiry, fromTs, toTs) => getSnapshots(symbol, expiry, fromTs, toTs),
    async eod(symbol, date) {
      const { indexedDbCache } = await import("@/lib/backtest/data");
      const hit = await indexedDbCache().get(symbol, date);
      return hit?.day ?? null;
    },
  };
}
