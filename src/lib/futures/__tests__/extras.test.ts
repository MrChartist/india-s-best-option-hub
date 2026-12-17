import { describe, expect, it } from "vitest";
import { getLotSize, toISTDate } from "@/lib/options";
import type { BhavRow } from "@/lib/screener/metrics";
import { annualisedCarryPct, basisPoints, carryPct, carryRows, daysToExpiryIST } from "../carry";
import { approxMarginPct, contractDetails, contractValue, parseLotSizes } from "../contract";
import { buildFuturesView, type FuturesDay } from "../model";
import { sampleIntraday, sampleScan } from "../sampleExtras";
import { buildupCounts, filterByBuildup, scanFromBhav, sortScan, topMovers, type ScanRow } from "../scan";
import { calendarSpreadSeries } from "../spread";
import { lastSession, typicalPrice, vwapSeries, type IntradayCandle } from "../vwap";

describe("basis and cost of carry", () => {
  it("computes basis, carry % and annualised carry", () => {
    expect(basisPoints(25100, 25000)).toBe(100);
    expect(carryPct(25100, 25000)).toBeCloseTo(0.4, 10);
    // 0.4% over 20 days → 0.4 × 365 / 20 = 7.3% a year
    expect(annualisedCarryPct(25100, 25000, 20)).toBe(7.3);
    expect(basisPoints(24900, 25000)).toBe(-100);
    expect(annualisedCarryPct(24900, 25000, 73)).toBe(-2);
  });

  it("guards days ≤ 0 and missing prices", () => {
    expect(annualisedCarryPct(25100, 25000, 0)).toBeNull();
    expect(annualisedCarryPct(25100, 25000, -3)).toBeNull();
    expect(annualisedCarryPct(25100, 25000, NaN)).toBeNull();
    expect(annualisedCarryPct(null, 25000, 10)).toBeNull();
    expect(basisPoints(25100, 0)).toBeNull();
    expect(carryPct(undefined, 25000)).toBeNull();
  });

  it("counts IST calendar days, including across the UTC date line", () => {
    expect(daysToExpiryIST("2026-10-16", "2026-10-27")).toBe(11);
    expect(daysToExpiryIST("2026-10-27", "2026-10-27")).toBe(0);
    // 00:30 IST on 27 Oct is still 26 Oct in UTC: IST says expiry day (0 days).
    expect(daysToExpiryIST(toISTDate("2026-10-27", "00:30"), "2026-10-27")).toBe(0);
    // 23:30 IST on 26 Oct is 18:00 UTC the same day: 1 day.
    expect(daysToExpiryIST(toISTDate("2026-10-26", "23:30"), "2026-10-27")).toBe(1);
    expect(daysToExpiryIST("bad", "2026-10-27")).toBeNull();
  });

  it("builds one row per series and shows null annualised carry on expiry day", () => {
    const rows = carryRows("2026-10-27", 25000, [
      { label: "Near", expiry: "2026-10-27", price: 25010 },
      { label: "Next", expiry: "2026-11-24", price: 25150 },
    ]);
    expect(rows[0]).toMatchObject({ days: 0, basis: 10, annualisedPct: null });
    expect(rows[1].days).toBe(28);
    expect(rows[1].annualisedPct).toBeCloseTo((0.6 * 365) / 28, 2);
  });
});

