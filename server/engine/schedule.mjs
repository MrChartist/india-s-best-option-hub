/**
 * When the background engine runs: the regular NSE session (09:15–15:30 IST, Mon–Fri) and any
 * operator-declared special session (server/lib/marketHours.mjs), minus the exchange holidays from
 * the proxy's NSE holiday calendar. Pre-open does not count: chains are not trading yet.
 */
import { istParts, marketSession } from "../lib/marketHours.mjs";

/**
 * { open, reason, istDate }. `holidays` is a list of ISO dates (yyyy-mm-dd) or null when the
 * calendar is unreachable (then only weekends and hours are checked).
 */
export function engineWindow(now = new Date(), holidays = null) {
  const ist = istParts(now);
  const istDate = `${ist.year}-${String(ist.month).padStart(2, "0")}-${String(ist.day).padStart(2, "0")}`;
  const s = marketSession(now);
  if (s.state === "SPECIAL") return { open: true, reason: s.label, istDate };
  if (Array.isArray(holidays) && holidays.includes(istDate)) return { open: false, reason: "Exchange holiday", istDate };
  if (s.state === "OPEN") return { open: true, reason: "Market open", istDate };
  if (s.state === "PRE_OPEN") return { open: false, reason: "Pre-open (starts 09:15 IST)", istDate };
  return { open: false, reason: s.label, istDate };
}
