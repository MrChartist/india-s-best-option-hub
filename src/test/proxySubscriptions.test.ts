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
