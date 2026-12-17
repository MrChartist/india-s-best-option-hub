/**
 * Market read: IV level, trend, PCR, max pain, expected move, days to expiry and events before
 * expiry, each with its source. Pure: the page passes in what the shared hooks returned.
 *
 * Missing inputs stay missing. A null value always comes with a reason; nothing is filled in.
 */
import type { OptionData } from "@/lib/mockData";
import { expirySummary, pcrSignal } from "@/lib/oiUtils";
import { calendarDaysBetween, hvCloseToClose, istDateString } from "@/lib/options";
import type { EventKind, MarketEvent } from "@/lib/events";
import type { EventLite, ExpectedMoveRead, IvLevel, IvRead, Known, MaxPainRead, PcrRead, Regime, TrendRead } from "./types";

/** IV score above this is "high": the same >50 line the Volatility page uses for a premium-selling regime. */
export const IV_HIGH = 50;
/** IV score below this is "low" (premium-buying regime). */
export const IV_LOW = 20;
/** Closes needed for a trend read: a 20-day lookback plus room for the noise estimate. */
export const TREND_LOOKBACK = 20;
export const MIN_TREND_CLOSES = TREND_LOOKBACK + 2;

/**
 * IV level from IV rank and IV percentile: their average when both exist, the rank alone otherwise.
 * Returns null when the rank is unknown (never guessed).
 */
