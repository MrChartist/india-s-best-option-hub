import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  backfillIvHistory,
  constantMaturityIv,
  decodeRecorderLine,
  deriveEodRow,
  expiryMetrics,
  isMonthlyExpiry,
  ivAtDelta,
  ivHistoryPayload,
  ivHistorySummary,
  listIvHistoryGaps,
  maxPainOf,
  otmSmile,
  parseIvHistoryQuery,
  pickExpiries,
  readIvHistory,
  upsertIvRows,
} from "./ivHistory.mjs";
import { DEFAULT_RATE, daysBetween } from "./blackScholes.mjs";

// ── Fixture chains priced with Black-Scholes from a known smile ──

function ncdf(x) {
  // Abramowitz-Stegun 7.1.26 via erf, as the solver uses: differences are far below 0.01 vol points.
  const s = x < 0 ? -1 : 1;
  const a = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * a);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
  return 0.5 * (1 + s * y);
}
function bs(type, S, K, vol, years, r = DEFAULT_RATE) {
  const d1 = (Math.log(S / K) + (r + 0.5 * vol * vol) * years) / (vol * Math.sqrt(years));
  const d2 = d1 - vol * Math.sqrt(years);
  return type === "CE" ? S * ncdf(d1) - K * Math.exp(-r * years) * ncdf(d2) : K * Math.exp(-r * years) * ncdf(-d2) - S * ncdf(-d1);
}
function callDelta(S, K, vol, years, r = DEFAULT_RATE) {
  return ncdf((Math.log(S / K) + (r + 0.5 * vol * vol) * years) / (vol * Math.sqrt(years)));
}

// 2026-12-17 15:29 IST
const TS = Date.parse("2026-12-17T15:29:00+05:30");
const DATE = "2026-12-17";

/** IV (decimal) by strike: a put-skewed smile (puts richer, both wings up). */
const smile = (S) => (K) => {
  const m = Math.log(K / S);
  return 0.14 - 0.25 * m + 6 * m * m;
};

function line({ ts = TS, expiry, spot = 20000, step = 100, from = 0.8, to = 1.2, vol = smile(spot), oi = () => 1000 }) {
  const years = Math.max(daysBetween(new Date(ts), expiry), 0.25) / 365;
  const rows = [];
  for (let K = Math.round((spot * from) / step) * step; K <= spot * to; K += step) {
    for (const [side, type] of [[0, "CE"], [1, "PE"]]) {
      const p = Math.round(bs(type, spot, K, vol(K), years) * 100) / 100;
      rows.push([K, side, p, oi(K, type), 10, 0, 0, 0, null, null]);
    }
  }
  return { v: 1, ts, symbol: "NIFTY", expiry, spot, source: "dhan", rows };
}
const snap = (o) => decodeRecorderLine(JSON.stringify(line(o)));

describe("expiry selection", () => {
  it("marks the last expiry of a month as monthly", () => {
    expect(isMonthlyExpiry("2026-12-29")).toBe(true);
    expect(isMonthlyExpiry("2026-12-22")).toBe(false);
    expect(isMonthlyExpiry("2027-01-26")).toBe(true);
    expect(isMonthlyExpiry("bad")).toBe(false);
  });

  it("picks near, next and a monthly at least a week out; today's expiry is skipped", () => {
    expect(pickExpiries(["2026-12-17", "2026-12-22", "2026-12-29", "2027-01-26"], DATE)).toEqual({ near: "2026-12-22", next: "2026-12-29", monthly: "2026-12-29" });
    expect(pickExpiries(["2026-12-22", "2026-12-29", "2027-01-26"], "2026-12-23")).toEqual({ near: "2026-12-29", next: "2027-01-26", monthly: "2027-01-26" });
    expect(pickExpiries([], DATE)).toEqual({ near: null, next: null, monthly: null });
  });
});

