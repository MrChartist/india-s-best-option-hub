/**
 * Intraday options backtester on recorded option-chain snapshots (pure, synchronous, deterministic).
 *
 * Data: the on-device chain snapshots in src/lib/snapshotStore.ts (about one a minute while the
 * recorder ran, 5-minute bars for finished days). Nothing here interpolates or models a price: every
 * fill and every stop/target check uses a recorded last traded price. A day whose recording has a
 * hole between the entry and the exit, or where a leg has no quote, is skipped and listed with the
 * reason, never filled in.
 *
 * Rules, per trading day:
 *  1. Expiry: the nearest expiry recorded that day (optionally only when it is at most `maxDte`
 *     calendar days away, e.g. 0 for expiry-day only).
 *  2. Entry at the first snapshot at or after `entryTime` (within `toleranceMin`).
 *  3. Strikes: short straddle at the ATM strike; short strangle at F·e^(±Nσ√T) using the ATM implied
 *     vol of that snapshot; iron fly = short ATM straddle with long wings `wingSteps` strikes away.
 *  4. Exits, checked at every later snapshot: stop loss when the position's loss reaches `stopPct` %
 *     of the premium collected, target when the profit reaches `targetPct` %, and the time exit at the
 *     first snapshot at or after `exitTime`. Fills are at that snapshot's prices with slippage, so a
 *     fast move can fill beyond the stop level, as it would live.
 *  5. Re-entry: after a stop, the strategy is opened again at the next snapshot (fresh strikes), at
 *     most `maxReentries` times a day and never at or after the exit time.
 *
 * Per-leg stops (`stopMode: "leg"`, AlgoTest-style) change rules 4 and 5:
 *  4'. Each sold leg is watched on its own recorded price. It stops when that price is at or above
 *      entry × (1 + stopPct/100) and takes its target at or below entry × (1 − targetPct/100). Only
 *      that leg closes (an iron fly's bought wing closes with the sold leg of the same type); every
 *      other leg stays open until its own stop or target, or the time exit. With `trailToCost`, the
 *      first stop (and any later one) moves the stop of every leg still open to its entry price.
 *  5'. Re-entry is per leg: a stopped leg is sold again at the next snapshot at a fresh strike (the
 *      same rule as the original entry, taking only that leg), at most `maxReentries` times a day
 *      for each leg. Each re-entry is its own trade row; the first entry's row holds all its legs,
 *      each with its own exit time, price and reason.
 *  6. Costs: the broker preset's brokerage plus STT, exchange, SEBI, stamp duty and GST for the date.
 */
import {
  BROKER_PRESETS,
  calendarDaysBetween,
  getBrokerPreset,
  getContractSpec,
  getLotSize,
  getMarketParams,
  impliedForward,
  impliedVol76,
  isoWeekday,
  istDateString,
  timeToExpiryYears,
  type Exchange,
  type OptionType,
  type Side,
} from "@/lib/options";
import { chargesFor, legPnlPerUnit, slipped } from "./engine";
import { computeStats, splitByReason, splitByWeekday, withDrawdown } from "./stats";
import type { BacktestStats, EquityPoint, SplitRow, Trade, TradeLeg } from "./types";

// ───────────────────────────── Types ─────────────────────────────

/** The fields of a recorded snapshot the engine reads (a ChainSnapshot from snapshotStore fits). */
export interface IntradaySnapshot {
  symbol?: string;
  expiry: string;
  ts: number;
  spot: number;
  rows: Array<{ strike: number; side: "CE" | "PE"; ltp: number; iv?: number }>;
}

export const INTRADAY_STRATEGIES = ["short-straddle", "short-strangle", "iron-fly"] as const;
export type IntradayStrategy = (typeof INTRADAY_STRATEGIES)[number];

export const INTRADAY_STRATEGY_LABEL: Record<IntradayStrategy, string> = {
  "short-straddle": "Short straddle",
  "short-strangle": "Short strangle",
  "iron-fly": "Iron fly",
};

export const INTRADAY_STOP_MODES = ["position", "leg"] as const;
export type IntradayStopMode = (typeof INTRADAY_STOP_MODES)[number];

