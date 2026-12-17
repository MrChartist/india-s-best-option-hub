/**
 * "Key levels" for the underlying: floor pivots from the previous session, option-derived levels
 * from the chain (OI walls, max pain, gamma flip, absolute gamma) and the ±1σ expected move, as one
 * list of horizontal levels. Pure: no DOM and no chart library. A level that cannot be computed is
 * left out, never filled in.
 */
import { expectedMoveFromIV, formatNumberIN, timeToExpiryYears } from "@/lib/options";
import type { FloorPivots, SessionHLC } from "./pivots";

export type KeyLevelGroup = "pivots" | "walls" | "maxPain" | "gamma" | "expected";
/** ink: spot. bear: resistance-type. bull: support-type. muted: everything else. */
export type KeyLevelTone = "ink" | "muted" | "bull" | "bear";
export type KeyLevelStroke = "solid" | "dashed" | "dotted";

export interface KeyLevel {
  id: string;
  price: number;
  /** Capsule text, e.g. "R1", "Call wall", "+1σ". */
  short: string;
  /** Full name for tooltips and screen readers. */
  name: string;
  /** "spot" is always shown and has no toggle. */
  group: KeyLevelGroup | "spot";
  tone: KeyLevelTone;
  stroke: KeyLevelStroke;
}

export const KEY_LEVEL_GROUPS: ReadonlyArray<{ id: KeyLevelGroup; label: string; title: string }> = [
  { id: "pivots", label: "Pivots", title: "Classic floor pivots (P, R1–R3, S1–S3) from the previous session's high, low and close" },
  { id: "walls", label: "OI walls", title: "Call wall: strike with the most call OI (resistance). Put wall: strike with the most put OI (support)" },
  { id: "maxPain", label: "Max pain", title: "Strike where option buyers' total payoff at expiry is smallest" },
  { id: "gamma", label: "Gamma", title: "Gamma flip (net dealer gamma changes sign) and the absolute-gamma strike" },
  { id: "expected", label: "Expected move", title: "±1σ move to expiry implied by ATM IV" },
];

export interface KeyLevelInput {
  spot?: number | null;
  pivots?: FloorPivots | null;
  callWall?: number | null;
  putWall?: number | null;
  maxPain?: number | null;
  gammaFlip?: number | null;
  absGamma?: number | null;
  expectedMove?: { upper: number; lower: number } | null;
}

const pos = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;

/** All computable levels, highest price first. */
export function buildKeyLevels(i: KeyLevelInput): KeyLevel[] {
  const out: KeyLevel[] = [];
  const add = (id: string, price: number | null | undefined, short: string, name: string, group: KeyLevel["group"], tone: KeyLevelTone, stroke: KeyLevelStroke) => {
    if (pos(price)) out.push({ id, price, short, name, group, tone, stroke });
  };
  add("spot", i.spot, "Spot", "Spot", "spot", "ink", "solid");
  const p = i.pivots;
  if (p) {
    add("R3", p.R3, "R3", "Resistance 3 (floor pivot)", "pivots", "bear", "dashed");
    add("R2", p.R2, "R2", "Resistance 2 (floor pivot)", "pivots", "bear", "dashed");
    add("R1", p.R1, "R1", "Resistance 1 (floor pivot)", "pivots", "bear", "dashed");
    add("P", p.P, "P", "Pivot (floor pivot)", "pivots", "muted", "dashed");
    add("S1", p.S1, "S1", "Support 1 (floor pivot)", "pivots", "bull", "dashed");
    add("S2", p.S2, "S2", "Support 2 (floor pivot)", "pivots", "bull", "dashed");
    add("S3", p.S3, "S3", "Support 3 (floor pivot)", "pivots", "bull", "dashed");
  }
  add("callWall", i.callWall, "Call wall", "Call wall: highest call OI strike", "walls", "bear", "solid");
  add("putWall", i.putWall, "Put wall", "Put wall: highest put OI strike", "walls", "bull", "solid");
  add("maxPain", i.maxPain, "Max pain", "Max pain", "maxPain", "muted", "dotted");
  add("gammaFlip", i.gammaFlip, "γ flip", "Gamma flip: net dealer gamma changes sign", "gamma", "muted", "dotted");
  add("absGamma", i.absGamma, "Abs γ", "Absolute-gamma strike: largest total gamma exposure", "gamma", "muted", "dotted");
  const em = i.expectedMove;
  if (em && pos(em.upper) && pos(em.lower) && em.upper > em.lower) {
    add("emUpper", em.upper, "+1σ", "Expected move, upper (+1σ to expiry)", "expected", "muted", "dashed");
    add("emLower", em.lower, "−1σ", "Expected move, lower (−1σ to expiry)", "expected", "muted", "dashed");
  }
  return out.sort((a, b) => b.price - a.price);
}

