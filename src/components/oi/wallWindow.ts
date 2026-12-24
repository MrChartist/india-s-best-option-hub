import type { OptionData } from "@/lib/mockData";
import { findATMStrike } from "@/lib/options";

export interface OiWalls {
  /** Rows around ATM, ascending, wide enough to include both walls and max pain when they are near. */
  rows: OptionData[];
  atm: number;
  /** Strike with the most call / put open interest in the whole chain (NaN when there is none). */
  call: number;
  put: number;
}

const top = (rows: OptionData[], side: "ce" | "pe"): number => {
  let best = NaN;
  let oi = 0;
  for (const r of rows) {
    if (r[side].oi > oi) {
      oi = r[side].oi;
      best = r.strikePrice;
    }
  }
  return best;
};

/**
 * The strikes drawn in the headline chart: at least `near` each side of ATM, stretched to take in
 * the call wall, the put wall and max pain, but never more than `cap` each side.
 */
export function oiWalls(chain: OptionData[], spot: number, maxPain: number, near = 7, cap = 16): OiWalls {
  const all = chain.filter((r) => r.strikePrice > 0).sort((a, b) => a.strikePrice - b.strikePrice);
  if (all.length === 0) return { rows: [], atm: NaN, call: NaN, put: NaN };
  const call = top(all, "ce");
  const put = top(all, "pe");
  const atm = findATMStrike(all, spot);
  const at = Math.max(0, all.findIndex((r) => r.strikePrice === atm));
  const reach = [call, put, maxPain].map((k) => all.findIndex((r) => r.strikePrice === k)).filter((i) => i >= 0);
  const lo = Math.max(0, at - cap, Math.min(at - near, ...reach.map((i) => i - 1)));
  const hi = Math.min(all.length - 1, at + cap, Math.max(at + near, ...reach.map((i) => i + 1)));
  return { rows: all.slice(lo, hi + 1), atm, call, put };
}

/** Centre of `price` on a row of equal strike slots, 0..100 (percent). NaN when the price is off the row. */
export function slotPosition(strikes: number[], price: number): number {
  const n = strikes.length;
  if (n < 2 || !Number.isFinite(price) || price < strikes[0] || price > strikes[n - 1]) return NaN;
  let i = 0;
  while (i < n - 2 && price > strikes[i + 1]) i++;
  const w = (price - strikes[i]) / (strikes[i + 1] - strikes[i]);
  return ((i + w + 0.5) / n) * 100;
}