export function classifyIv(rank: number | null | undefined, percentile?: number | null): IvLevel | null {
  if (rank === null || rank === undefined || !Number.isFinite(rank)) return null;
  const score = percentile !== null && percentile !== undefined && Number.isFinite(percentile) ? (rank + percentile) / 2 : rank;
  if (score > IV_HIGH) return "high";
  if (score < IV_LOW) return "low";
  return "normal";
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/**
 * Trend from daily closes: the 20-day change compared with half the 20-day 1σ move (from
 * close-to-close realised vol). Up when the change beats the noise band and price is above its
 * 20-day average; down for the mirror; otherwise a range. Null with fewer than MIN_TREND_CLOSES.
 */
export function classifyTrend(closes: readonly number[] | null | undefined): TrendRead | null {
  const c = (closes ?? []).filter((x) => Number.isFinite(x) && x > 0);
  if (c.length < MIN_TREND_CLOSES) return null;
  const last = c[c.length - 1];
  const base = c[c.length - 1 - TREND_LOOKBACK];
  const window = c.slice(-TREND_LOOKBACK);
  const sma = mean(window);
  const changePct = (last / base - 1) * 100;
  const hv = hvCloseToClose(c, TREND_LOOKBACK);
  if (!Number.isFinite(hv)) return null;
  const noisePct = 0.5 * (hv / Math.sqrt(252)) * Math.sqrt(TREND_LOOKBACK) * 100;
  const dir = changePct > noisePct && last > sma ? "up" : changePct < -noisePct && last < sma ? "down" : "range";
  return { dir, changePct, noisePct, sma, last, high: Math.max(...window), low: Math.min(...window), n: c.length };
}

/** Event kinds that matter for an options idea before expiry (the expiry itself is not an event here). */
const RELEVANT_KINDS: ReadonlySet<EventKind> = new Set<EventKind>(["results", "india-macro", "global-macro", "holiday", "corporate"]);

/** Events strictly before or on the expiry date that can move price or IV (or shorten the week). */
export function eventsBeforeExpiry(events: readonly MarketEvent[], today: string, expiry: string): EventLite[] {
  return events
    .filter((e) => e.date >= today && e.date <= expiry && RELEVANT_KINDS.has(e.kind))
    .filter((e) => e.kind === "holiday" || e.kind === "results" || e.impact !== "low")
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .map((e) => ({ date: e.date, title: e.title, kind: e.kind, impact: e.impact }));
}

export interface IvInput {
  rank: number | null;
  percentile: number | null;
  current: number;
  /** Days of IV history behind the rank. */
  days: number;
  /** Fewer than the minimum days of history: the rank is not used. */
  insufficient: boolean;
  /** "India VIX", "ATM IV30" … */
  basisLabel: string;
  /** "248 days of India VIX" … */
  historySummary: string;
}

export interface RegimeInput {
  symbol: string;
  expiry: string;
  spot: number;
  now?: Date;
  r?: number;
  chain: OptionData[];
  /** "NSE chain", "Dhan chain", "Option chain" … */
  chainSource: string;
  iv: IvInput | null;
  /** Why IV is missing, when iv is null. */
  ivReason?: string;
  closes: readonly number[] | null;
  closesSource: string;
  closesReason?: string;
  /** Null = the events calendar could not be read. */
  events: readonly MarketEvent[] | null;
  eventsSource: string;
  eventsReason?: string;
}

const known = <T,>(value: T, source: string): Known<T> => ({ value, source });
const missing = <T,>(source: string, reason: string): Known<T> => ({ value: null, source, reason });

/** Build the market read. Never throws; every unknown signal says why. */
export function buildRegime(input: RegimeInput): Regime {
  const now = input.now ?? new Date();
  const today = istDateString(now);
  const { spot, expiry, chain } = input;
  const hasChain = Array.isArray(chain) && chain.length > 0 && spot > 0 && !!expiry;
  const summary = hasChain ? expirySummary(chain, spot, expiry, { now, r: input.r }) : null;

  // IV level
  let iv: Known<IvRead>;
  if (!input.iv) {
    iv = missing("IV history", input.ivReason ?? "IV rank is unavailable.");
  } else if (input.iv.insufficient || input.iv.rank === null) {
    iv = missing(
      input.iv.basisLabel,
      `IV rank needs at least 20 days of IV history; ${input.iv.days} ${input.iv.days === 1 ? "day is" : "days are"} available. Build it on the Volatility page.`,
    );
  } else {
    const level = classifyIv(input.iv.rank, input.iv.percentile);
    iv = level
      ? known({ level, rank: input.iv.rank, percentile: input.iv.percentile, current: input.iv.current, days: input.iv.days }, `${input.iv.basisLabel} · ${input.iv.historySummary}`)
      : missing(input.iv.basisLabel, "IV rank is unavailable.");
  }

  // Trend
  const tr = classifyTrend(input.closes);
  const trend: Known<TrendRead> = tr
    ? known(tr, input.closesSource)
    : missing(
        input.closesSource,
        input.closesReason ?? `A trend read needs at least ${MIN_TREND_CLOSES} daily closes; ${(input.closes ?? []).length} available.`,
      );

  // PCR and max pain from chain OI
  const pcrValue = summary?.pcr.pcrOI ?? 0;
  const pcr: Known<PcrRead> = summary && pcrValue > 0
    ? known({ value: pcrValue, band: pcrSignal(pcrValue).band, label: pcrSignal(pcrValue).label }, `${input.chainSource} OI`)
    : missing(`${input.chainSource} OI`, hasChain ? "The chain has no call or put open interest." : "No option chain for this expiry.");

  const maxPain: Known<MaxPainRead> = summary && summary.maxPain !== null && summary.distance !== null && summary.distancePct !== null
    ? known({ strike: summary.maxPain, distance: summary.distance, distancePct: summary.distancePct, emMultiple: summary.emMultiple }, `${input.chainSource} OI`)
    : missing(`${input.chainSource} OI`, hasChain ? "Max pain needs open interest across strikes." : "No option chain for this expiry.");

  const expectedMove: Known<ExpectedMoveRead> = summary && summary.expectedMove !== null && summary.emSource
    ? known(
        {
          move: summary.expectedMove,
          pct: (summary.expectedMove / spot) * 100,
          lower: spot - summary.expectedMove,
          upper: spot + summary.expectedMove,
          method: summary.emSource,
        },
        summary.emSource === "iv" ? "ATM IV · 1σ to expiry" : "ATM straddle × 0.85",
      )
    : missing("ATM IV", hasChain ? "The chain has no usable ATM IV or straddle." : "No option chain for this expiry.");

  const days = expiry ? calendarDaysBetween(today, expiry) : NaN;
  const dte: Known<number> = Number.isFinite(days) && days >= 0 ? known(days, "Exchange calendar") : missing("Exchange calendar", "No expiry selected.");

  const events: Known<EventLite[]> = input.events
    ? known(expiry ? eventsBeforeExpiry(input.events, today, expiry) : [], input.eventsSource)
    : missing(input.eventsSource, input.eventsReason ?? "The events calendar is unavailable.");

  return { symbol: input.symbol, expiry, spot, today, iv, trend, pcr, maxPain, expectedMove, dte, events };
}

/** One-line summary above the tiles, e.g. "IV high · range-bound · 1 event before expiry". */
export function regimeHeadline(r: Regime): string {
  const parts: string[] = [];
  parts.push(r.iv.value ? `IV ${r.iv.value.level}` : "IV level unknown");
  parts.push(r.trend.value ? (r.trend.value.dir === "range" ? "range-bound" : r.trend.value.dir === "up" ? "uptrend" : "downtrend") : "trend unknown");
  if (r.events.value) {
    const n = r.events.value.length;
    parts.push(n === 0 ? "no event before expiry" : `${n} event${n === 1 ? "" : "s"} before expiry`);
  }
  return parts.join(" · ");
}
