/**
 * Tick-live option chain: the pure half.
 *
 *   Dhan full packets (via proxy /ws) → TickPatch per instrument → mergeTicksIntoChain(REST chain)
 *
 * The REST chain stays the base. A tick only overwrites the fields the feed actually carries for
 * an option (LTP, best bid / ask from depth, volume, OI), so IV and Greeks keep their REST values.
 * IV is re-solved locally only for legs whose LTP moved, anchored to the REST IV so a tick never
 * swaps Dhan's model for ours. Rows and legs that no tick touched keep their object identity, so
 * memoised rows downstream do not re-render.
 *
 * No React and no DOM here (unit tested in src/lib/ticks/__tests__).
 */
import type { OptionData } from "@/lib/mockData";
import type { OptionLegDataExt } from "@/lib/types/market";
import type { TickData } from "@/lib/websocketClient";
import { feedSecurityId, optionFeedSegment, tickKey, type InstrumentRef } from "@/lib/instrumentKeys";
import { chainForward, getDividendYield, getMarketParams, impliedVol76, timeToExpiryYears, type OptionType } from "@/lib/options";

/** Strikes either side of ATM that are subscribed by default. */
export const CHAIN_TICK_WINDOW = 15;
/** Most instruments one page subscribes (two legs per strike). */
export const CHAIN_TICK_CAP = 200;
/** NSE / BSE option tick size. An LTP change smaller than this is float noise, not a move. */
export const OPTION_TICK_SIZE = 0.05;

/** The latest feed values for one instrument. Only fields the feed sent are present. */
export interface TickPatch {
  /** "segment:securityId" */
  key: string;
  ltp?: number;
  bid?: number;
  ask?: number;
  bidQty?: number;
  askQty?: number;
  volume?: number;
  oi?: number;
  prevClose?: number;
  prevOI?: number;
  /** Epoch ms the tick was received (the newest field's time). */
  at: number;
}

export type TickPatchMap = ReadonlyMap<string, TickPatch>;

/** A leg as merged from ticks: `ivFromTick` marks an IV re-solved locally from a ticked LTP. */
export type TickedLeg = OptionLegDataExt & { ivFromTick?: boolean; oiChangeUnknown?: boolean };

const fin = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const pos = (x: unknown): x is number => fin(x) && x > 0;
const nonNeg = (x: unknown): x is number => fin(x) && x >= 0;

/** The option fields one feed tick carries, or null when it carries none. */
export function tickToPatch(t: TickData, receivedAt: number = t.timestamp ?? Date.now()): TickPatch | null {
  const p: TickPatch = { key: t.key, at: receivedAt };
  let any = false;
  const set = <K extends keyof TickPatch>(k: K, v: TickPatch[K]) => {
    p[k] = v;
    any = true;
  };
  if (pos(t.ltp)) set("ltp", t.ltp);
  if (t.type === "quote" || t.type === "full") {
    if (nonNeg(t.volume)) set("volume", t.volume);
  }
  if ((t.type === "oi" || t.type === "full") && nonNeg(t.oi)) set("oi", t.oi);
  if (t.type === "prevClose") {
    if (pos(t.prevClose)) set("prevClose", t.prevClose);
    if (nonNeg(t.prevOI)) set("prevOI", t.prevOI);
  }
  const best = t.depth?.[0];
  if (best) {
    if (pos(best.bid)) {
      set("bid", best.bid);
      if (nonNeg(best.bidQty)) set("bidQty", best.bidQty);
    }
    if (pos(best.ask)) {
      set("ask", best.ask);
      if (nonNeg(best.askQty)) set("askQty", best.askQty);
    }
  }
  return any ? p : null;
}

/** Fold a newer patch into an older one: newer fields win, missing fields keep the older value. */
export function accumulatePatch(prev: TickPatch | undefined, next: TickPatch): TickPatch {
  if (!prev) return next;
  const out: TickPatch = { ...prev, at: Math.max(prev.at, next.at) };
  for (const k of Object.keys(next) as Array<keyof TickPatch>) {
    if (k === "at" || next[k] === undefined) continue;
    (out as unknown as Record<string, unknown>)[k] = next[k];
  }
  return out;
}

export interface ChainInstruments {
  refs: InstrumentRef[];
  /** key → which leg it prices */
  legByKey: Map<string, { strike: number; type: OptionType }>;
}

/**
 * Instruments to subscribe for a chain: legs with a Dhan feed id within ±`window` strikes of ATM,
 * nearest first, at most `cap`. Chains without feed ids (NSE, sample) give an empty list.
 */
