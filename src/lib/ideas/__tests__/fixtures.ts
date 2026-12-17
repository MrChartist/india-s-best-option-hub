import type { EventLite, IvLevel, Regime, TrendDir } from "../types";

const IV_RANK: Record<IvLevel, number> = { high: 75, normal: 35, low: 10 };

export interface RegimeSpec {
  iv?: IvLevel | null;
  trend?: TrendDir | null;
  events?: EventLite[] | null;
  pcr?: number | null;
  dte?: number | null;
  emMultiple?: number | null;
}

/** A regime with exactly the signals asked for; null marks a signal as unavailable (with a reason). */
export function makeRegime(spec: RegimeSpec = {}): Regime {
  const spot = 25000;
  const iv = spec.iv === undefined ? "normal" : spec.iv;
  const trend = spec.trend === undefined ? "range" : spec.trend;
  const events = spec.events === undefined ? [] : spec.events;
  const pcr = spec.pcr === undefined ? 1 : spec.pcr;
  const dte = spec.dte === undefined ? 6 : spec.dte;
  const band = pcr === null ? null : pcr < 0.7 ? "call-heavy" : pcr <= 1.2 ? "balanced" : pcr <= 1.6 ? "put-heavy" : "extreme-put";
  return {
    symbol: "NIFTY",
    expiry: "2026-12-23",
    spot,
    today: "2026-12-17",
    iv: iv
      ? { value: { level: iv, rank: IV_RANK[iv], percentile: IV_RANK[iv], current: 14, days: 250 }, source: "India VIX · 250 days" }
      : { value: null, source: "India VIX", reason: "IV rank needs at least 20 days of IV history; 4 days are available." },
    trend: trend
      ? {
          value: {
            dir: trend,
            changePct: trend === "up" ? 3 : trend === "down" ? -3 : 0.2,
            noisePct: 1.5,
            sma: spot,
            last: spot,
            high: spot * 1.03,
            low: spot * 0.97,
            n: 60,
          },
          source: "Daily closes",
        }
      : { value: null, source: "Daily closes", reason: "Daily closes are unavailable." },
    pcr: pcr === null || band === null ? { value: null, source: "Chain OI", reason: "No OI" } : { value: { value: pcr, band, label: band }, source: "Chain OI" },
    maxPain:
      spec.emMultiple === null
        ? { value: null, source: "Chain OI", reason: "No OI" }
        : { value: { strike: 25000, distance: 0, distancePct: 0, emMultiple: spec.emMultiple ?? 0.2 }, source: "Chain OI" },
    expectedMove: { value: { move: 400, pct: 1.6, lower: spot - 400, upper: spot + 400, method: "iv" }, source: "ATM IV · 1σ to expiry" },
    dte: dte === null ? { value: null, source: "Exchange calendar", reason: "No expiry" } : { value: dte, source: "Exchange calendar" },
    events: events === null ? { value: null, source: "Events calendar", reason: "The events calendar is unavailable." } : { value: events, source: "Events calendar" },
  };
}

export const RBI: EventLite = { date: "2026-12-19", title: "RBI policy decision", kind: "india-macro", impact: "high" };
export const HOLIDAY: EventLite = { date: "2026-12-21", title: "Exchange holiday", kind: "holiday", impact: "high" };
