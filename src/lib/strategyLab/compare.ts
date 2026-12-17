/**
 * Strategies pinned for side-by-side comparison: up to three, each a frozen copy of its legs (the
 * builder's share encoding), kept in localStorage per browser. Share links can carry them as
 * `&cmp=` (encodeComparePins / decodeComparePins).
 */
import { decodeBase64Url, decodeShare, encodeBase64Url, encodeShare, isRecord, makeLegId, type BuilderLeg } from "@/lib/strategy/state";

export const MAX_PINS = 3;
export const PINS_KEY = "mc_sb_compare_v1";

/** Where a pin came from. "ideas" was added later: older stored pins never carry it and stay valid. */
export const PIN_ORIGINS = ["current", "saved", "template", "ideas"] as const;
export type PinOrigin = (typeof PIN_ORIGINS)[number];

export const PIN_ORIGIN_LABEL: Record<PinOrigin, string> = { current: "Builder", saved: "Saved", template: "Template", ideas: "Ideas" };

export function isPinOrigin(x: unknown): x is PinOrigin {
  return typeof x === "string" && (PIN_ORIGINS as readonly string[]).includes(x);
}

export interface ComparePin {
  id: string;
  name: string;
  symbol: string;
  origin: PinOrigin;
  /** encodeShare payload: legs with their entry premiums at the time of pinning. */
  share: string;
  /** Legs only (no name or time), so pinning the same legs twice replaces the older pin. */
  key: string;
  pinnedAt: number;
}

export function makePin(o: { name: string; symbol: string; origin: PinOrigin; legs: BuilderLeg[]; at?: number }): ComparePin {
  const at = o.at ?? Date.now();
  return {
    id: makeLegId(),
    name: o.name.trim().slice(0, 80) || "Untitled",
    symbol: o.symbol,
    origin: o.origin,
    share: encodeShare({ symbol: o.symbol, name: o.name, legs: o.legs, pricedAt: at }),
    key: encodeShare({ symbol: o.symbol, legs: o.legs }),
    pinnedAt: at,
  };
}

/** Add a pin: a pin with the same legs is replaced, the oldest drops off past MAX_PINS. */
export function addPin(pins: ComparePin[], pin: ComparePin): ComparePin[] {
  const rest = pins.filter((p) => p.key !== pin.key);
  const next = [...rest, pin];
  return next.length > MAX_PINS ? next.slice(next.length - MAX_PINS) : next;
}

export function removePin(pins: ComparePin[], id: string): ComparePin[] {
  return pins.filter((p) => p.id !== id);
}

export function pinLegs(pin: ComparePin, lotSizeFor: (symbol: string, expiry: string) => number): BuilderLeg[] {
  return decodeShare(pin.share, lotSizeFor)?.legs ?? [];
}

function isPin(x: unknown): x is ComparePin {
  return (
    isRecord(x) &&
    typeof x.id === "string" &&
    typeof x.name === "string" &&
    typeof x.symbol === "string" &&
    isPinOrigin(x.origin) &&
    typeof x.share === "string" &&
    typeof x.key === "string" &&
    typeof x.pinnedAt === "number"
  );
}

export function loadPins(): ComparePin[] {
  try {
    const raw = window.localStorage.getItem(PINS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(isPin).slice(-MAX_PINS) : [];
  } catch {
    return [];
  }
}

export function savePins(pins: ComparePin[]): void {
  try {
    window.localStorage.setItem(PINS_KEY, JSON.stringify(pins.slice(-MAX_PINS)));
  } catch {
    /* storage blocked: pins last for this visit only */
  }
}

// ───────────────────────────── &cmp= in share links ─────────────────────────────

/** Longest &cmp= value accepted (three full ?s= payloads fit with room to spare). */
export const CMP_MAX_LENGTH = 24_000;

/**
 * Encode up to MAX_PINS pins for a share link: base64url(JSON { v: 1, p: [[name, origin, share], …] }),
 * where `share` is each pin's own encodeShare payload (legs with their entry premiums and price time).
 */
export function encodeComparePins(pins: ComparePin[]): string {
  const p = pins.slice(-MAX_PINS).map((pin) => [pin.name, pin.origin, pin.share]);
  return encodeBase64Url(JSON.stringify({ v: 1, p }));
}

/**
 * Decode &cmp=. All or nothing: any malformed part (bad base64 or JSON, unknown version or origin,
 * more than MAX_PINS pins, a name that is not text, a share payload that does not decode or has no
 * legs) rejects the whole list with null. Never throws. Pins get fresh ids; their price time is kept.
 */
export function decodeComparePins(param: string | null | undefined, lotSizeFor: (symbol: string, expiry: string) => number, now: number = Date.now()): ComparePin[] | null {
  if (typeof param !== "string" || !param || param.length > CMP_MAX_LENGTH) return null;
  try {
    const text = decodeBase64Url(param);
    if (!text) return null;
    const raw: unknown = JSON.parse(text);
    if (!isRecord(raw) || raw.v !== 1 || !Array.isArray(raw.p) || raw.p.length < 1 || raw.p.length > MAX_PINS) return null;
    const out: ComparePin[] = [];
    for (const item of raw.p) {
      if (!Array.isArray(item) || item.length !== 3) return null;
      const [name, origin, share] = item as unknown[];
      if (typeof name !== "string" || name.length > 80 || !isPinOrigin(origin) || typeof share !== "string") return null;
      const st = decodeShare(share, lotSizeFor);
      if (!st || st.legs.length === 0) return null;
      const at = st.pricedAt && st.pricedAt <= now ? st.pricedAt : now;
      out.push(makePin({ name: name || st.name || "Untitled", symbol: st.symbol, origin, legs: st.legs, at }));
    }
    return out;
  } catch {
    return null;
  }
}
