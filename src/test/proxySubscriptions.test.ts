import { describe, expect, it } from "vitest";
// @ts-expect-error -- plain ESM module without type declarations
import { SubscriptionRegistry } from "../../proxy-server.mjs";

const inst = (id: number, seg = "NSE_FNO") => ({ ExchangeSegment: seg, SecurityId: String(id) });

describe("SubscriptionRegistry", () => {
  it("reference-counts per socket and releases on close", () => {
    const r = new SubscriptionRegistry({ limit: 10, pinned: [inst(13, "IDX_I")] });
    const a = {}, b = {};
    expect(r.subscribe(a, [inst(1), inst(2)]).added).toHaveLength(2);
    expect(r.subscribe(b, [inst(2), inst(3)]).added).toEqual([inst(3)]);
    expect(r.size).toBe(4);
    expect(r.release(a)).toEqual([inst(1)]);
    expect(r.has("NSE_FNO:2")).toBe(true);
    expect(r.release(b).map((i: { SecurityId: string }) => i.SecurityId).sort()).toEqual(["2", "3"]);
    expect(r.size).toBe(1); // pinned index stays
    expect(r.release(b)).toEqual([]); // idempotent
  });

  it("handles explicit unsubscribe without touching other sockets", () => {
    const r = new SubscriptionRegistry({ limit: 10 });
    const a = {}, b = {};
    r.subscribe(a, [inst(1), inst(2)]);
    r.subscribe(b, [inst(2)]);
    expect(r.unsubscribe(a, [inst(1), inst(2)])).toEqual([inst(1)]);
    expect(r.has("NSE_FNO:2")).toBe(true);
    expect(r.unsubscribe(a, [inst(2)])).toEqual([]);
  });

  it("evicts least recently subscribed instruments instead of failing at the limit", () => {
    const r = new SubscriptionRegistry({ limit: 4, pinned: [inst(13, "IDX_I")] });
    const a = {};
    r.subscribe(a, [inst(1), inst(2), inst(3)]);
    r.subscribe(a, [inst(1)]); // touch 1 so 2 is now the oldest
    const { added, released } = r.subscribe(a, [inst(4)]);
    expect(added).toEqual([inst(4)]);
    expect(released).toEqual([inst(2)]);
    expect(r.size).toBe(4);
    expect(r.has("IDX_I:13")).toBe(true);
    for (let i = 5; i < 50; i++) r.subscribe(a, [inst(i)]);
    expect(r.size).toBe(4);
  });

  it("releases a socket's keys on close even after an eviction emptied its set", () => {
    // The socket's own subscribe evicts its only key: the new key must still be tracked.
    const r = new SubscriptionRegistry({ limit: 1 });
    const a = {};
    r.subscribe(a, [inst(1)]);
    expect(r.subscribe(a, [inst(2)])).toEqual({ added: [inst(2)], released: [inst(1)] });
    expect(r.release(a)).toEqual([inst(2)]);
    expect(r.size).toBe(0);
    // Another socket evicts all of a's keys; a subscribes again, then closes.
    const r2 = new SubscriptionRegistry({ limit: 2, pinned: [inst(13, "IDX_I")] });
    const b = {}, c = {};
    r2.subscribe(b, [inst(1)]);
    expect(r2.subscribe(c, [inst(2)]).released).toEqual([inst(1)]);
    expect(r2.subscribe(b, [inst(3)]).released).toEqual([inst(2)]);
    expect(r2.release(c)).toEqual([]);
    expect(r2.release(b)).toEqual([inst(3)]);
    expect(r2.size).toBe(1);
  });

  it("refuses a single request larger than the unpinned budget", () => {
    const r = new SubscriptionRegistry({ limit: 3, pinned: [inst(13, "IDX_I")] });
    expect(() => r.subscribe({}, [inst(1), inst(2), inst(3)])).toThrow(/limit/);
  });
});

describe("inferStepSizeFromRows", () => {
  it("uses the smallest neighbour gap, not the gap between the two lowest (wing) strikes", async () => {
    // @ts-expect-error -- plain ESM module without type declarations
    const { inferStepSizeFromRows } = await import("../../proxy-server.mjs");
    const rows = [22000, 22100, 22200, 24900, 24950, 25000, 25050, 25100].map((strikePrice) => ({ strikePrice }));
    expect(inferStepSizeFromRows(rows)).toBe(50);
    expect(inferStepSizeFromRows([{ strikePrice: 100 }])).toBeNull();
  });
});