describe("EOD derivation on fixture snapshots", () => {
  const expiry = "2027-01-14"; // ~28 days out: the skew expiry
  const s = snap({ expiry });

  it("solves IV from prices and keeps only OTM legs", () => {
    const { points } = otmSmile(s);
    expect(points.length).toBeGreaterThan(20);
    for (const p of points) expect(p.side === "CE" ? p.strike >= 20000 : p.strike <= 20000).toBe(true);
    const atm = points.find((p) => p.strike === 20000 && p.side === "CE");
    expect(atm.iv).toBeCloseTo(14, 1);
  });

  it("interpolates the 25-delta IV between the two bracketing strikes", () => {
    const S = 20000;
    const years = daysBetween(new Date(TS), expiry) / 365;
    const vol = smile(S);
    const calls = [];
    for (let K = 20000; K <= 24000; K += 100) calls.push({ K, d: callDelta(S, K, vol(K), years), iv: vol(K) * 100 });
    const i = calls.findIndex((c, j) => j > 0 && calls[j - 1].d >= 0.25 && c.d < 0.25);
    const [a, b] = [calls[i - 1], calls[i]];
    const expected = a.iv + ((b.iv - a.iv) * (a.d - 0.25)) / (a.d - b.d);
    const m = expiryMetrics(s);
    expect(m.iv25c).toBeCloseTo(expected, 1);
    // Strictly between the neighbours: interpolated, not snapped to a strike.
    expect(m.iv25c).toBeGreaterThan(Math.min(a.iv, b.iv) - 0.01);
    expect(m.iv25c).toBeLessThan(Math.max(a.iv, b.iv) + 0.01);
    expect(Math.abs(m.iv25c - a.iv)).toBeGreaterThan(0.005);
    expect(Math.abs(m.iv25c - b.iv)).toBeGreaterThan(0.005);
  });

  it("returns null when no strikes bracket 25 delta", () => {
    expect(ivAtDelta([{ side: "CE", strike: 1, iv: 10, delta: 0.45 }, { side: "CE", strike: 2, iv: 11, delta: 0.35 }], 0.25)).toBeNull();
  });

  it("gives a negative risk reversal and a positive butterfly for a put-skewed smile", () => {
    const m = expiryMetrics(s);
    expect(m.iv25p).toBeGreaterThan(m.iv25c);
    expect(m.rr25).toBeLessThan(0);
    expect(m.rr25).toBeCloseTo(m.iv25c - m.iv25p, 1);
    expect(m.bf25).toBeGreaterThan(0);
    expect(m.bf25).toBeCloseTo((m.iv25c + m.iv25p) / 2 - m.atmIv, 1);
  });

  it("flips the risk reversal sign for a call-skewed smile", () => {
    const callSkew = (K) => 0.14 + 0.25 * Math.log(K / 20000) + 6 * Math.log(K / 20000) ** 2;
    const m = expiryMetrics(snap({ expiry, vol: callSkew }));
    expect(m.rr25).toBeGreaterThan(0);
    expect(m.bf25).toBeGreaterThan(0);
  });

  it("reads IV at fixed moneyness, on a strike and between strikes", () => {
    const on = expiryMetrics(s).moneyness;
    expect(Object.keys(on)).toEqual(["90", "95", "100", "105", "110"]);
    expect(on["95"]).toBeCloseTo(smile(20000)(19000) * 100, 1);
    expect(on["105"]).toBeCloseTo(smile(20000)(21000) * 100, 1);
    expect(on["100"]).toBeCloseTo(14, 1);
    // Spot 20030: 95 % = 19028.5 lies between the 19000 and 19100 strikes.
    const between = expiryMetrics(snap({ expiry, spot: 20030, vol: smile(20030) })).moneyness;
    const lo = smile(20030)(19000) * 100;
    const hi = smile(20030)(19100) * 100;
    expect(between["95"]).toBeGreaterThan(Math.min(lo, hi) - 0.02);
    expect(between["95"]).toBeLessThan(Math.max(lo, hi) + 0.02);
    // Outside the quoted strikes there is no value (no extrapolation).
    expect(expiryMetrics(snap({ expiry, from: 0.97, to: 1.03 })).moneyness["90"]).toBeNull();
  });

  it("computes PCR and max pain from open interest", () => {
    const rows = [
      { strike: 100, side: "CE", oi: 10 },
      { strike: 110, side: "CE", oi: 50 },
      { strike: 90, side: "PE", oi: 60 },
      { strike: 100, side: "PE", oi: 20 },
    ];
    expect(maxPainOf(rows)).toBe(100);
    const m = expiryMetrics(snap({ expiry, oi: (_K, t) => (t === "PE" ? 1500 : 1000) }));
    expect(m.pcr).toBeCloseTo(1.5, 3);
  });

  it("builds a row with near, next and monthly ATM IV, IV30 and skew from the ~30-day expiry", () => {
    const snaps = [
      snap({ expiry: "2026-12-22", vol: () => 0.12 }),
      snap({ expiry: "2026-12-29", vol: () => 0.13 }),
      snap({ expiry: "2027-01-14" }),
      snap({ expiry: "2027-01-28", vol: () => 0.15 }),
      // An earlier line of the same expiry must be ignored (last snapshot wins).
      { ...snap({ expiry: "2026-12-22", vol: () => 0.3 }), ts: TS - 3600_000 },
    ];
    const row = deriveEodRow({ symbol: "NIFTY", date: DATE, snapshots: snaps });
    expect(row).toMatchObject({ v: 1, date: DATE, symbol: "NIFTY", spot: 20000, source: "snapshot" });
    expect(row.expiries.near.expiry).toBe("2026-12-22");
    expect(row.expiries.next.expiry).toBe("2026-12-29");
    expect(row.expiries.monthly.expiry).toBe("2026-12-29");
    expect(row.atm.near).toBeCloseTo(12, 1);
    expect(row.atm.next).toBeCloseTo(13, 1);
    expect(row.atm.monthly).toBeCloseTo(13, 1);
    // Only near/next/monthly feed IV30: both are under 30 days, so IV30 is the flat longest (13).
    expect(row.iv30).toBeCloseTo(13, 1);
    expect(row.skewExpiry).toBe("2026-12-29");
    expect(row.pcrExpiry).toBe("2026-12-22");
  });

  it("returns null when nothing can be solved (no fabricated rows)", () => {
    expect(deriveEodRow({ symbol: "NIFTY", date: DATE, snapshots: [] })).toBeNull();
    const empty = { ...snap({ expiry: "2026-12-22" }), rows: [] };
    expect(deriveEodRow({ symbol: "NIFTY", date: DATE, snapshots: [empty] })).toBeNull();
  });

  it("keeps a slot empty when its chain is missing from the expiry list", () => {
    const row = deriveEodRow({ symbol: "NIFTY", date: DATE, snapshots: [snap({ expiry: "2026-12-29" })], expiryList: ["2026-12-22", "2026-12-29"] });
    expect(row.expiries.near).toBeNull();
    expect(row.atm.near).toBeNull();
    expect(row.expiries.next.expiry).toBe("2026-12-29");
    expect(row.pcr).toBeNull();
  });

  it("interpolates IV30 in total variance", () => {
    expect(constantMaturityIv([{ dte: 10, iv: 10 }, { dte: 50, iv: 20 }], 30)).toBeCloseTo(Math.sqrt((100 * 10 + ((400 * 50 - 100 * 10) * 20) / 40) / 30), 6);
    expect(constantMaturityIv([], 30)).toBeNull();
  });
});

