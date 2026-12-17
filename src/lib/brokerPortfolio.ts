/**
 * Read-only broker portfolio: Dhan positions, funds and today's trades through the proxy's existing
 * trading GET endpoints (positions, funds, trades), mapped onto the app's own types.
 *
 * Nothing here places, modifies or cancels anything. Every value carries the moment it was read, and
 * the UI labels it "Broker · as of hh:mm:ss" (brokerAsOfLabel). Figures Dhan does not report stay
 * null and are shown as "—"; they are never estimated.
 *
 * Dhan field names (v2 portfolio/funds/trade-book docs, the same ones server/brokers/dhanContract.mjs
 * maps): positions carry netQty (signed units), buyAvg/sellAvg/costPrice, realizedProfit,
 * unrealizedProfit, drvExpiryDate/drvOptionType ("CALL"/"PUT")/drvStrikePrice and no LTP; /fundlimit
 * spells `availabelBalance`; trades carry orderId, exchangeTradeId, tradedQuantity, tradedPrice and
 * exchangeTime (IST).
 */
import { getDhanEndpoint } from "./dhanProxyClient";
import { parseDateTime, parseInstrument, type JournalFill } from "./journal";
import { formatTimeIST, getLotSize, istDateString, type Exchange } from "./options";
import type { TrackedPosition } from "./positionStore";

export type BrokerInstrumentType = "CE" | "PE" | "FUT" | "EQ";

export interface BrokerPosition {
  /** `${exchangeSegment}:${securityId}:${productType}`: one row per product, as Dhan reports it. */
  id: string;
  securityId: string;
  exchangeSegment: string;
  exchange: Exchange;
  tradingSymbol: string;
  productType: string;
  underlying: string | null;
  type: BrokerInstrumentType;
  strike: number | null;
  /** ISO yyyy-mm-dd; null for equity. */
  expiry: string | null;
  /** Signed units: + long, − short, 0 flat. */
  netQty: number;
  side: "BUY" | "SELL" | null;
  /** Average price of the open side (cost price when flat). */
  avgPrice: number | null;
  /** Derived from unrealised P&L (Dhan sends no LTP): avg + unrealised / netQty. Null when flat. */
  ltp: number | null;
  realisedPnl: number | null;
  unrealisedPnl: number | null;
  closed: boolean;
}

export interface BrokerFunds {
  available: number | null;
  used: number | null;
  sodLimit: number | null;
  collateral: number | null;
  withdrawable: number | null;
}

export interface BrokerTrade {
  orderId: string;
  tradeId: string;
  securityId: string;
  exchangeSegment: string;
  tradingSymbol: string;
  side: "BUY" | "SELL";
  qty: number;
  price: number;
  /** IST date of the fill, ISO. */
  date: string | null;
  ts: number | null;
  productType: string;
  drvExpiryDate?: string | null;
  drvOptionType?: string | null;
  drvStrikePrice?: number | null;
}

