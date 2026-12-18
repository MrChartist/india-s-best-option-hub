/**
 * Live futures from the proxy's /api/x/futures-live (Dhan quotes): near, next and far contracts
 * plus the underlying's last price, turned into a FuturesDay for today so the end-of-day model
 * (basis, carry, rollover, roll cost, build-up) works on live prices. Pure, unit tested.
 *
 * Units: Dhan sends OI and volume in units (lots × lot size); the futures model works in
 * contracts, so both are divided by each contract's own lot size (it can differ between series).
 */
import { getLotSize } from "@/lib/options";
import type { FuturesDay } from "./model";
import type { SymbolSnapshot } from "./api";

export interface LiveFuturesContract {
  securityId: string;
  expiry: string;
  lotSize: number;
  ltp: number | null;
  prevClose: number | null;
  volumeQty: number;
  oiQty: number;
}

export interface LiveFuturesRow {
  symbol: string;
  spot: number | null;
  spotPrevClose: number | null;
  contracts: LiveFuturesContract[];
}

const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
const posNum = (x: unknown): number | null => {
  const n = num(x);
  return n !== null && n > 0 ? n : null;
};

/** Validate the route payload; malformed rows and contracts are dropped. */
export function parseLiveFutures(data: unknown): LiveFuturesRow[] {
  const list = (data as { symbols?: unknown } | null)?.symbols;
  if (!Array.isArray(list)) return [];
  const out: LiveFuturesRow[] = [];
  for (const r of list) {
    if (!r || typeof r !== "object" || typeof (r as { symbol?: unknown }).symbol !== "string") continue;
    const row = r as Record<string, unknown>;
    const contracts: LiveFuturesContract[] = [];
    for (const c of Array.isArray(row.contracts) ? row.contracts : []) {
      const cc = c as Record<string, unknown>;
      if (typeof cc?.expiry !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(cc.expiry)) continue;
      contracts.push({
        securityId: String(cc.securityId ?? ""),
        expiry: cc.expiry,
        lotSize: posNum(cc.lotSize) ?? 0,
        ltp: posNum(cc.ltp),
        prevClose: posNum(cc.prevClose),
        volumeQty: Math.max(0, num(cc.volumeQty) ?? 0),
        oiQty: Math.max(0, num(cc.oiQty) ?? 0),
      });
    }
    contracts.sort((a, b) => (a.expiry < b.expiry ? -1 : a.expiry > b.expiry ? 1 : 0));
    if (contracts.length === 0) continue;
    out.push({ symbol: row.symbol as string, spot: posNum(row.spot), spotPrevClose: posNum(row.spotPrevClose), contracts: contracts.slice(0, 3) });
  }
  return out;
}

/**
 * Today's FuturesDay from live quotes. `prevDay` is the last end-of-day snapshot (yesterday):
 * OI change is measured against it, and a contract that has not traded today keeps yesterday's
 * price (its last traded price can be weeks old: FINNIFTY's next month showed 24,684.80 against a
 * 28,602 spot).
 */
export function futuresDayFromLive(row: LiveFuturesRow, dateIso: string, prevDay: FuturesDay | null): FuturesDay {
  return {
    symbol: row.symbol,
    date: dateIso,
    underlying: row.spot,
    contracts: row.contracts.map((c) => {
      const lot = c.lotSize > 0 ? c.lotSize : getLotSize(row.symbol, c.expiry) ?? 1;
      const prev = prevDay?.contracts.find((p) => p.expiry === c.expiry) ?? null;
      const oi = Math.round(c.oiQty / lot);
      const traded = c.volumeQty > 0 && c.ltp !== null;
      return {
        expiry: c.expiry,
        price: traded ? c.ltp : prev?.price ?? c.prevClose ?? null,
        oi,
        chgOi: prev ? oi - prev.oi : 0,
        volume: Math.round(c.volumeQty / lot),
      };
    }),
  };
}

/**
 * Overview row with today's live day on top of the end-of-day file. Only when the live day is
 * newer than the saved file; after the evening bhavcopy the file wins.
 */
export function overlayLiveSnapshot(s: SymbolSnapshot, row: LiveFuturesRow | undefined, todayIso: string): SymbolSnapshot {
  if (!row || (s.latest && s.latest.date >= todayIso)) return s;
  const prev = s.latest && s.latest.date < todayIso ? s.latest : s.prev;
  return { symbol: s.symbol, latest: futuresDayFromLive(row, todayIso, prev ?? null), prev: prev ?? null, source: "live" };
}

/** Saved days with today's live day appended (never saved: the store keeps end-of-day files). */
export function withLiveDay(days: FuturesDay[], row: LiveFuturesRow | undefined, todayIso: string): FuturesDay[] {
  if (!row) return days;
  const last = days[days.length - 1];
  if (last && last.date >= todayIso) return days;
  return [...days, futuresDayFromLive(row, todayIso, last ?? null)];
}