describe("makeSafeAuditWriter (panic paths)", () => {
  it("keeps going and reports failures when the audit log cannot be written", async () => {
    // @ts-expect-error -- plain ESM module without type declarations
    const { makeSafeAuditWriter } = await import("../../proxy-server.mjs");
    const logged: string[] = [];
    let calls = 0;
    const { write, failures } = makeSafeAuditWriter(
      () => {
        calls++;
        throw new Error("ENOSPC: no space left on device");
      },
      (m: string) => logged.push(m),
    );
    expect(() => write({ intentId: "i1", type: "PANIC_CLOSE_ALL_REQUESTED" })).not.toThrow();
    write({ intentId: "i1", type: "PANIC_WAVE_OPEN" });
    expect(calls).toBe(2);
    expect(failures.map((f: { type: string }) => f.type)).toEqual(["PANIC_CLOSE_ALL_REQUESTED", "PANIC_WAVE_OPEN"]);
    expect(logged[0]).toMatch(/Continuing the exit/);
  });

  it("writes normally when the log works", async () => {
    // @ts-expect-error -- plain ESM module without type declarations
    const { makeSafeAuditWriter } = await import("../../proxy-server.mjs");
    const seen: unknown[] = [];
    const { write, failures } = makeSafeAuditWriter((e: unknown) => seen.push(e));
    write({ intentId: "i2", type: "PANIC_CANCEL_ALL_REQUESTED" });
    expect(seen).toHaveLength(1);
    expect(failures).toEqual([]);
  });
});

describe("guardPrices", () => {
  it("passes a fresh tick as ltp, and an old or disconnected one only as staleLtp", async () => {
    // @ts-expect-error -- plain ESM module without type declarations
    const { guardPrices } = await import("../../proxy-server.mjs");
    const ticks = new Map([["NSE_FNO:1", { ltp: 100, timestamp: 1_000_000 }]]);
    expect(guardPrices("NSE_FNO:1", ticks, true, 1_005_000)).toEqual({ ltp: 100, staleLtp: null });
    expect(guardPrices("NSE_FNO:1", ticks, true, 1_020_000)).toEqual({ ltp: null, staleLtp: 100 });
    expect(guardPrices("NSE_FNO:1", ticks, false, 1_005_000)).toEqual({ ltp: null, staleLtp: 100 });
    expect(guardPrices("NSE_FNO:2", ticks, true, 1_005_000)).toEqual({ ltp: null, staleLtp: null });
  });
});

describe("Dhan index quotes", () => {
  it("takes the previous session's close from daily candles, never today's", async () => {
    // @ts-expect-error -- plain ESM module without type declarations
    const { prevSessionClose, istDateOfEpochSec } = await import("../../proxy-server.mjs");
    // Dhan daily candles are stamped at IST midnight: 16 Dec and 17 Dec 2026.
    const candles = { timestamp: [1797359400, 1797445800], close: [25666.7, 25660.25] };
    expect(istDateOfEpochSec(1797359400)).toBe("2026-12-16");
    expect(prevSessionClose(candles, "2026-12-17")).toBe(25666.7);
    expect(prevSessionClose(candles, "2026-12-18")).toBe(25660.25);
    expect(prevSessionClose({ timestamp: [], close: [] }, "2026-12-17")).toBeNull();
  });

  it("shapes a quote and leaves the change out when the previous close is unknown", async () => {
    // @ts-expect-error -- plain ESM module without type declarations
    const { shapeIndexQuote } = await import("../../proxy-server.mjs");
    const row = { last_price: 25660.25, ohlc: { open: 25596.2, close: 25660.25, high: 25679.65, low: 25455.9 } };
    expect(shapeIndexQuote("NIFTY", 13, row, 25666.7)).toEqual({
      symbol: "NIFTY", securityId: 13, ltp: 25660.25, open: 25596.2, high: 25679.65, low: 25455.9,
      prevClose: 25666.7, change: -6.45, changePercent: -0.03,
    });
    expect(shapeIndexQuote("NIFTY", 13, row, null)).toMatchObject({ change: null, changePercent: null, prevClose: null });
    expect(shapeIndexQuote("NIFTY", 13, { last_price: 0 }, 1)).toBeNull();
  });
});

describe("withSeconds (Dhan intraday dates)", () => {
  it("adds seconds only to HH:MM date-times", async () => {
    // @ts-expect-error -- plain ESM module without type declarations
    const { withSeconds } = await import("../../proxy-server.mjs");
    expect(withSeconds("2026-12-07 09:15")).toBe("2026-12-07 09:15:00");
    expect(withSeconds("2026-12-07 09:15:30")).toBe("2026-12-07 09:15:30");
    expect(withSeconds("2026-12-07")).toBe("2026-12-07");
  });
});