export interface IntradayConfig {
  symbol: string;
  strategy: IntradayStrategy;
  /** Short strangle: strikes N standard deviations (to expiry) from the forward. */
  sigma: number;
  /** Iron fly: wings this many listed strikes from the ATM strike. */
  wingSteps: number;
  lots: number;
  /** IST "HH:MM". */
  entryTime: string;
  exitTime: string;
  /**
   * "position": stop and target are a % of the whole position's premium (one exit for all legs).
   * "leg": each sold leg has its own stop (its premium rises `stopPct` % above its entry) and target
   * (its premium falls `targetPct` % below its entry); the other legs stay open. AlgoTest-style.
   */
  stopMode: IntradayStopMode;
  /** "leg" mode only: once a leg stops, move the stop of every leg still open to its entry price (cost). */
  trailToCost: boolean;
  /** % of the premium collected (null = off). In "leg" mode, % of each sold leg's own entry price. */
  stopPct: number | null;
  targetPct: number | null;
  /** Re-entries allowed after a stop, per day (0 = none). Per position in "position" mode, per leg in "leg" mode. */
  maxReentries: number;
  /** Trade only when the nearest recorded expiry is at most this many calendar days away (null = any). */
  maxDte: number | null;
  /** The entry and exit snapshots must be within this many minutes after the rule time. */
  toleranceMin: number;
  /** Two snapshots further apart than this inside the trade window make the day a gap day. */
  maxGapMin: number;
  brokerId: string;
  slippagePct: number;
  capital: number;
}

export const DEFAULT_INTRADAY: IntradayConfig = {
  symbol: "NIFTY",
  strategy: "short-straddle",
  sigma: 1,
  wingSteps: 4,
  lots: 1,
  entryTime: "09:20",
  exitTime: "15:15",
  stopMode: "position",
  trailToCost: false,
  stopPct: 25,
  targetPct: null,
  maxReentries: 1,
  maxDte: null,
  toleranceMin: 5,
  maxGapMin: 10,
  brokerId: "zerodha",
  slippagePct: 0.5,
  capital: 500_000,
};

export type SkipKind = "no-entry" | "no-exit" | "gap" | "no-quote" | "no-iv" | "dte";

export interface SkippedDay {
  date: string;
  expiry: string | null;
  kind: SkipKind;
  reason: string;
}

export interface IntradayCoverage {
  /** IST dates with any snapshot of the symbol. */
  recordedDays: string[];
  /** Days that produced at least one trade. */
  testedDays: string[];
  skipped: SkippedDay[];
  /** Snapshots read for the symbol. */
  snapshots: number;
  /** Median minutes between consecutive snapshots on tested days (NaN with none). */
  medianStepMin: number;
}

export interface IntradayOutput {
  source: "snapshots";
  symbol: string;
  config: IntradayConfig;
  trades: Trade[];
  /** One point per tested day (equity after that day's trades). */
  equity: EquityPoint[];
  stats: BacktestStats;
  byReason: SplitRow[];
  byWeekday: SplitRow[];
  coverage: IntradayCoverage;
}

// ───────────────────────────── Helpers ─────────────────────────────

const round2 = (x: number) => Math.round(x * 100) / 100;
const positive = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;

/** "09:20" → 560 (minutes after midnight); NaN for bad input. */
export function parseHhmm(s: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s ?? "").trim());
  if (!m) return NaN;
  const h = +m[1];
  const mm = +m[2];
  return h < 24 && mm < 60 ? h * 60 + mm : NaN;
}

/** IST minutes after midnight of an epoch ms. */
export function istMinuteOf(ts: number): number {
  const m = Math.floor(ts / 60_000) + 330;
  return ((m % 1440) + 1440) % 1440;
}

