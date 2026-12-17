/**
 * Basis and cost of carry, pure and unit tested.
 *
 *   basis          = future − spot
 *   carry %        = basis ÷ spot × 100
 *   annualised %   = carry % × 365 ÷ days to expiry
 *
 * Days to expiry are IST calendar days from the trade date (or "now" in IST) to the expiry date.
 * Annualising over zero or negative days is meaningless, so it returns null (shown as "—").
 */
import { calendarDaysBetween, istDateString, isValidIsoDate } from "@/lib/options";

const fin = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const round = (x: number, dp: number) => Math.round(x * 10 ** dp) / 10 ** dp;

/** Future minus spot, in rupees (index points for indices). Null when either price is missing. */
export function basisPoints(fut: number | null | undefined, spot: number | null | undefined): number | null {
  if (!fin(fut) || !fin(spot) || fut <= 0 || spot <= 0) return null;
  return round(fut - spot, 2);
}

/** Basis as a percent of spot. */
export function carryPct(fut: number | null | undefined, spot: number | null | undefined): number | null {
  const b = basisPoints(fut, spot);
  if (b === null || !fin(spot)) return null;
  return round((b / spot) * 100, 4);
}

/** Carry % annualised over `days` calendar days; null when days ≤ 0 or inputs are missing. */
export function annualisedCarryPct(
  fut: number | null | undefined,
  spot: number | null | undefined,
  days: number | null | undefined,
): number | null {
  const c = carryPct(fut, spot);
  if (c === null || !fin(days) || days <= 0) return null;
  return round((c * 365) / days, 2);
}

/**
 * IST calendar days from `from` to `expiry` (yyyy-mm-dd). `from` is an ISO date or an instant,
 * converted to its IST calendar date. Null on bad input. Can be 0 (expiry day) or negative.
 */
export function daysToExpiryIST(from: string | Date, expiry: string): number | null {
  const start = typeof from === "string" ? from : istDateString(from);
  if (!isValidIsoDate(start) || !isValidIsoDate(expiry)) return null;
  const d = calendarDaysBetween(start, expiry);
  return fin(d) ? d : null;
}

export interface CarryRow {
  label: string;
  expiry: string;
  fut: number | null;
  spot: number | null;
  basis: number | null;
  carryPct: number | null;
  days: number | null;
  annualisedPct: number | null;
}

/** One row per series for the basis and carry table. */
export function carryRows(
  tradeDate: string,
  spot: number | null,
  series: ReadonlyArray<{ label: string; expiry: string; price: number | null }>,
): CarryRow[] {
  return series.map((s) => {
    const days = daysToExpiryIST(tradeDate, s.expiry);
    return {
      label: s.label,
      expiry: s.expiry,
      fut: fin(s.price) ? s.price : null,
      spot: fin(spot) ? spot : null,
      basis: basisPoints(s.price, spot),
      carryPct: carryPct(s.price, spot),
      days,
      annualisedPct: annualisedCarryPct(s.price, spot, days),
    };
  });
}
