/**
 * Pure Strategy Builder state shared by lib and UI code: leg identity and immutable edits, base64url,
 * the ?legs= basket contract (option chain, optimizer, calculators) and ?s= share links. No React and
 * nothing from src/components, so lib modules (strategyLab, ideas) can depend on it.
 */
import { isFiniteNumber, normalizeExpiry, type Leg } from "@/lib/options";

// ───────────────────────────── Legs ─────────────────────────────

export interface BuilderLeg extends Leg {
  id: string;
  enabled: boolean;
  /** Premium typed by the user: "refresh to LTP" leaves it alone. */
  manual?: boolean;
  /** Needs a market price (structure changed, or only a model price was available so far). */
  requote?: boolean;
}

let legCounter = 0;
export function makeLegId(): string {
  legCounter += 1;
  return `leg-${Date.now().toString(36)}-${legCounter.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function toBuilderLegs(legs: Leg[]): BuilderLeg[] {
  return legs.map((l) => ({ ...l, id: makeLegId(), enabled: l.enabled !== false }));
}

/** Immutable single-leg update. Returns the same array when the id is unknown. */
export function updateLegById(legs: BuilderLeg[], id: string, patch: Partial<BuilderLeg>): BuilderLeg[] {
  let hit = false;
  const next = legs.map((l) => {
    if (l.id !== id) return l;
    hit = true;
    return { ...l, ...patch, id: l.id };
  });
  return hit ? next : legs;
}

export function flipSide(leg: BuilderLeg): BuilderLeg {
  return { ...leg, side: leg.side === "BUY" ? "SELL" : "BUY" };
}

/** Shift option strikes by `dir` steps (FUT legs untouched). Only the given ids when provided. */
export function shiftStrikes(legs: BuilderLeg[], dir: number, step: number, ids?: string[]): BuilderLeg[] {
  const s = step > 0 ? step : 50;
  return legs.map((l) => {
    if (l.type === "FUT" || (ids && !ids.includes(l.id))) return l;
    const strike = Math.max(s, Math.round((l.strike + dir * s) / s) * s);
    return { ...l, strike, manual: false, requote: true };
  });
}

export function clampLots(v: number): number {
  return Number.isFinite(v) ? Math.max(1, Math.min(5000, Math.round(v))) : 1;
}

// ───────────────────────────── base64url ─────────────────────────────

export function encodeBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeBase64Url(input: string): string | null {
  try {
    const b64 = input.trim().replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const bin = atob(padded);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

// ───────────────────────────── ?legs= basket contract ─────────────────────────────

/** One leg as it arrives in ?legs= (lenient on case, aliases and numeric strings). */
export interface BasketLeg {
  symbol: string;
  expiry: string;
  strike: number;
  type: "CE" | "PE" | "FUT";
  side: "BUY" | "SELL";
  lots: number;
  premium: number;
  iv?: number;
  /** True when `iv` came from an explicit `ivPct` field and is already a decimal (no unit guessing). */
  ivExact?: boolean;
}

const upper = (v: unknown): unknown => (typeof v === "string" ? v.trim().toUpperCase() : v);

export function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

/** "B", "long", "buy" → BUY; "S", "short", "sell" → SELL. */
export function readSide(v: unknown): "BUY" | "SELL" | null {
  const s = upper(v);
  if (s === "BUY" || s === "B" || s === "LONG") return "BUY";
  if (s === "SELL" || s === "S" || s === "SHORT") return "SELL";
  return null;
}

/** "call", "C", "ce" → CE; "put", "P" → PE; "future(s)", "fut" → FUT. */
export function readType(v: unknown): "CE" | "PE" | "FUT" | null {
  const s = upper(v);
  if (s === "CE" || s === "CALL" || s === "C") return "CE";
  if (s === "PE" || s === "PUT" || s === "P") return "PE";
  if (s === "FUT" || s === "FUTURE" || s === "FUTURES") return "FUT";
  return null;
}

/** Number or numeric string → finite number, else NaN. Booleans, objects and blanks are rejected. */
function toNumber(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "") return Number(v);
  return NaN;
}

/** Optional numeric field: missing → fallback; present but invalid → NaN (the leg is rejected). */
function optionalNumber(v: unknown, fallback: number | undefined): number | undefined {
  if (v === undefined || v === null) return fallback;
  return toNumber(v);
}

/** Validate one unknown ?legs= entry. Returns null for anything malformed (never throws). */
export function readBasketLeg(item: unknown): BasketLeg | null {
  if (!isRecord(item)) return null;
  const symbol = upper(item.symbol);
  if (typeof symbol !== "string" || symbol.length < 1 || symbol.length > 30) return null;
  const expiry = item.expiry;
  if (typeof expiry !== "string" || expiry.length < 1 || expiry.length > 40) return null;
  const strike = toNumber(item.strike ?? 0);
  if (!Number.isFinite(strike) || strike < 0) return null;
  const type = readType(item.type);
  const side = readSide(item.side);
  if (!type || !side) return null;
  const lots = optionalNumber(item.lots, 1) as number;
  if (!Number.isFinite(lots) || lots <= 0) return null;
  const premium = optionalNumber(item.premium, 0) as number;
  if (!Number.isFinite(premium) || premium < 0) return null;
  // `ivPct` (written by encodeLegsParam) states its unit, so it wins over the ambiguous `iv`.
  const ivPct = optionalNumber(item.ivPct, undefined);
  if (ivPct !== undefined) {
    if (!Number.isFinite(ivPct) || ivPct < 0) return null;
    return { symbol, expiry, strike, type, side, lots, premium, iv: ivPct / 100, ivExact: true };
  }
  const iv = optionalNumber(item.iv, undefined);
  if (iv !== undefined && (!Number.isFinite(iv) || iv < 0)) return null;
  return { symbol, expiry, strike, type, side, lots, premium, iv };
}

/**
 * Legacy `iv` in the basket may be percent (NSE convention, 14.2) or decimal (0.142).
 * Anything above 3 is read as percent. Returns a decimal or undefined. Not used for `ivPct`,
 * whose unit is explicit.
 */
export function normaliseIv(iv: number | undefined): number | undefined {
  if (iv === undefined || !Number.isFinite(iv) || iv <= 0) return undefined;
  return iv > 3 ? iv / 100 : iv;
}

/** Decode ?legs=<base64url(JSON array)>. Invalid entries are dropped, never thrown. */
export function parseLegsParam(param: string | null | undefined, lotSizeFor: (symbol: string, expiry: string) => number): BuilderLeg[] {
  if (!param) return [];
  const text = decodeBase64Url(param);
  if (!text) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return [];
  }
  const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" && Array.isArray((raw as { legs?: unknown }).legs) ? (raw as { legs: unknown[] }).legs : [];
  const out: BuilderLeg[] = [];
  for (const item of list.slice(0, 40)) {
    const b = readBasketLeg(item);
    if (!b) continue;
    const expiry = normalizeExpiry(b.expiry);
    if (!expiry) continue;
    if (b.type !== "FUT" && !(b.strike > 0)) continue;
    out.push({
      id: makeLegId(),
      enabled: true,
      symbol: b.symbol,
      type: b.type,
      side: b.side,
      strike: b.type === "FUT" ? 0 : b.strike,
      expiry,
      lots: clampLots(b.lots),
      lotSize: lotSizeFor(b.symbol, expiry),
      premium: Math.round(b.premium * 100) / 100,
      iv: b.ivExact ? (b.iv !== undefined && b.iv > 0 ? b.iv : undefined) : normaliseIv(b.iv),
      manual: b.premium > 0,
      requote: !(b.premium > 0),
    });
  }
  return out;
}

/**
 * Encode legs in the shared basket shape. IV goes out as `ivPct` (percent, unit explicit) so a
 * leg IV of 3% or less is not mistaken for a decimal and inflated 100x on the way back in.
 */
export function encodeLegsParam(legs: Leg[]): string {
  const basket = legs.map((l) => ({
    symbol: l.symbol,
    expiry: l.expiry,
    strike: l.strike,
    type: l.type,
    side: l.side,
    lots: l.lots,
    premium: l.premium,
    ivPct: l.iv !== undefined ? Math.round(l.iv * 1_000_000) / 10_000 : undefined,
  }));
  return encodeBase64Url(JSON.stringify(basket));
}

// ───────────────────────────── ?s= share links ─────────────────────────────

/** Where the prices in a share link came from when it was created. */
export type ShareSource = "live" | "sample" | "delayed";

export interface ShareState {
  symbol: string;
  name?: string;
  legs: BuilderLeg[];
  /** Epoch ms when the entry prices were captured (v2 links). */
  pricedAt?: number;
  /** Data source of those prices (v2 links). */
  source?: ShareSource;
  /** Underlying price at capture (v2 links). */
  spot?: number;
}

/**
 * Share payload. v1: { v, sym, n?, legs }. v2 adds ts (epoch ms), src and spot so a shared link opens
 * as a frozen, labelled snapshot. Each leg is [type, side, strike, expiry, lots, premium, iv|null, enabled].
 */
export function encodeShare(state: ShareState): string {
  const payload: Record<string, unknown> = {
    v: 2,
    sym: state.symbol,
    n: state.name || undefined,
    legs: state.legs.slice(0, 40).map((l) => [
      l.type,
      l.side,
      l.strike,
      l.expiry,
      l.lots,
      Math.round(l.premium * 100) / 100,
      l.iv !== undefined && Number.isFinite(l.iv) ? Math.round(l.iv * 10000) / 10000 : null,
      l.enabled ? 1 : 0,
    ]),
  };
  if (isFiniteNumber(state.pricedAt) && state.pricedAt > 0) payload.ts = Math.round(state.pricedAt);
  if (state.source) payload.src = state.source;
  if (isFiniteNumber(state.spot) && state.spot > 0) payload.spot = Math.round(state.spot * 100) / 100;
  return encodeBase64Url(JSON.stringify(payload));
}

const SHARE_SOURCES: readonly ShareSource[] = ["live", "sample", "delayed"];

function readShareLeg(raw: unknown, symbol: string, lotSizeFor: (symbol: string, expiry: string) => number): BuilderLeg | null {
  if (!Array.isArray(raw) || raw.length !== 8) return null;
  const [t, sd, strike, exp, lots, premium, iv, en] = raw as unknown[];
  const type = readType(t);
  const side = readSide(sd);
  if (!type || !side) return null;
  if (!isFiniteNumber(strike) || strike < 0) return null;
  if (typeof exp !== "string" || exp.length < 1 || exp.length > 40) return null;
  if (!isFiniteNumber(lots) || lots <= 0) return null;
  if (!isFiniteNumber(premium) || premium < 0) return null;
  if (!(iv === null || (isFiniteNumber(iv) && iv >= 0))) return null;
  if (en !== 0 && en !== 1) return null;
  if (type !== "FUT" && !(strike > 0)) return null;
  const expiry = normalizeExpiry(exp);
  if (!expiry) return null;
  const lotSize = lotSizeFor(symbol, expiry);
  return {
    id: makeLegId(),
    symbol,
    type,
    side,
    strike: type === "FUT" ? 0 : strike,
    expiry,
    lots: clampLots(lots),
    lotSize: isFiniteNumber(lotSize) && lotSize > 0 ? lotSize : 1,
    premium,
    iv: iv ?? undefined,
    enabled: en === 1,
    manual: true,
  };
}

/** Decode a ?s= share link (v1 or v2). Malformed input returns null; it never throws. */
export function decodeShare(param: string | null | undefined, lotSizeFor: (symbol: string, expiry: string) => number): ShareState | null {
  if (typeof param !== "string" || !param || param.length > 20000) return null;
  try {
    const text = decodeBase64Url(param);
    if (!text) return null;
    const raw: unknown = JSON.parse(text);
    if (!isRecord(raw) || (raw.v !== 1 && raw.v !== 2)) return null;
    const { sym, n, legs } = raw;
    if (typeof sym !== "string" || sym.trim().length < 1 || sym.length > 30) return null;
    if (n !== undefined && (typeof n !== "string" || n.length > 80)) return null;
    if (!Array.isArray(legs) || legs.length > 40) return null;
    const symbol = sym.trim().toUpperCase();
    const out: BuilderLeg[] = [];
    for (const item of legs) {
      const leg = readShareLeg(item, symbol, lotSizeFor);
      if (leg) out.push(leg);
    }
    const state: ShareState = { symbol, name: n, legs: out };
    if (raw.v === 2) {
      if (isFiniteNumber(raw.ts) && raw.ts > 0) state.pricedAt = raw.ts;
      if (typeof raw.src === "string" && (SHARE_SOURCES as readonly string[]).includes(raw.src)) state.source = raw.src as ShareSource;
      if (isFiniteNumber(raw.spot) && raw.spot > 0) state.spot = raw.spot;
    }
    return state;
  } catch {
    return null;
  }
}