export function selectChainInstruments(
  chain: readonly OptionData[],
  opts: { symbol: string; atmStrike: number; window?: number; cap?: number },
): ChainInstruments {
  const window = Math.max(0, opts.window ?? CHAIN_TICK_WINDOW);
  const cap = Math.max(0, Math.floor(opts.cap ?? CHAIN_TICK_CAP));
  const segment = optionFeedSegment(opts.symbol);
  const rows = chain.filter((r) => r && pos(r.strikePrice)).slice().sort((a, b) => a.strikePrice - b.strikePrice);
  const refs: InstrumentRef[] = [];
  const legByKey = new Map<string, { strike: number; type: OptionType }>();
  if (rows.length === 0 || cap === 0) return { refs, legByKey };

  let atm = rows.length >> 1;
  if (fin(opts.atmStrike)) {
    let best = Infinity;
    rows.forEach((r, i) => {
      const d = Math.abs(r.strikePrice - opts.atmStrike);
      if (d < best) {
        best = d;
        atm = i;
      }
    });
  }
  // Walk outwards from ATM so the cap keeps the strikes nearest the money.
  const order: number[] = [atm];
  for (let d = 1; d <= window && order.length < rows.length; d++) {
    if (atm - d >= 0) order.push(atm - d);
    if (atm + d < rows.length) order.push(atm + d);
    if (atm - d < 0 && atm + d >= rows.length) break;
  }
  for (const i of order) {
    const row = rows[i];
    for (const type of ["CE", "PE"] as const) {
      if (refs.length >= cap) return { refs, legByKey };
      const id = feedSecurityId((type === "CE" ? row.ce : row.pe)?.securityId);
      if (!id) continue;
      const key = tickKey(segment, id);
      if (legByKey.has(key)) continue;
      legByKey.set(key, { strike: row.strikePrice, type });
      refs.push({ exchangeSegment: segment, securityId: id });
    }
  }
  return { refs, legByKey };
}

/**
 * Feed quantities can be in shares while the REST chain is in lots (or the other way round). Pick
 * the factor that turns a feed value into REST units, judged from OI (or volume) on both sides:
 * a ratio near the lot size means the feed counts shares.
 */
export function feedUnitScale(rest: OptionLegDataExt, patch: TickPatch, lotSize: number | undefined): number {
  if (!pos(lotSize) || lotSize <= 1) return 1;
  const pairs: Array<[number | undefined, number | undefined]> = [
    [rest.oi, patch.oi],
    [rest.volume, patch.volume],
  ];
  for (const [r, t] of pairs) {
    if (!pos(r) || !pos(t)) continue;
    const ratio = t / r;
    return ratio >= lotSize / 2 && ratio <= lotSize * 2 ? 1 / lotSize : 1;
  }
  return 1;
}

export interface MergeContext {
  symbol: string;
  /** Spot for the IV solve (the index tick when fresher than the REST spot). */
  spot: number;
  expiry: string;
  lotSize?: number;
  /** Epoch ms of the REST chain. Ticks older than this lose to it. */
  asOf?: number;
  now?: Date;
}

export interface MergeResult<T extends OptionData = OptionData> {
  chain: T[];
  /** Legs whose LTP moved by at least one tick (their IV was re-solved). */
  ltpMoved: number;
  /** Legs that any tick changed. */
  legsChanged: number;
}

interface PendingIv {
  row: number;
  type: OptionType;
  restLtp: number;
  restIv: number;
}

/** Apply one patch to one leg; returns the same object when nothing it shows changed. */
function patchLeg(leg: TickedLeg, p: TickPatch, lotSize: number | undefined): { leg: TickedLeg; moved: boolean } {
  const scale = feedUnitScale(leg, p, lotSize);
  const units = (v: number) => (scale === 1 ? v : Math.round(v * scale));
  const box: { out: TickedLeg | null } = { out: null };
  const edit = (): TickedLeg => (box.out ??= { ...leg });
  let moved = false;

  if (pos(p.ltp) && Math.abs(p.ltp - (leg.ltp || 0)) >= 0.005) {
    edit().ltp = p.ltp;
    moved = Math.abs(p.ltp - (leg.ltp || 0)) >= OPTION_TICK_SIZE - 1e-9;
    const prevClose = pos(p.prevClose) ? p.prevClose : pos(leg.prevClose) ? leg.prevClose : fin(leg.change) && pos(leg.ltp) && leg.ltp - leg.change > 0 ? leg.ltp - leg.change : NaN;
    if (pos(prevClose)) {
      const o = edit();
      o.change = Math.round((p.ltp - prevClose) * 100) / 100;
      o.pChange = Math.round(((p.ltp - prevClose) / prevClose) * 10_000) / 100;
    }
  }
  if (pos(p.bid) && p.bid !== leg.bidPrice) edit().bidPrice = p.bid;
  if (pos(p.ask) && p.ask !== leg.askPrice) edit().askPrice = p.ask;
  if (nonNeg(p.bidQty) && p.bidQty !== leg.bidQty) edit().bidQty = p.bidQty;
  if (nonNeg(p.askQty) && p.askQty !== leg.askQty) edit().askQty = p.askQty;
  if (nonNeg(p.volume)) {
    const v = units(p.volume);
    if (v !== leg.volume) edit().volume = v;
  }
  if (nonNeg(p.oi)) {
    const oi = units(p.oi);
    if (oi !== leg.oi) {
      const o = edit();
      // Keep the REST baseline: the day's change grows by what OI moved since the REST read.
      if (!leg.oiChangeUnknown && fin(leg.oiChange) && fin(leg.oi)) o.oiChange = leg.oiChange + (oi - leg.oi);
      o.oi = oi;
    }
  }
  if (nonNeg(p.prevOI) && leg.oiChangeUnknown) {
    const o = edit();
    o.oiChange = o.oi - units(p.prevOI);
    delete o.oiChangeUnknown;
  }
  return { leg: box.out ?? leg, moved };
}