/** ±1σ to expiry from ATM IV (decimal, 0.14 = 14%), centred on `anchor`. Null when not computable. */
export function expectedMoveToExpiry(anchor: number, iv: number, expiry: string, now: Date = new Date()): { upper: number; lower: number } | null {
  if (!pos(anchor) || !pos(iv) || !expiry) return null;
  const T = timeToExpiryYears(expiry, now);
  if (!pos(T)) return null;
  const em = expectedMoveFromIV(anchor, iv, T, 1);
  return pos(em.upper) && pos(em.lower) ? { upper: em.upper, lower: em.lower } : null;
}

/**
 * A labelled sample session for sample mode only: close at the sample spot, a range of about one
 * daily σ from the sample ATM IV. Callers must label it "Sample"; never use it for live data.
 */
export function sampleSession(spot: number, iv: number): SessionHLC | null {
  if (!pos(spot) || !pos(iv)) return null;
  const daily = iv / Math.sqrt(252);
  return { high: spot * (1 + 0.55 * daily), low: spot * (1 - 0.65 * daily), close: spot };
}

// ── Toggle persistence ──

export type KeyLevelToggles = Record<KeyLevelGroup, boolean>;
export const KEY_LEVELS_STORAGE_KEY = "oc.keyLevels.groups.v1";
export const DEFAULT_KEY_LEVEL_TOGGLES: KeyLevelToggles = { pivots: true, walls: true, maxPain: true, gamma: true, expected: true };

function storage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function readKeyLevelToggles(store: Storage | null = storage()): KeyLevelToggles {
  const out = { ...DEFAULT_KEY_LEVEL_TOGGLES };
  try {
    const raw = store?.getItem(KEY_LEVELS_STORAGE_KEY);
    if (!raw) return out;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return out;
    for (const g of KEY_LEVEL_GROUPS) {
      const v = (parsed as Record<string, unknown>)[g.id];
      if (typeof v === "boolean") out[g.id] = v;
    }
  } catch {
    /* corrupt value: defaults */
  }
  return out;
}

export function writeKeyLevelToggles(t: KeyLevelToggles, store: Storage | null = storage()): void {
  try {
    store?.setItem(KEY_LEVELS_STORAGE_KEY, JSON.stringify(t));
  } catch {
    /* storage full or blocked: keep the in-memory state */
  }
}

/** Levels whose group is switched on (spot is always kept). */
export function visibleKeyLevels(levels: readonly KeyLevel[], t: KeyLevelToggles): KeyLevel[] {
  return levels.filter((l) => l.group === "spot" || t[l.group]);
}

/** Display precision: whole numbers above 1,000, two decimals below. */
export function levelDecimals(price: number): number {
  return Math.abs(price) >= 1000 ? 0 : 2;
}

/** A level price for display: "24,512" above 1,000, "512.35" below. */
export function formatLevel(price: number): string {
  const d = levelDecimals(price);
  return formatNumberIN(price, d, { minDecimals: d });
}
