/**
 * Strategies pinned for side-by-side comparison: up to three, each a frozen copy of its legs (the
 * builder's share encoding), kept in localStorage per browser.
 */
import { decodeShare, encodeShare, isRecord, makeLegId, type BuilderLeg } from "@/components/strategy/strategyState";

export const MAX_PINS = 3;
export const PINS_KEY = "mc_sb_compare_v1";

export type PinOrigin = "current" | "saved" | "template";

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
    (x.origin === "current" || x.origin === "saved" || x.origin === "template") &&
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