describe("gaps", () => {
  it("lists missing trading days, skipping weekends and holidays, never filling them", () => {
    // 2026-12-14 Mon … 2026-12-18 Fri, 21 Mon.
    const dates = ["2026-12-14", "2026-12-16"];
    expect(listIvHistoryGaps(dates, { from: "2026-12-14", to: "2026-12-21", holidays: ["2026-12-18"] })).toEqual(["2026-12-15", "2026-12-17", "2026-12-21"]);
    expect(listIvHistoryGaps(dates, { from: "2026-12-21", to: "2026-12-14" })).toEqual([]);
  });

  it("starts at the first row and stops before today", () => {
    const now = Date.parse("2026-12-17T20:00:00+05:30");
    const rows = [{ date: "2026-12-10" }, { date: "2026-12-14" }, { date: "2026-12-17" }].map((r) => ({ ...r, v: 1, symbol: "NIFTY", ts: 1 }));
    const p = ivHistoryPayload({ symbol: "NIFTY", days: 30, rows, holidays: [], now });
    expect(p.gaps).toEqual(["2026-12-11", "2026-12-15", "2026-12-16"]);
    expect(p).toMatchObject({ count: 3, ready: false, minDaysForRank: 60, since: "2026-12-10", holidaysKnown: true });
    const none = ivHistoryPayload({ symbol: "NIFTY", days: 30, rows: [], holidays: null, now });
    expect(none).toMatchObject({ count: 0, gaps: [], holidaysKnown: false, since: null });
  });
});