describe("session VWAP", () => {
  const t = (iso: string, hhmm: string) => toISTDate(iso, hhmm).getTime() / 1000;
  const c = (time: number, h: number, l: number, cl: number, v: number): IntradayCandle => ({
    time,
    open: cl,
    high: h,
    low: l,
    close: cl,
    volume: v,
  });

  it("is the cumulative volume-weighted typical price", () => {
    const pts = vwapSeries([
      c(t("2026-10-16", "09:15"), 103, 97, 100, 100), // typical 100
      c(t("2026-10-16", "09:20"), 112, 108, 110, 300), // typical 110
    ]);
    expect(typicalPrice({ high: 103, low: 97, close: 100 })).toBe(100);
    expect(pts[0].vwap).toBe(100);
    expect(pts[1].vwap).toBe(107.5); // (100×100 + 110×300) / 400
  });

  it("resets at each IST session and sorts by time", () => {
    const pts = vwapSeries([
      c(t("2026-10-19", "09:15"), 50, 50, 50, 10),
      c(t("2026-10-16", "15:25"), 100, 100, 100, 10),
      c(t("2026-10-16", "09:15"), 200, 200, 200, 30),
    ]);
    expect(pts.map((p) => p.session)).toEqual(["2026-10-16", "2026-10-16", "2026-10-19"]);
    expect(pts[1].vwap).toBe(175);
    expect(pts[2].vwap).toBe(50);
  });

  it("is null until volume trades (index candles)", () => {
    const pts = vwapSeries([c(t("2026-10-16", "09:15"), 1, 1, 1, 0), c(t("2026-10-16", "09:30"), 2, 2, 2, 5)]);
    expect(pts[0].vwap).toBeNull();
    expect(pts[1].vwap).toBe(2);
  });

  it("keeps the last session only", () => {
    const xs = [{ time: t("2026-10-16", "10:00") }, { time: t("2026-10-19", "10:00") }, { time: t("2026-10-19", "11:00") }];
    expect(lastSession(xs)).toHaveLength(2);
    expect(lastSession([])).toEqual([]);
  });

  it("sample session runs 09:15 to 15:30 IST and closes at the given price", () => {
    const s = sampleIntraday("NIFTY", "2026-10-16", 25100);
    expect(s).toHaveLength(75);
    expect(s[s.length - 1].close).toBe(25100);
    expect(s[0].time).toBe(t("2026-10-16", "09:15"));
    expect(s.every((x) => x.high >= x.low && (x.volume ?? 0) > 0)).toBe(true);
    expect(sampleIntraday("NIFTY", "2026-10-16", 25100)).toEqual(s);
  });
});

const bhav = (p: Partial<BhavRow>): BhavRow => ({
  symbol: "RELIANCE",
  expiry: "2026-10-27",
  strike: 0,
  type: "FUT",
  close: 1000,
  settle: 0,
  oi: 0,
  chgOi: 0,
  volume: 10,
  underlyingClose: 998,
  ...p,
});

describe("build-up scanner", () => {
  const latest = [
    bhav({ symbol: "AAA", close: 102, oi: 1100, chgOi: 100 }), // price ↑ OI ↑
    bhav({ symbol: "BBB", close: 98, oi: 1100, chgOi: 100 }), // price ↓ OI ↑
    bhav({ symbol: "CCC", close: 102, oi: 900, chgOi: -100 }), // price ↑ OI ↓
    bhav({ symbol: "DDD", close: 98, oi: 900, chgOi: -100 }), // price ↓ OI ↓
    bhav({ symbol: "EEE", close: 100, oi: 1000, chgOi: 0 }), // flat
    bhav({ symbol: "NIFTY", close: 25100, oi: 1000, chgOi: 50 }), // index: excluded
    bhav({ symbol: "AAA", type: "CE", strike: 100, close: 5, oi: 10 }), // option: ignored
  ];
  const prev = ["AAA", "BBB", "CCC", "DDD", "EEE"].map((symbol) => bhav({ symbol, close: 100, oi: 1000 }));
  const rows = scanFromBhav(latest, prev, "2026-10-16", "2026-10-15", () => 10);

  it("classifies each stock by price and OI direction", () => {
    const by = Object.fromEntries(rows.map((r) => [r.symbol, r.buildup]));
    expect(by).toEqual({
      AAA: "LONG_BUILDUP",
      BBB: "SHORT_BUILDUP",
      CCC: "SHORT_COVERING",
      DDD: "LONG_UNWINDING",
      EEE: "NEUTRAL",
    });
    expect(rows.find((r) => r.symbol === "AAA")).toMatchObject({ priceChgPct: 2, oi: 110, chgOi: 10, oiChgPct: 10 });
  });

  it("leaves build-up unknown without the previous day, and OI null without a lot size", () => {
    const r = scanFromBhav(latest, null, "2026-10-16", null, () => undefined);
    expect(r.every((x) => x.buildup === null && x.priceChgPct === null && x.oi === null)).toBe(true);
    expect(r.find((x) => x.symbol === "AAA")?.oiChgPct).toBe(10);
  });

  it("filters, counts and sorts with missing values last", () => {
    expect(filterByBuildup(rows, "SHORT_BUILDUP").map((r) => r.symbol)).toEqual(["BBB"]);
    expect(filterByBuildup(rows, "ALL")).toHaveLength(5);
    expect(buildupCounts(rows)).toEqual({ LONG_BUILDUP: 1, SHORT_BUILDUP: 1, SHORT_COVERING: 1, LONG_UNWINDING: 1 });
    const withMissing: ScanRow[] = [...rows, { ...rows[0], symbol: "ZZZ", priceChgPct: null }];
    const desc = sortScan(withMissing, "priceChgPct", "desc").map((r) => r.symbol);
    const asc = sortScan(withMissing, "priceChgPct", "asc").map((r) => r.symbol);
    expect(desc[desc.length - 1]).toBe("ZZZ");
    expect(asc[asc.length - 1]).toBe("ZZZ");
    expect(desc.slice(0, 2)).toEqual(["AAA", "CCC"]);
    expect(sortScan(rows, "symbol", "desc")[0].symbol).toBe("EEE");
  });

  it("ranks top movers on each side", () => {
    expect(topMovers(rows, "oiChgPct", "up", 5).map((r) => r.symbol)).toEqual(["AAA", "BBB"]);
    expect(topMovers(rows, "oiChgPct", "down", 1).map((r) => r.symbol)).toEqual(["CCC"]);
    expect(topMovers(rows, "priceChgPct", "down").map((r) => r.symbol)).toEqual(["BBB", "DDD"]);
  });

  it("sample scan covers many stocks and is deterministic", () => {
    const a = sampleScan("2026-10-16", ["RELIANCE", "TCS", "INFY"]);
    expect(a).toHaveLength(3);
    expect(sampleScan("2026-10-16", ["RELIANCE", "TCS", "INFY"])).toEqual(a);
  });
});

