import { describe, expect, it } from "vitest";
import raw from "@/test/fixtures/futuresLive.dhan.json";
import { buildFuturesView, type FuturesDay } from "@/lib/futures/model";
import { futuresDayFromLive, overlayLiveSnapshot, parseLiveFutures, withLiveDay } from "@/lib/futures/live";

const rows = parseLiveFutures(raw.data);
const row = (s: string) => rows.find((r) => r.symbol === s)!;

// Yesterday's NSE bhavcopy (17 Dec 2026) for the same contracts, in contracts.
const NIFTY_EOD: FuturesDay = {
  symbol: "NIFTY",
  date: "2026-12-17",
  underlying: 25660.25,
  contracts: [
    { expiry: "2026-12-29", price: 25706.5, oi: 186000, chgOi: 200, volume: 52000 },
    { expiry: "2027-01-25", price: 25885.2, oi: 23500, chgOi: 100, volume: 2100 },
    { expiry: "2027-02-23", price: 26047.8, oi: 5600, chgOi: 10, volume: 300 },
  ],
};

describe("live futures (recorded Dhan quotes)", () => {
  it("parses the route payload, nearest expiry first", () => {
    expect(rows.map((r) => r.symbol)).toEqual(["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "RELIANCE", "HDFCBANK"]);
    expect(row("NIFTY").contracts.map((c) => c.expiry)).toEqual(["2026-12-29", "2027-01-25", "2027-02-23"]);
    expect(parseLiveFutures(null)).toEqual([]);
    expect(parseLiveFutures({ symbols: [{ symbol: "X", contracts: [{ expiry: "bad" }] }] })).toEqual([]);
  });

  it("converts OI and volume from units to contracts with each series' own lot size", () => {
    const day = futuresDayFromLive(row("HDFCBANK"), "2026-12-18", null);
    const dec = row("HDFCBANK").contracts[0];
    const jan = row("HDFCBANK").contracts[1];
    expect(dec.lotSize).not.toBe(jan.lotSize); // 650 → 750 between series
    expect(day.contracts[0].oi).toBe(Math.round(dec.oiQty / dec.lotSize));
    expect(day.contracts[1].oi).toBe(Math.round(jan.oiQty / jan.lotSize));
    expect(Number.isInteger(day.contracts[0].volume)).toBe(true);
  });

  it("basis, carry and OI change use live prices against yesterday's file", () => {
    const day = futuresDayFromLive(row("NIFTY"), "2026-12-18", NIFTY_EOD);
    const v = buildFuturesView(day, NIFTY_EOD);
    const near = v.series[0];
    const liveNear = row("NIFTY").contracts[0];
    expect(near.price).toBe(liveNear.ltp);
    expect(v.underlying).toBe(row("NIFTY").spot);
    expect(near.basis).toBeCloseTo(liveNear.ltp! - row("NIFTY").spot!, 6);
    expect(near.chgOi).toBe(Math.round(liveNear.oiQty / 65) - 186000);
    expect(near.priceChg).toBeCloseTo(liveNear.ltp! - 25706.5, 6);
    // Carry p.a. = (F/S − 1) × 365 / days, days from today (18 Dec) to 29 Dec.
    expect(near.carryPct).toBeCloseTo(((liveNear.ltp! / row("NIFTY").spot! - 1) * 365 * 100) / 11, 1);
  });

  it("an untraded contract keeps yesterday's price, not a weeks-old last trade", () => {
    const fin = row("FINNIFTY");
    const next = fin.contracts[1];
    expect(next.volumeQty).toBe(0);
    expect(next.ltp).toBeLessThan(fin.spot! * 0.9); // the stale 24,684.80 print
    const eod: FuturesDay = { symbol: "FINNIFTY", date: "2026-12-17", underlying: 28552.8, contracts: [{ expiry: next.expiry, price: 28744.11, oi: 0, chgOi: 0, volume: 0 }] };
    const day = futuresDayFromLive(fin, "2026-12-18", eod);
    expect(day.contracts[1].price).toBe(28744.11);
  });

  it("overlays only when the live day is newer than the saved file", () => {
    const snap = { symbol: "NIFTY", latest: NIFTY_EOD, prev: null, source: "live" as const };
    const over = overlayLiveSnapshot(snap, row("NIFTY"), "2026-12-18");
    expect(over.latest?.date).toBe("2026-12-18");
    expect(over.prev).toBe(NIFTY_EOD);
    const evening = { ...snap, latest: { ...NIFTY_EOD, date: "2026-12-18" } };
    expect(overlayLiveSnapshot(evening, row("NIFTY"), "2026-12-18")).toBe(evening);
    expect(withLiveDay([NIFTY_EOD], row("NIFTY"), "2026-12-18")).toHaveLength(2);
    expect(withLiveDay([NIFTY_EOD], undefined, "2026-12-18")).toHaveLength(1);
  });
});