/** IST "HH:MM" of an epoch ms. */
export function istHhmm(ts: number): string {
  const m = istMinuteOf(ts);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

function median(xs: number[]): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Price book of one snapshot: recorded LTPs only (no model, no interpolation). */
class Book {
  readonly strikes: number[];
  private ce = new Map<number, number>();
  private pe = new Map<number, number>();
  private ivs = new Map<string, number>();
  constructor(readonly snap: IntradaySnapshot) {
    const set = new Set<number>();
    for (const r of snap.rows) {
      if (!positive(r.strike)) continue;
      set.add(r.strike);
      if (positive(r.ltp)) (r.side === "CE" ? this.ce : this.pe).set(r.strike, r.ltp);
      if (positive(r.iv)) this.ivs.set(`${r.strike}|${r.side}`, r.iv);
    }
    this.strikes = [...set].sort((a, b) => a - b);
  }
  price(K: number, type: OptionType): number | null {
    const v = (type === "CE" ? this.ce : this.pe).get(K);
    return v === undefined ? null : v;
  }
  recordedIv(K: number, type: OptionType): number | null {
    const v = this.ivs.get(`${K}|${type}`);
    return v === undefined ? null : v;
  }
  /** Strikes with both a CE and a PE quote. */
  paired(): number[] {
    return this.strikes.filter((k) => this.ce.has(k) && this.pe.has(k));
  }
}

interface PlannedLeg {
  type: OptionType;
  side: Side;
  strike: number;
}

/** Legs for the strategy at this snapshot, or a reason it could not be built. */
export function planLegs(cfg: Pick<IntradayConfig, "strategy" | "sigma" | "wingSteps">, snap: IntradaySnapshot): { legs: PlannedLeg[] } | { error: SkipKind; reason: string } {
  const book = new Book(snap);
  const paired = book.paired();
  if (!paired.length || !positive(snap.spot)) return { error: "no-quote", reason: "no strike had both a call and a put quote" };
  const atm = paired.reduce((best, k) => (Math.abs(k - snap.spot) < Math.abs(best - snap.spot) ? k : best), paired[0]);
  if (cfg.strategy === "short-straddle") {
    return { legs: [{ type: "CE", side: "SELL", strike: atm }, { type: "PE", side: "SELL", strike: atm }] };
  }
  if (cfg.strategy === "iron-fly") {
    const i = book.strikes.indexOf(atm);
    const w = Math.max(1, Math.round(cfg.wingSteps));
    const up = book.strikes[i + w];
    const dn = book.strikes[i - w];
    if (up === undefined || dn === undefined) return { error: "no-quote", reason: `the chain did not list strikes ${w} steps either side of ${atm}` };
    return {
      legs: [
        { type: "CE", side: "SELL", strike: atm },
        { type: "PE", side: "SELL", strike: atm },
        { type: "CE", side: "BUY", strike: up },
        { type: "PE", side: "BUY", strike: dn },
      ],
    };
  }
  // Short strangle at N σ: forward from put-call parity at the ATM strike, σ from the ATM option.
  const { r } = getMarketParams();
  const T = timeToExpiryYears(snap.expiry, new Date(snap.ts));
  const c = book.price(atm, "CE");
  const p = book.price(atm, "PE");
  if (!(T > 0) || c === null || p === null) return { error: "no-iv", reason: "the time to expiry or the ATM quotes were missing" };
  const F = impliedForward(atm, c, p, T, r);
  const ivs = [impliedVol76(c, { F, K: atm, T, r, type: "CE" }), impliedVol76(p, { F, K: atm, T, r, type: "PE" })].filter((x) => Number.isFinite(x) && x > 0.01 && x < 3);
  let sigma = ivs.length ? ivs.reduce((a, b) => a + b, 0) / ivs.length : NaN;
  if (!Number.isFinite(sigma)) {
    // The recorder's own IV (percent) for the ATM strike, when it carried one.
    const rec = [book.recordedIv(atm, "CE"), book.recordedIv(atm, "PE")].filter(positive);
    sigma = rec.length ? rec.reduce((a, b) => a + b, 0) / rec.length / 100 : NaN;
  }
  if (!Number.isFinite(sigma) || !Number.isFinite(F)) return { error: "no-iv", reason: "the ATM implied volatility could not be solved" };
  const move = Math.max(0, cfg.sigma) * sigma * Math.sqrt(T);
  const nearest = (target: number, list: number[]) => list.reduce((b, k) => (Math.abs(k - target) < Math.abs(b - target) ? k : b), list[0]);
  const calls = book.strikes.filter((k) => k >= atm && book.price(k, "CE") !== null);
  const puts = book.strikes.filter((k) => k <= atm && book.price(k, "PE") !== null);
  if (!calls.length || !puts.length) return { error: "no-quote", reason: "no out-of-the-money quotes" };
  return {
    legs: [
      { type: "CE", side: "SELL", strike: nearest(F * Math.exp(move), calls) },
      { type: "PE", side: "SELL", strike: nearest(F * Math.exp(-move), puts) },
    ],
  };
}

/** Recorded prices for the legs at a snapshot, or the first leg with no quote. */
function pricesAt(legs: Array<{ type: OptionType | "FUT"; strike: number }>, book: Book): { prices: number[] } | { missing: string } {
  const prices: number[] = [];
  for (const l of legs) {
    const px = l.type === "FUT" ? null : book.price(l.strike, l.type);
    if (px === null) return { missing: `${l.strike} ${l.type}` };
    prices.push(px);
  }
  return { prices };
}

// ───────────────────────────── Per-leg stops ─────────────────────────────

interface DayContext {
  cfg: IntradayConfig;
  date: string;
  expiry: string;
  dte: number;
  window: IntradaySnapshot[];
  books: Book[];
  lotSize: number;
  broker: (typeof BROKER_PRESETS)[number];
  exchange: Exchange;
}

interface LegTrade {
  entryAt: number;
  reentry: number;
  legs: TradeLeg[];
  /** Index of each leg's exit snapshot (−1 while open). */
  exitAt: number[];
  premium: number;
  entryCharges: number;
  exitCharges: number;
  mae: number;
  mfe: number;
}

interface LegGroup {
  /** All legs of one option type: the sold leg plus, for an iron fly, its bought wing. */
  type: OptionType;
  reentries: number;
  open: { t: LegTrade; idx: number[]; sold: number; stopPx: number | null; targetPx: number | null } | null;
  /** Snapshot index of a scheduled re-entry. */
  pending: number | null;
}

/**
 * One day with a stop and target per sold leg (see rule 4' and 5' above). Every check and fill uses a
 * recorded price at a snapshot; a missing quote for an open leg fails the whole day.
 */
function simulateLegDay(c: DayContext): { trades: Trade[]; failure: { kind: SkipKind; reason: string } | null } {
  const { cfg, window, books, date, expiry } = c;
  const last = window.length - 1;
  const qty = (l: TradeLeg) => l.lots * l.lotSize;
  const all: LegTrade[] = [];
  const groups = new Map<OptionType, LegGroup>();
  const fail = (kind: SkipKind, reason: string) => ({ trades: [], failure: { kind, reason } });

  /** Open `planned` legs at snapshot j as one trade, and attach them to their groups. */
  const open = (planned: PlannedLeg[], j: number, reentry: number): string | null => {
    const px = pricesAt(planned, books[j]);
    if ("missing" in px) return `no quote for ${px.missing} at ${istHhmm(window[j].ts)}`;
    const legs: TradeLeg[] = planned.map((l, k) => ({
      type: l.type,
      side: l.side,
      strike: l.strike,
      expiry,
      lots: cfg.lots,
      lotSize: c.lotSize,
      entry: round2(slipped(px.prices[k], l.side, cfg.slippagePct)),
      exit: 0,
    }));
    const t: LegTrade = {
      entryAt: j,
      reentry,
      legs,
      exitAt: legs.map(() => -1),
      premium: legs.reduce((a, l) => a + (l.side === "SELL" ? 1 : -1) * l.entry * qty(l), 0),
      entryCharges: chargesFor(legs, legs.map((l) => l.entry), true, date, c.broker, c.exchange),
      exitCharges: 0,
      mae: 0,
      mfe: 0,
    };
    all.push(t);
    for (const type of ["CE", "PE"] as const) {
      const idx = legs.map((l, k) => (l.type === type ? k : -1)).filter((k) => k >= 0);
      const sold = idx.find((k) => legs[k].side === "SELL");
      if (sold === undefined) continue;
      const g = groups.get(type) ?? { type, reentries: 0, open: null, pending: null };
      const e = legs[sold].entry;
      g.open = { t, idx, sold, stopPx: cfg.stopPct !== null ? e * (1 + cfg.stopPct / 100) : null, targetPx: cfg.targetPct !== null ? e * (1 - cfg.targetPct / 100) : null };
      groups.set(type, g);
    }
    return null;
  };

  const first = planLegs(cfg, window[0]);
  if ("error" in first) return fail(first.error, `${first.reason} at ${istHhmm(window[0].ts)}`);
  const err0 = open(first.legs, 0, 0);
  if (err0) return fail("no-quote", err0);

  for (let j = 1; j <= last; j++) {
    // Recorded prices of every open leg at this snapshot.
    const raw = new Map<LegTrade, number[]>();
    for (const t of all) {
      if (!t.exitAt.some((x) => x < 0)) continue;
      const prices: number[] = [];
      for (let k = 0; k < t.legs.length; k++) {
        if (t.exitAt[k] >= 0) {
          prices.push(t.legs[k].exit);
          continue;
        }
        const l = t.legs[k];
        const p = l.type === "FUT" ? null : books[j].price(l.strike, l.type);
        if (p === null) return fail("no-quote", `no quote for ${l.strike} ${l.type} at ${istHhmm(window[j].ts)}`);
        prices.push(p);
      }
      raw.set(t, prices);
      const gross = t.legs.reduce((a, l, k) => a + legPnlPerUnit(l, prices[k]) * qty(l), 0);
      t.mae = Math.min(t.mae, gross);
      t.mfe = Math.max(t.mfe, gross);
    }

    // Each group's own stop, target or the time exit.
    let stopped = false;
    const closedNow = new Set<LegGroup>();
    for (const g of groups.values()) {
      const o = g.open;
      if (!o) continue;
      const prices = raw.get(o.t)!;
      const p = prices[o.sold];
      const reason: Trade["reason"] | null = o.stopPx !== null && p >= o.stopPx - 1e-9 ? "stop" : o.targetPx !== null && p <= o.targetPx + 1e-9 ? "target" : j === last ? "time" : null;
      if (!reason) continue;
      const fills = o.idx.map((k) => round2(slipped(prices[k], o.t.legs[k].side === "BUY" ? "SELL" : "BUY", cfg.slippagePct)));
      o.idx.forEach((k, n) => {
        o.t.legs[k] = { ...o.t.legs[k], exit: fills[n], exitTime: istHhmm(window[j].ts), exitReason: reason };
        o.t.exitAt[k] = j;
      });
      o.t.exitCharges += chargesFor(o.idx.map((k) => o.t.legs[k]), fills, false, date, c.broker, c.exchange);
      g.open = null;
      closedNow.add(g);
      if (reason === "stop") {
        stopped = true;
        if (g.reentries < cfg.maxReentries && j + 1 < last) {
          g.reentries += 1;
          g.pending = j + 1;
        }
      }
    }

    // Trail to cost: every leg still open now stops at its own entry price.
    if (stopped && cfg.trailToCost) {
      for (const g of groups.values()) {
        if (g.open && !closedNow.has(g) && g.open.stopPx !== null) g.open.stopPx = Math.min(g.open.stopPx, g.open.t.legs[g.open.sold].entry);
      }
    }

    // Per-leg re-entries due at this snapshot (checked for exits from the next one).
    for (const g of groups.values()) {
      if (g.pending !== j) continue;
      g.pending = null;
      const plan = planLegs(cfg, window[j]);
      if ("error" in plan) return fail(plan.error, `${plan.reason} at ${istHhmm(window[j].ts)}`);
      const err = open(plan.legs.filter((l) => l.type === g.type), j, g.reentries);
      if (err) return fail("no-quote", err);
    }
  }

  const trades: Trade[] = [];
  for (const t of all) {
    const exitAt = Math.max(...t.exitAt);
    if (exitAt < 0) continue;
    const gross = t.legs.reduce((a, l) => a + legPnlPerUnit(l, l.exit) * qty(l), 0);
    const charges = t.entryCharges + t.exitCharges;
    const lastLeg = t.legs.findIndex((l, k) => t.exitAt[k] === exitAt && l.side === "SELL");
    const reason = t.legs[lastLeg >= 0 ? lastLeg : t.exitAt.indexOf(exitAt)].exitReason ?? "time";
    trades.push({
      id: 0,
      entryDate: date,
      exitDate: date,
      entryTime: istHhmm(window[t.entryAt].ts),
      exitTime: istHhmm(window[exitAt].ts),
      reentry: t.reentry,
      expiry,
      entryDte: c.dte,
      entrySpot: window[t.entryAt].spot,
      exitSpot: window[exitAt].spot,
      vix: null,
      weekday: isoWeekday(date),
      legs: t.legs,
      netPremium: round2(t.premium),
      basis: round2(Math.abs(t.premium)),
      basisKind: "premium",
      margin: 0,
      gross: round2(gross),
      charges: round2(charges),
      net: round2(gross - charges),
      daysHeld: 0,
      reason,
      mae: round2(Math.min(t.mae, gross)),
      mfe: round2(Math.max(t.mfe, gross)),
      modelFills: 0,
    });
  }
  return { trades, failure: null };
}

// ───────────────────────────── Engine ─────────────────────────────

export function normaliseIntraday(c: Partial<IntradayConfig>): IntradayConfig {
  const d = DEFAULT_INTRADAY;
  const pct = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) || v <= 0 ? null : Math.min(v, 1000));
  const time = (v: string | undefined, dflt: string) => (Number.isFinite(parseHhmm(v ?? "")) ? (v as string) : dflt);
  const clamp = (v: unknown, lo: number, hi: number, dflt: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt);
  return {
    symbol: c.symbol || d.symbol,
    strategy: (INTRADAY_STRATEGIES as readonly string[]).includes(c.strategy ?? "") ? (c.strategy as IntradayStrategy) : d.strategy,
    sigma: clamp(c.sigma, 0, 4, d.sigma),
    wingSteps: Math.round(clamp(c.wingSteps, 1, 40, d.wingSteps)),
    lots: Math.round(clamp(c.lots, 1, 500, d.lots)),
    entryTime: time(c.entryTime, d.entryTime),
    exitTime: time(c.exitTime, d.exitTime),
    stopMode: (INTRADAY_STOP_MODES as readonly string[]).includes(c.stopMode ?? "") ? (c.stopMode as IntradayStopMode) : d.stopMode,
    trailToCost: typeof c.trailToCost === "boolean" ? c.trailToCost : d.trailToCost,
    stopPct: c.stopPct === undefined ? d.stopPct : pct(c.stopPct),
    targetPct: c.targetPct === undefined ? d.targetPct : pct(c.targetPct),
    maxReentries: Math.round(clamp(c.maxReentries, 0, 10, d.maxReentries)),
    maxDte: c.maxDte === null || c.maxDte === undefined || !Number.isFinite(c.maxDte) || c.maxDte < 0 ? null : Math.min(90, Math.round(c.maxDte)),
    toleranceMin: Math.round(clamp(c.toleranceMin, 1, 30, d.toleranceMin)),
    maxGapMin: Math.round(clamp(c.maxGapMin, 1, 60, d.maxGapMin)),
    brokerId: c.brokerId || d.brokerId,
    slippagePct: clamp(c.slippagePct, 0, 20, d.slippagePct),
    capital: clamp(c.capital, 1, 1e12, d.capital),
  };
}