describe("calendar spreads", () => {
  const day = (date: string, near: string, prices: number[]): FuturesDay => ({
    symbol: "NIFTY",
    date,
    underlying: 25000,
    contracts: prices.map((price, i) => ({
      expiry: [near, "2026-11-24", "2026-12-29", "2027-01-26"][i],
      price,
      oi: 1,
      chgOi: 0,
      volume: 1,
    })),
  });

  it("computes next − near and far − near per day and flags rolls", () => {
    const views = [
      day("2026-10-15", "2026-10-27", [25050, 25200, 25350]),
      day("2026-10-16", "2026-10-27", [25080, 25260]),
      day("2026-10-28", "2026-11-24", [25100, 25250, 25400]),
    ].map((d) => buildFuturesView(d));
    const s = calendarSpreadSeries(views);
    expect(s[0]).toMatchObject({ nextNear: 150, farNear: 300, farNext: 150, rolled: false });
    expect(s[0].nextNearPct).toBeCloseTo(0.6, 2);
    expect(s[1]).toMatchObject({ nextNear: 180, farNear: null });
    expect(s[2].rolled).toBe(true);
    expect(calendarSpreadSeries(views, 1)).toHaveLength(1);
  });
});

describe("lot size and margin", () => {
  it("computes contract value and an approximate margin", () => {
    expect(contractValue(25000, 75)).toBe(1875000);
    expect(contractValue(null, 75)).toBeNull();
    expect(approxMarginPct("NIFTY")).toBe(8);
    expect(approxMarginPct("RELIANCE")).toBe(15.5);
    const lot = getLotSize("NIFTY", "2026-10-27")!;
    const [d] = contractDetails("NIFTY", [{ label: "Near", expiry: "2026-10-27", price: 25000 }]);
    expect(d.lotSize).toBe(lot);
    expect(d.contractValue).toBe(25000 * lot);
    expect(d.approxMargin).toBe(Math.round(25000 * lot * 0.08));
  });

  it("uses the NSE file's lot only when the contract table has none", () => {
    const [d] = contractDetails("NOTASTOCK", [{ label: "Near", expiry: "2026-10-27", price: 100 }], 500);
    expect(d.lotSize).toBe(500);
    expect(d.contractValue).toBe(50000);
    const [e] = contractDetails("NOTASTOCK", [{ label: "Near", expiry: "2026-10-27", price: 100 }]);
    expect(e).toMatchObject({ lotSize: null, contractValue: null, approxMargin: null });
  });

  it("parses the lot-size payload", () => {
    const m = parseLotSizes([{ symbol: "abc", lotSize: 250 }, { symbol: "X" }, null]);
    expect([...m]).toEqual([["ABC", 250]]);
    expect(parseLotSizes(null).size).toBe(0);
  });
});
