/**
 * Pure maths behind the market-depth panel: building a book from a live full packet or a chain
 * quote, bar scaling, spread and its liquidity verdict, and the buy/sell split. No React here, so
 * every number the panel draws can be unit-tested.
 *
 * Honesty rules: a book is only ever built from what the feed actually sent. A chain quote gives
 * the best level only ("top"); nothing at all gives an empty book ("none"). Levels are never
 * padded or synthesised.
 */
import type { DepthLevel, TickData } from "@/lib/websocketClient";

/** NSE / BSE option tick size in rupees. */
export const OPTION_TICK = 0.05;

/** Spread % of mid at or under which the book is called Tight (matches the chain's liquidity score). */
export const TIGHT_SPREAD_PCT = 2.5;
/** Spread % of mid above which the book is called Wide. Same 5% / 10% bands as the chain's spread column. */
export const WIDE_SPREAD_PCT = 5;
export const VERY_WIDE_SPREAD_PCT = 10;

export interface DepthRow {
  price: number;
  qty: number;
  /** Number of orders at the level; null when the source does not send it (chain quotes). */
  orders: number | null;
}

/**
 * - full: five-level book from the live feed
 * - top: best bid / offer only (option-chain quote)
 * - none: nothing to show
 */
export type DepthKind = "full" | "top" | "none";

/** Where the numbers came from, for the panel's label. */
export type DepthOrigin = "live" | "chain" | "sample" | "none";

export interface DepthBook {
  kind: DepthKind;
  origin: DepthOrigin;
  /** Best first (highest bid first). */
  bids: DepthRow[];
  /** Best first (lowest ask first). */
  asks: DepthRow[];
  /** Exchange-wide pending buy quantity (all levels), when the feed sends it. */
  totalBuyQty: number | null;
  /** Exchange-wide pending sell quantity (all levels), when the feed sends it. */
  totalSellQty: number | null;
  /** Epoch ms of the tick the book came from (live only). */
  asOf?: number;
}

const pos = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;
const nonNeg = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0;

export const EMPTY_BOOK: DepthBook = { kind: "none", origin: "none", bids: [], asks: [], totalBuyQty: null, totalSellQty: null };

/**
 * Five-level book from a live full packet. Levels with no price are dropped (the exchange sends
 * zeros for empty levels). Returns null when the packet carries no usable depth.
 */
export function bookFromTick(tick: Pick<TickData, "depth" | "totalBuyQty" | "totalSellQty" | "timestamp"> | null | undefined): DepthBook | null {
  const depth: DepthLevel[] = Array.isArray(tick?.depth) ? tick!.depth! : [];
  if (depth.length === 0) return null;
  const bids: DepthRow[] = [];
  const asks: DepthRow[] = [];
  for (const l of depth.slice(0, 5)) {
    if (pos(l.bid) && nonNeg(l.bidQty)) bids.push({ price: l.bid, qty: l.bidQty, orders: nonNeg(l.bidOrders) ? l.bidOrders : null });
    if (pos(l.ask) && nonNeg(l.askQty)) asks.push({ price: l.ask, qty: l.askQty, orders: nonNeg(l.askOrders) ? l.askOrders : null });
  }
  if (bids.length === 0 && asks.length === 0) return null;
  bids.sort((a, b) => b.price - a.price);
  asks.sort((a, b) => a.price - b.price);
  return {
    kind: "full",
    origin: "live",
    bids,
    asks,
    totalBuyQty: nonNeg(tick?.totalBuyQty) ? tick!.totalBuyQty! : null,
    totalSellQty: nonNeg(tick?.totalSellQty) ? tick!.totalSellQty! : null,
    asOf: typeof tick?.timestamp === "number" ? tick.timestamp : undefined,
  };
}

export interface TopOfBookQuote {
  bidPrice?: number;
  askPrice?: number;
  bidQty?: number;
  askQty?: number;
}

/**
 * Best bid / offer from an option-chain quote. Quantities stay undefined-as-0 only when the source
 * sent them; a side without a price is left out. Returns EMPTY_BOOK when neither side is quoted.
 */
export function bookFromQuote(q: TopOfBookQuote | null | undefined, origin: "chain" | "sample"): DepthBook {
  if (!q) return EMPTY_BOOK;
  const bids: DepthRow[] = pos(q.bidPrice) ? [{ price: q.bidPrice, qty: nonNeg(q.bidQty) ? q.bidQty : NaN, orders: null }] : [];
  const asks: DepthRow[] = pos(q.askPrice) ? [{ price: q.askPrice, qty: nonNeg(q.askQty) ? q.askQty : NaN, orders: null }] : [];
  if (bids.length === 0 && asks.length === 0) return EMPTY_BOOK;
  return { kind: "top", origin, bids, asks, totalBuyQty: null, totalSellQty: null };
}

/** Prefer a live five-level book; fall back to the chain's top of book; else empty. */
export function resolveBook(tick: Parameters<typeof bookFromTick>[0], quote: TopOfBookQuote | null | undefined, sample: boolean): DepthBook {
  if (!sample) {
    const live = bookFromTick(tick);
    if (live) return live;
  }
  return bookFromQuote(quote, sample ? "sample" : "chain");
}