/** Run the intraday backtest over recorded snapshots of one symbol (any order, any expiries). */
export function runIntraday(rawCfg: Partial<IntradayConfig>, snapshots: IntradaySnapshot[]): IntradayOutput {
  const cfg = normaliseIntraday(rawCfg);
  const symbol = cfg.symbol.toUpperCase();
  const broker = getBrokerPreset(cfg.brokerId) ?? BROKER_PRESETS[0];
  const exchange: Exchange = getContractSpec(symbol)?.exchange ?? "NSE";
  const entryMin = parseHhmm(cfg.entryTime);
  const exitMin = parseHhmm(cfg.exitTime);

  const mine = snapshots.filter((s) => s && positive(s.ts) && Array.isArray(s.rows) && (!s.symbol || s.symbol.toUpperCase() === symbol));
  const byDay = new Map<string, IntradaySnapshot[]>();
  for (const s of mine) {
    const d = istDateString(new Date(s.ts));
    const list = byDay.get(d) ?? [];
    list.push(s);
    byDay.set(d, list);
  }
  const recordedDays = [...byDay.keys()].sort();
  const skipped: SkippedDay[] = [];
  const trades: Trade[] = [];
  const steps: number[] = [];
  const testedDays: string[] = [];
  let nextId = 1;

  const skip = (date: string, expiry: string | null, kind: SkipKind, reason: string) => skipped.push({ date, expiry, kind, reason });

  if (!(entryMin < exitMin)) {
    for (const d of recordedDays) skip(d, null, "no-entry", "the entry time is not before the exit time");
  }

  for (const date of entryMin < exitMin ? recordedDays : []) {
    const day = byDay.get(date) ?? [];
    const expiries = [...new Set(day.map((s) => s.expiry))].filter((e) => e >= date).sort();
    const expiry = expiries[0];
    if (!expiry) {
      skip(date, null, "no-entry", "no unexpired contract was recorded");
      continue;
    }
    const dte = calendarDaysBetween(date, expiry);
    if (cfg.maxDte !== null && dte > cfg.maxDte) {
      skip(date, expiry, "dte", `nearest expiry was ${dte} days away (limit ${cfg.maxDte})`);
      continue;
    }
    const snaps = day.filter((s) => s.expiry === expiry).sort((a, b) => a.ts - b.ts);
    const entryIdx = snaps.findIndex((s) => istMinuteOf(s.ts) >= entryMin);
    if (entryIdx < 0 || istMinuteOf(snaps[entryIdx].ts) > entryMin + cfg.toleranceMin) {
      const first = snaps.find((s) => istMinuteOf(s.ts) >= entryMin);
      skip(date, expiry, "no-entry", first ? `first snapshot after ${cfg.entryTime} was at ${istHhmm(first.ts)}` : `recording ended before ${cfg.entryTime}`);
      continue;
    }
    const exitIdx = snaps.findIndex((s, i) => i > entryIdx && istMinuteOf(s.ts) >= exitMin);
    if (exitIdx < 0 || istMinuteOf(snaps[exitIdx].ts) > exitMin + cfg.toleranceMin) {
      skip(date, expiry, "no-exit", `recording stopped at ${istHhmm(snaps[snaps.length - 1].ts)}, before the ${cfg.exitTime} exit`);
      continue;
    }
    const window = snaps.slice(entryIdx, exitIdx + 1);
    let gap: string | null = null;
    const daySteps: number[] = [];
    for (let i = 1; i < window.length; i++) {
      const dm = (window[i].ts - window[i - 1].ts) / 60_000;
      daySteps.push(dm);
      if (dm > cfg.maxGapMin && !gap) gap = `no snapshot from ${istHhmm(window[i - 1].ts)} to ${istHhmm(window[i].ts)}`;
    }
    if (gap) {
      skip(date, expiry, "gap", gap);
      continue;
    }

    // Simulate the day into a scratch list; commit only if it completes on recorded prices.
    const books = window.map((s) => new Book(s));
    const lotSize = getLotSize(symbol, date < expiry ? date : expiry) ?? getContractSpec(symbol)?.lotSize ?? 1;
    const dayTrades: Trade[] = [];
    let failure: { kind: SkipKind; reason: string } | null = null;
    let reentries = 0;
    let i = 0;
    let openAt = 0;
    if (cfg.stopMode === "leg") {
      const sim = simulateLegDay({ cfg, date, expiry, dte, window, books, lotSize, broker, exchange });
      failure = sim.failure;
      dayTrades.push(...sim.trades);
      i = window.length; // skip the whole-position loop
    }
    while (i < window.length - 1 && !failure) {
      const snap = window[i];
      const plan = planLegs(cfg, snap);
      if ("error" in plan) {
        failure = { kind: plan.error, reason: `${plan.reason} at ${istHhmm(snap.ts)}` };
        break;
      }
      const entryPx = pricesAt(plan.legs, books[i]);
      if ("missing" in entryPx) {
        failure = { kind: "no-quote", reason: `no quote for ${entryPx.missing} at ${istHhmm(snap.ts)}` };
        break;
      }
      const legs: TradeLeg[] = plan.legs.map((l, k) => ({
        type: l.type,
        side: l.side,
        strike: l.strike,
        expiry,
        lots: cfg.lots,
        lotSize,
        entry: round2(slipped(entryPx.prices[k], l.side, cfg.slippagePct)),
        exit: 0,
      }));
      const qty = (l: TradeLeg) => l.lots * l.lotSize;
      const premium = legs.reduce((a, l) => a + (l.side === "SELL" ? 1 : -1) * l.entry * qty(l), 0);
      const basis = Math.abs(premium);
      const entryCharges = chargesFor(legs, legs.map((l) => l.entry), true, date, broker, exchange);
      let mae = 0;
      let mfe = 0;
      let exitAt = -1;
      let reason: Trade["reason"] = "time";
      let exitRaw: number[] = [];
      for (let j = i + 1; j < window.length; j++) {
        const px = pricesAt(legs, books[j]);
        if ("missing" in px) {
          failure = { kind: "no-quote", reason: `no quote for ${px.missing} at ${istHhmm(window[j].ts)}` };
          break;
        }
        const gross = legs.reduce((a, l, k) => a + legPnlPerUnit(l, px.prices[k]) * qty(l), 0);
        mae = Math.min(mae, gross);
        mfe = Math.max(mfe, gross);
        const isLast = j === window.length - 1;
        if (cfg.stopPct !== null && basis > 0 && -gross >= (cfg.stopPct / 100) * basis) reason = "stop";
        else if (cfg.targetPct !== null && basis > 0 && gross >= (cfg.targetPct / 100) * basis) reason = "target";
        else if (isLast) reason = "time";
        else continue;
        exitAt = j;
        exitRaw = px.prices;
        break;
      }
      if (failure || exitAt < 0) break;
      const fills = legs.map((l, k) => round2(slipped(exitRaw[k], l.side === "BUY" ? "SELL" : "BUY", cfg.slippagePct)));
      const closed = legs.map((l, k) => ({ ...l, exit: fills[k] }));
      const exitCharges = chargesFor(closed, fills, false, date, broker, exchange);
      const gross = closed.reduce((a, l) => a + legPnlPerUnit(l, l.exit) * qty(l), 0);
      const charges = entryCharges + exitCharges;
      dayTrades.push({
        id: 0,
        entryDate: date,
        exitDate: date,
        entryTime: istHhmm(window[i].ts),
        exitTime: istHhmm(window[exitAt].ts),
        reentry: openAt,
        expiry,
        entryDte: dte,
        entrySpot: window[i].spot,
        exitSpot: window[exitAt].spot,
        vix: null,
        weekday: isoWeekday(date),
        legs: closed,
        netPremium: round2(premium),
        basis: round2(basis),
        basisKind: "premium",
        margin: 0,
        gross: round2(gross),
        charges: round2(charges),
        net: round2(gross - charges),
        daysHeld: 0,
        reason,
        mae: round2(Math.min(mae, gross)),
        mfe: round2(Math.max(mfe, gross)),
        modelFills: 0,
      });
      if (reason === "stop" && reentries < cfg.maxReentries && exitAt + 1 < window.length - 1) {
        reentries += 1;
        openAt += 1;
        i = exitAt + 1;
        continue;
      }
      break;
    }
    if (failure) {
      skip(date, expiry, failure.kind, failure.reason);
      continue;
    }
    if (!dayTrades.length) continue;
    for (const t of dayTrades) trades.push({ ...t, id: nextId++ });
    testedDays.push(date);
    steps.push(...daySteps);
  }

  // One equity point per tested day.
  let cum = 0;
  const raw: Array<Omit<EquityPoint, "drawdown" | "drawdownPct">> = [];
  for (const d of testedDays) {
    for (const t of trades) if (t.exitDate === d) cum += t.net;
    raw.push({ date: d, equity: cfg.capital + cum, pnl: cum, inTrade: true });
  }
  const equity = withDrawdown(raw);
  return {
    source: "snapshots",
    symbol,
    config: cfg,
    trades,
    equity,
    stats: computeStats(trades, equity, cfg.capital),
    byReason: splitByReason(trades),
    byWeekday: splitByWeekday(trades),
    coverage: { recordedDays, testedDays, skipped, snapshots: mine.length, medianStepMin: median(steps) },
  };
}
