/**
 * Ideas: shared types. The page turns the market's current state (a "regime") into strategy
 * families with a small, pure rules engine, then builds concrete legs on the real chain and ranks
 * them with the optimizer's utility (POP and return on funds) plus the rule's fit.
 *
 * Every number carries the name of where it came from (`source`), and every signal that could not
 * be computed carries a plain reason instead of a made-up value.
 */
import type { Leg } from "@/lib/options";
import type { PCRBand } from "@/lib/oiUtils";

export type IvLevel = "high" | "normal" | "low";
export type TrendDir = "up" | "down" | "range";

/** The inputs a rule can depend on. A rule whose input is missing is skipped, with the reason shown. */
export type SignalKey = "iv" | "trend" | "pcr" | "maxPain" | "expectedMove" | "dte" | "events";

export interface IvRead {
  level: IvLevel;
  /** IV rank 0–100 over the history window. */
  rank: number;
  /** IV percentile 0–100, when available. */
  percentile: number | null;
  /** Current IV in percent (India VIX or ATM IV30). */
  current: number;
  /** Days of history behind the rank. */
  days: number;
}

export interface TrendRead {
  dir: TrendDir;
  /** Close-to-close change over the lookback, percent. */
  changePct: number;
  /** Half a 1σ move over the lookback, percent: moves inside ±noise count as a range. */
  noisePct: number;
  sma: number;
  last: number;
  /** Highest and lowest close of the lookback. */
  high: number;
  low: number;
  /** Closes used. */
  n: number;
}

export interface PcrRead {
  value: number;
  band: PCRBand;
  label: string;
}

export interface MaxPainRead {
  strike: number;
  /** Max pain − spot (points). */
  distance: number;
  distancePct: number;
  /** |distance| ÷ expected move, when the move is known. */
  emMultiple: number | null;
}

export interface ExpectedMoveRead {
  /** 1σ move to expiry, points. */
  move: number;
  pct: number;
  lower: number;
  upper: number;
  method: "iv" | "straddle";
}

export interface EventLite {
  date: string;
  title: string;
  kind: string;
  impact: "high" | "medium" | "low";
}

/** A signal that is either known (value set) or unknown (reason set). */
export interface Known<T> {
  value: T | null;
  /** Where the number comes from, e.g. "India VIX · 248 days". */
  source: string;
  /** Why the value is missing. Set only when value is null. */
  reason?: string;
}

export interface Regime {
  symbol: string;
  expiry: string;
  spot: number;
  today: string;
  iv: Known<IvRead>;
  trend: Known<TrendRead>;
  pcr: Known<PcrRead>;
  maxPain: Known<MaxPainRead>;
  expectedMove: Known<ExpectedMoveRead>;
  dte: Known<number>;
  /** Events between today and the expiry (empty list = none known; null value = calendar unavailable). */
  events: Known<EventLite[]>;
}

// ── Families and rules ──

export type FamilyId =
  | "iron_condor"
  | "short_strangle"
  | "iron_fly"
  | "long_straddle"
  | "long_strangle"
  | "call_calendar"
  | "bull_call_spread"
  | "bull_put_spread"
  | "bear_put_spread"
  | "bear_call_spread";

export type FamilyBias = "neutral" | "bullish" | "bearish" | "volatile";

export interface FamilyDef {
  id: FamilyId;
  label: string;
  /** Strategy template the legs are resolved from (src/lib/strategyTemplates.ts). */
  templateId: string;
  bias: FamilyBias;
  premium: "credit" | "debit";
  /** Maximum loss is capped. */
  definedRisk: boolean;
  /** Needs a second (later) expiry. */
  multiExpiry: boolean;
}

export interface FamilyPick {
  family: FamilyId;
  /** How well the family fits the regime, 0..1 (rule weight after modifiers). */
  fit: number;
  ruleId: string;
  /** One line that cites the signals. */
  why: string;
  /** Extra caveats from modifiers (event ahead, expiry day, PCR tilt). */
  notes: string[];
}

export interface RuleOutcome {
  ruleId: string;
  title: string;
  /** Set when the rule fired. */
  why?: string;
  /** Set when the rule was skipped for a missing input. */
  reason?: string;
}

export interface RulesResult {
  picks: FamilyPick[];
  fired: RuleOutcome[];
  skipped: RuleOutcome[];
  /** Rules whose inputs were present but whose conditions did not match today. */
  notMatched: RuleOutcome[];
  /** Families removed by the risk preference, with why. */
  filtered: Array<{ family: FamilyId; reason: string }>;
}

// ── Concrete ideas ──

export interface Idea {
  id: string;
  family: FamilyId;
  name: string;
  /** "Iron condor 24,200/24,300/25,700/25,800". */
  label: string;
  why: string;
  notes: string[];
  /** What would make this wrong. */
  wrong: string;
  legs: Leg[];
  expiry: string;
  maxProfit: number;
  maxLoss: number;
  unlimitedProfit: boolean;
  unlimitedLoss: boolean;
  /** Max profit/loss read off a grid at the front expiry (calendars). */
  maxIsEstimate: boolean;
  breakevens: number[];
  /** 0..1 */
  pop: number;
  /** Funds required, rupees (SPAN-style estimate, approx.). */
  margin: number;
  /** Net position theta, rupees per calendar day. */
  thetaPerDay: number;
  /** max profit ÷ |max loss|, when both are finite. */
  rewardRisk: number | null;
  /** max profit ÷ funds required. */
  returnOnMargin: number | null;
  /** + credit, − debit (rupees). */
  netPremium: number;
  definedRisk: boolean;
  fit: number;
  /** Payoff at expiry across the sparkline grid (rupees). */
  payoff: Array<{ spot: number; pnl: number }>;
}

export interface RankedIdea extends Idea {
  score: number;
  utility: number;
  rank: number;
}