/** A value read from the broker and the moment it was read. */
export interface BrokerReading<T> {
  data: T;
  asOf: number;
  source: "dhan";
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const str = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
const list = (raw: unknown): Record<string, unknown>[] => {
  const arr = Array.isArray(raw) ? raw : Array.isArray((raw as { data?: unknown })?.data) ? (raw as { data: unknown[] }).data : [];
  return arr.filter((x): x is Record<string, unknown> => !!x && typeof x === "object");
};

const exchangeOf = (seg: string): Exchange => (seg.startsWith("BSE") ? "BSE" : "NSE");

/** "Broker · as of 10:15:03" (IST). */
export function brokerAsOfLabel(asOf: number | null | undefined): string {
  if (!asOf || !Number.isFinite(asOf)) return "Broker · not read yet";
  return `Broker · as of ${formatTimeIST(asOf, { seconds: true }).replace(/\s*IST$/, "")}`;
}

/** Contract terms from Dhan's derivative fields, falling back to the trading symbol. */
function contractOf(r: Record<string, unknown>): { underlying: string | null; type: BrokerInstrumentType; strike: number | null; expiry: string | null } {
  const seg = str(r.exchangeSegment);
  const sym = str(r.tradingSymbol);
  const opt = str(r.drvOptionType).toUpperCase();
  const expRaw = str(r.drvExpiryDate).slice(0, 10);
  const exp = /^\d{4}-\d{2}-\d{2}$/.test(expRaw) && !expRaw.startsWith("0001") ? expRaw : null;
  const parsed = sym ? parseInstrument(sym) : null;
  if (!seg.includes("FNO") && !seg.startsWith("MCX") && !parsed) {
    return { underlying: sym || null, type: "EQ", strike: null, expiry: null };
  }
  const type: BrokerInstrumentType = opt === "CALL" || opt === "CE" ? "CE" : opt === "PUT" || opt === "PE" ? "PE" : parsed?.type ?? (seg.includes("FNO") ? "FUT" : "EQ");
  const strike = type === "CE" || type === "PE" ? num(r.drvStrikePrice) ?? parsed?.strike ?? null : null;
  return {
    underlying: parsed?.underlying ?? (sym.split("-")[0] || null),
    type,
    strike: strike !== null && strike > 0 ? strike : null,
    expiry: exp ?? parsed?.expiry ?? null,
  };
}

export function mapDhanPositions(raw: unknown): BrokerPosition[] {
  return list(raw).map((p) => {
    const seg = str(p.exchangeSegment);
    const netQty = num(p.netQty) ?? 0;
    const unrealised = num(p.unrealizedProfit);
    const avg = netQty > 0 ? num(p.buyAvg) : netQty < 0 ? num(p.sellAvg) : num(p.costPrice);
    const c = contractOf(p);
    const ltp = netQty !== 0 && avg !== null && unrealised !== null ? Math.round((avg + unrealised / netQty) * 100) / 100 : null;
    return {
      id: `${seg}:${str(p.securityId)}:${str(p.productType)}`,
      securityId: str(p.securityId),
      exchangeSegment: seg,
      exchange: exchangeOf(seg),
      tradingSymbol: str(p.tradingSymbol),
      productType: str(p.productType),
      ...c,
      netQty,
      side: netQty > 0 ? "BUY" : netQty < 0 ? "SELL" : null,
      avgPrice: avg,
      ltp,
      realisedPnl: num(p.realizedProfit),
      unrealisedPnl: unrealised,
      closed: netQty === 0 || str(p.positionType) === "CLOSED",
    };
  });
}

export function mapDhanFunds(raw: unknown): BrokerFunds {
  const f = (raw && typeof raw === "object" && "data" in (raw as object) && !Array.isArray((raw as { data: unknown }).data) ? (raw as { data: unknown }).data : raw) as Record<string, unknown> | null;
  return {
    available: num(f?.availabelBalance ?? f?.availableBalance),
    used: num(f?.utilizedAmount),
    sodLimit: num(f?.sodLimit),
    collateral: num(f?.collateralAmount),
    withdrawable: num(f?.withdrawableBalance),
  };
}

export function mapDhanTrades(raw: unknown): BrokerTrade[] {
  const out: BrokerTrade[] = [];
  for (const t of list(raw)) {
    const qty = num(t.tradedQuantity);
    const price = num(t.tradedPrice);
    const orderId = str(t.orderId);
    const tradeId = str(t.exchangeTradeId);
    if (!orderId || !tradeId || !(qty !== null && qty > 0) || price === null) continue;
    const when = parseDateTime(str(t.exchangeTime) || str(t.updateTime) || str(t.createTime));
    out.push({
      orderId,
      tradeId,
      securityId: str(t.securityId),
      exchangeSegment: str(t.exchangeSegment),
      tradingSymbol: str(t.tradingSymbol),
      side: t.transactionType === "SELL" ? "SELL" : "BUY",
      qty,
      price,
      date: when?.date ?? null,
      ts: when?.ts ?? null,
      productType: str(t.productType),
      drvExpiryDate: t.drvExpiryDate == null ? null : str(t.drvExpiryDate),
      drvOptionType: t.drvOptionType == null ? null : str(t.drvOptionType),
      drvStrikePrice: num(t.drvStrikePrice),
    });
  }
  return out;
}

// ── Position Tracker mapping ──

export interface BrokerTrackedPosition extends TrackedPosition {
  /** Rows from the broker are read-only: no edit, close or delete. */
  readOnly: true;
  broker: "dhan";
  brokerId: string;
  asOf: number;
}

export interface TrackerMapping {
  rows: BrokerTrackedPosition[];
  /** Open positions the tracker cannot show (futures, equity, unknown lot size), with the reason. */
  skipped: Array<{ tradingSymbol: string; reason: string }>;
}

/**
 * Open option positions as Position Tracker rows. Lots come from the shared contract table
 * (getLotSize, dated); a symbol without a known lot size is skipped, not guessed.
 */
export function toTrackerPositions(positions: BrokerPosition[], asOf: number): TrackerMapping {
  const rows: BrokerTrackedPosition[] = [];
  const skipped: TrackerMapping["skipped"] = [];
  for (const p of positions) {
    if (p.closed || p.netQty === 0) continue;
    if ((p.type !== "CE" && p.type !== "PE") || !p.underlying || !p.expiry || p.strike === null) {
      skipped.push({ tradingSymbol: p.tradingSymbol, reason: p.type === "FUT" ? "Futures are not tracked here" : p.type === "EQ" ? "Equity is not tracked here" : "Contract terms missing" });
      continue;
    }
    const lotSize = getLotSize(p.underlying, p.expiry);
    const qty = Math.abs(p.netQty);
    if (!lotSize || qty % lotSize !== 0) {
      skipped.push({ tradingSymbol: p.tradingSymbol, reason: lotSize ? `Quantity ${qty} is not a whole number of ${lotSize}-unit lots` : "Lot size unknown" });
      continue;
    }
    const entry = p.avgPrice ?? 0;
    const pnl = p.unrealisedPnl ?? 0;
    const cost = entry * qty;
    rows.push({
      id: `broker:dhan:${p.id}`,
      symbol: p.underlying,
      type: p.type,
      action: p.netQty > 0 ? "BUY" : "SELL",
      strike: p.strike,
      lots: qty / lotSize,
      lotSize,
      entryPrice: entry,
      currentPrice: p.ltp ?? entry,
      entryDate: "Broker",
      entryDateIso: istDateString(new Date(asOf)),
      expiry: p.expiry,
      pnl,
      pnlPercent: cost > 0 ? (pnl / cost) * 100 : 0,
      delta: 0,
      theta: 0,
      iv: 0,
      source: "live",
      tag: "Dhan",
      readOnly: true,
      broker: "dhan",
      brokerId: p.id,
      asOf,
    });
  }
  return { rows, skipped };
}

// ── Journal import ──

/** Dedupe key: order id + trade id. */
export const brokerFillKey = (orderId: string | undefined, tradeId: string): string => `${orderId ?? ""}|${tradeId}`;

/** Today's (or every) Dhan trade as a journal fill, id `dhan:<orderId>:<tradeId>`. Equity fills are left out. */
export function brokerTradesToFills(trades: BrokerTrade[], onlyDate?: string): { fills: JournalFill[]; skipped: number } {
  const fills: JournalFill[] = [];
  let skipped = 0;
  for (const t of trades) {
    if (onlyDate && t.date !== onlyDate) continue;
    const c = contractOf(t as unknown as Record<string, unknown>);
    if (c.type === "EQ" || !c.underlying || !c.expiry || !t.date) {
      skipped++;
      continue;
    }
    fills.push({
      id: `dhan:${t.orderId}:${t.tradeId}`,
      source: "dhan",
      orderId: t.orderId,
      underlying: c.underlying,
      expiry: c.expiry,
      strike: c.type === "FUT" ? 0 : c.strike ?? 0,
      type: c.type,
      side: t.side,
      qty: t.qty,
      price: t.price,
      date: t.date,
      ts: t.ts,
      exchange: exchangeOf(t.exchangeSegment),
      label: t.tradingSymbol,
    });
  }
  return { fills, skipped };
}

/** Order id + trade id of a journal fill: `dhan:<order>:<trade>` from the API, `dhan:<trade>` (plus orderId) from a CSV. */
function keyOfFill(f: JournalFill): string | null {
  if (f.source !== "dhan") return null;
  const rest = f.id.replace(/^dhan:/, "");
  const parts = rest.split(":");
  const tradeId = parts.length > 1 ? parts.slice(1).join(":") : parts[0];
  const orderId = parts.length > 1 ? parts[0] : f.orderId;
  return brokerFillKey(orderId, tradeId);
}

/**
 * Split incoming broker fills into new ones and duplicates of what the journal already holds (an
 * earlier API import or a Dhan CSV export of the same trades), by order id + trade id.
 */
export function dedupeBrokerFills(existing: JournalFill[], incoming: JournalFill[]): { fresh: JournalFill[]; duplicates: JournalFill[] } {
  const seen = new Set<string>();
  for (const f of existing) {
    const k = keyOfFill(f);
    if (k) seen.add(k);
    // A CSV row (id `dhan:<trade>`) may carry the exchange's order number rather than Dhan's order
    // id, so it also matches on the trade id alone.
    if (k && !f.id.slice(5).includes(":")) seen.add(`|${f.id.slice(5)}`);
  }
  const fresh: JournalFill[] = [];
  const duplicates: JournalFill[] = [];
  for (const f of incoming) {
    const k = keyOfFill(f);
    const tradeOnly = k ? `|${k.split("|")[1]}` : null;
    if (k && (seen.has(k) || (tradeOnly && seen.has(tradeOnly)))) duplicates.push(f);
    else {
      fresh.push(f);
      if (k) seen.add(k);
    }
  }
  return { fresh, duplicates };
}

// ── Reads through the proxy (GET, never cached by the proxy) ──

export async function fetchBrokerPositions(): Promise<BrokerReading<BrokerPosition[]>> {
  const raw = await getDhanEndpoint<unknown>("positions");
  return { data: mapDhanPositions(raw), asOf: Date.now(), source: "dhan" };
}

export async function fetchBrokerFunds(): Promise<BrokerReading<BrokerFunds>> {
  const raw = await getDhanEndpoint<unknown>("funds");
  return { data: mapDhanFunds(raw), asOf: Date.now(), source: "dhan" };
}

export async function fetchBrokerTrades(): Promise<BrokerReading<BrokerTrade[]>> {
  const raw = await getDhanEndpoint<unknown>("trades");
  return { data: mapDhanTrades(raw), asOf: Date.now(), source: "dhan" };
}