describe("query validation", () => {
  it("requires a symbol and bounds days", () => {
    expect(parseIvHistoryQuery(new URLSearchParams("symbol=nifty"))).toEqual({ symbol: "NIFTY", days: 365 });
    expect(parseIvHistoryQuery(new URLSearchParams("symbol=NIFTY&days=60"))).toEqual({ symbol: "NIFTY", days: 60 });
    expect(parseIvHistoryQuery(new URLSearchParams("")).error).toMatch(/symbol/);
    expect(parseIvHistoryQuery(new URLSearchParams("symbol=NI FTY")).error).toMatch(/symbol/);
    expect(parseIvHistoryQuery(new URLSearchParams("symbol=NIFTY&days=4")).error).toMatch(/days/);
    expect(parseIvHistoryQuery(new URLSearchParams("symbol=NIFTY&days=731")).error).toMatch(/days/);
    expect(parseIvHistoryQuery(new URLSearchParams("symbol=NIFTY&days=1.5")).error).toMatch(/days/);
  });
});

describe("store and backfill", () => {
  let work;
  beforeEach(() => {
    work = mkdtempSync(join(tmpdir(), "ivhist-"));
  });
  afterEach(() => rmSync(work, { recursive: true, force: true }));

  const recordDir = () => join(work, "snapshots");
  const ivDir = () => join(work, "iv-history");
  function writeDay(date, lines) {
    mkdirSync(join(recordDir(), "NIFTY"), { recursive: true });
    writeFileSync(join(recordDir(), "NIFTY", `${date}.ndjson`), lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n") + "\n");
  }

  it("backfills each recorded day once and is idempotent", async () => {
    const d1 = Date.parse("2026-12-15T15:29:00+05:30");
    const d2 = Date.parse("2026-12-16T15:29:00+05:30");
    writeDay("2026-12-15", [line({ ts: d1 - 60000, expiry: "2026-12-22", vol: () => 0.3 }), "not json", line({ ts: d1, expiry: "2026-12-22" }), line({ ts: d1, expiry: "2026-12-29" })]);
    writeDay("2026-12-16", [line({ ts: d2, expiry: "2026-12-22" })]);
    // Today's file only counts after 15:35 IST.
    writeDay("2026-12-17", [line({ ts: TS, expiry: "2026-12-22" })]);
    const now = Date.parse("2026-12-17T12:00:00+05:30");

    const first = await backfillIvHistory({ recordDir: recordDir(), ivDir: ivDir(), now });
    expect(first.added).toBe(2);
    const text = readFileSync(join(ivDir(), "NIFTY.ndjson"), "utf8");
    const rows = await readIvHistory(ivDir(), "NIFTY");
    expect(rows.map((r) => r.date)).toEqual(["2026-12-15", "2026-12-16"]);
    expect(rows[0].atm.near).toBeCloseTo(14, 1); // the last line of the day, not the 30 % one

    const second = await backfillIvHistory({ recordDir: recordDir(), ivDir: ivDir(), now });
    expect(second).toMatchObject({ added: 0, scanned: 0 });
    expect(readFileSync(join(ivDir(), "NIFTY.ndjson"), "utf8")).toBe(text);

    const later = await backfillIvHistory({ recordDir: recordDir(), ivDir: ivDir(), now: Date.parse("2026-12-17T16:00:00+05:30") });
    expect(later.added).toBe(1);
    expect(await ivHistorySummary(ivDir())).toMatchObject({ symbols: 1, since: "2026-12-15", until: "2026-12-17" });
  });

  it("keeps existing dates unless replace is set, and prunes past 2 years", async () => {
    const row = (date, iv30) => ({ v: 1, date, symbol: "NIFTY", ts: Date.parse(`${date}T10:00:00Z`), iv30 });
    const now = Date.parse("2026-12-17T12:00:00Z");
    await upsertIvRows(ivDir(), "NIFTY", [row("2024-12-01", 9), row("2026-12-10", 10)], { now });
    expect((await readIvHistory(ivDir(), "NIFTY")).map((r) => r.date)).toEqual(["2026-12-10"]);
    expect((await upsertIvRows(ivDir(), "NIFTY", [row("2026-12-10", 11)], { now })).added).toBe(0);
    expect((await upsertIvRows(ivDir(), "NIFTY", [row("2026-12-10", 11)], { now, replace: true })).added).toBe(1);
    expect((await readIvHistory(ivDir(), "NIFTY"))[0].iv30).toBe(11);
    await expect(upsertIvRows(ivDir(), "../x", [], { now })).rejects.toThrow();
  });
});