/**
 * Bar width in percent for each quantity, scaled to the largest quantity on either side so the two
 * sides compare directly. A non-zero quantity never drops below `minPct` so it stays visible.
 */
export function barWidths(qtys: readonly number[], maxQty: number, minPct = 2): number[] {
  if (!pos(maxQty)) return qtys.map(() => 0);
  return qtys.map((q) => (pos(q) ? Math.min(100, Math.max(minPct, (q / maxQty) * 100)) : 0));
}

/** Largest finite quantity in the book (both sides), 0 when none. */
export function maxBookQty(book: Pick<DepthBook, "bids" | "asks">): number {
  let m = 0;
  for (const r of book.bids) if (pos(r.qty) && r.qty > m) m = r.qty;
  for (const r of book.asks) if (pos(r.qty) && r.qty > m) m = r.qty;
  return m;
}

/** Sum of finite quantities on one side (NaN when no level has a quantity). */
export function sideTotal(rows: readonly DepthRow[]): number {
  let sum = 0;
  let any = false;
  for (const r of rows) {
    if (nonNeg(r.qty)) {
      sum += r.qty;
      any = true;
    }
  }
  return any ? sum : NaN;
}

export type SpreadVerdict = "tight" | "ok" | "wide";

export interface SpreadStats {
  bid: number;
  ask: number;
  mid: number;
  /** Ask − bid in rupees. */
  spread: number;
  /** Spread as a percentage of mid. */
  spreadPct: number;
  /** Spread in exchange ticks (rounded). */
  ticks: number;
  verdict: SpreadVerdict;
}

/**
 * Liquidity verdict for a spread. One tick is always Tight: a cheap option cannot quote narrower,
 * so its % spread looks large without being a liquidity problem.
 */
export function spreadVerdict(spreadPct: number, spread?: number, tick = OPTION_TICK): SpreadVerdict | null {
  if (!Number.isFinite(spreadPct) || spreadPct < 0) return null;
  if (typeof spread === "number" && Number.isFinite(spread) && spread <= tick + 1e-9) return "tight";
  if (spreadPct <= TIGHT_SPREAD_PCT) return "tight";
  if (spreadPct <= WIDE_SPREAD_PCT) return "ok";
  return "wide";
}

/** Text colour for a spread %, same bands as the option chain's spread column. */
export function spreadTone(spreadPct: number): string {
  if (!Number.isFinite(spreadPct)) return "";
  return spreadPct > VERY_WIDE_SPREAD_PCT ? "text-bearish" : spreadPct > WIDE_SPREAD_PCT ? "text-warning" : "";
}

/** Spread stats from the best bid and ask; null unless both sides are quoted and not crossed. */
export function spreadStats(bid: number | undefined, ask: number | undefined, tick = OPTION_TICK): SpreadStats | null {
  if (!pos(bid) || !pos(ask) || ask < bid) return null;
  const mid = (bid + ask) / 2;
  const spread = ask - bid;
  const spreadPct = (spread / mid) * 100;
  return { bid, ask, mid, spread, spreadPct, ticks: Math.round(spread / tick), verdict: spreadVerdict(spreadPct, spread, tick) ?? "wide" };
}

export interface BuySellSplit {
  buy: number;
  sell: number;
  /** Whole percent, buyPct + sellPct = 100. */
  buyPct: number;
  sellPct: number;
}

/** Buy vs sell share of total pending quantity; null when both are zero or unknown. */
export function buySellSplit(buy: number | null | undefined, sell: number | null | undefined): BuySellSplit | null {
  const b = nonNeg(buy) ? buy : 0;
  const s = nonNeg(sell) ? sell : 0;
  if (!nonNeg(buy) && !nonNeg(sell)) return null;
  const total = b + s;
  if (total <= 0) return null;
  const buyPct = Math.round((b / total) * 100);
  return { buy: b, sell: s, buyPct, sellPct: 100 - buyPct };
}

/**
 * The split the panel shows and what it covers: the exchange-wide totals when the feed sends them,
 * else the sum of the visible levels, else nothing.
 */
export function bookSplit(book: DepthBook): { split: BuySellSplit; scope: "total" | "levels" | "best" } | null {
  if (book.kind === "full" && (book.totalBuyQty !== null || book.totalSellQty !== null)) {
    const split = buySellSplit(book.totalBuyQty, book.totalSellQty);
    if (split) return { split, scope: "total" };
  }
  const b = sideTotal(book.bids);
  const s = sideTotal(book.asks);
  const split = buySellSplit(Number.isFinite(b) ? b : null, Number.isFinite(s) ? s : null);
  if (!split) return null;
  return { split, scope: book.kind === "full" ? "levels" : "best" };
}

/** Exchange segment for an option on this underlying (BSE for SENSEX / BANKEX / SENSEX50). */
export function optionSegment(symbol: string): "NSE_FNO" | "BSE_FNO" {
  return /^(SENSEX|BANKEX|SENSEX50)$/i.test(symbol) ? "BSE_FNO" : "NSE_FNO";
}

/** A Dhan security id the feed can subscribe to (digits only; NSE identifiers are not). */
export function feedSecurityId(id: string | number | undefined | null): string | null {
  if (id === undefined || id === null) return null;
  const s = String(id).trim();
  return /^\d{1,10}$/.test(s) ? s : null;
}