/**
 * Merge tick patches into a REST chain, keyed by each leg's securityId. Only rows that a patch
 * changed get new objects; with no change the input array itself is returned.
 */
export function mergeTicksIntoChain<T extends OptionData>(chain: readonly T[], patches: TickPatchMap, ctx: MergeContext): MergeResult<T> {
  if (!Array.isArray(chain) || chain.length === 0 || patches.size === 0) return { chain: chain as T[], ltpMoved: 0, legsChanged: 0 };
  const segment = optionFeedSegment(ctx.symbol);
  const asOf = fin(ctx.asOf) ? ctx.asOf : 0;
  const pending: PendingIv[] = [];
  let legsChanged = 0;
  let out: T[] | null = null;

  for (let i = 0; i < chain.length; i++) {
    const row = chain[i];
    if (!row) continue;
    let next: T | null = null;
    for (const type of ["CE", "PE"] as const) {
      const leg = (type === "CE" ? row.ce : row.pe) as TickedLeg | undefined;
      const id = feedSecurityId(leg?.securityId);
      if (!leg || !id) continue;
      const p = patches.get(tickKey(segment, id));
      if (!p || p.at < asOf) continue; // the REST chain is newer than this tick
      const res = patchLeg(leg, p, ctx.lotSize);
      if (res.leg === leg) continue;
      legsChanged++;
      const n: T = next ?? { ...row };
      next = n;
      if (type === "CE") n.ce = res.leg;
      else n.pe = res.leg;
      if (res.moved) pending.push({ row: i, type, restLtp: leg.ltp, restIv: leg.iv });
    }
    if (next) {
      out ??= chain.slice() as T[];
      out[i] = next;
    }
  }

  if (!out) return { chain: chain as T[], ltpMoved: 0, legsChanged: 0 };
  const merged = out;
  if (pending.length > 0) resolveIv(merged, pending, ctx);
  return { chain: merged, ltpMoved: pending.length, legsChanged };
}

/**
 * Re-solve IV for the legs whose LTP moved (Black-76 on the parity forward of the merged chain).
 * With a REST IV the result is that IV plus the local change between the REST LTP and the ticked
 * LTP, so Dhan's IV and ours never jump against each other; without one it is the local solve.
 * A failed solve keeps the REST IV. Greeks are left as REST sent them.
 */
function resolveIv<T extends OptionData>(chain: T[], pending: PendingIv[], ctx: MergeContext): void {
  const now = ctx.now ?? new Date();
  const T = timeToExpiryYears(ctx.expiry, now);
  if (!pos(T) || !pos(ctx.spot)) return;
  const { r } = getMarketParams();
  const q = getDividendYield(ctx.symbol);
  const sorted = chain.filter((x) => x && pos(x.strikePrice)).slice().sort((a, b) => a.strikePrice - b.strikePrice);
  const F = chainForward(sorted, ctx.spot, T, r, q);
  if (!pos(F)) return;
  for (const job of pending) {
    const row = chain[job.row];
    const leg = (job.type === "CE" ? row.ce : row.pe) as TickedLeg;
    const K = row.strikePrice;
    const now76 = impliedVol76(leg.ltp, { F, K, T, r, type: job.type });
    if (!pos(now76)) continue;
    let ivPct = now76 * 100;
    if (pos(job.restIv)) {
      const then76 = pos(job.restLtp) ? impliedVol76(job.restLtp, { F, K, T, r, type: job.type }) : NaN;
      if (!pos(then76)) continue; // cannot anchor: keep the REST IV
      ivPct = job.restIv + (now76 - then76) * 100;
    }
    if (!pos(ivPct)) continue;
    leg.iv = Math.round(ivPct * 100) / 100;
    leg.ivFromTick = true;
  }
}
