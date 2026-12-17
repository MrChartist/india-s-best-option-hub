import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RateQueue, chainLastGoodMaxAge, chainTtlForRank, expiryRank, parsePriority } from "./rateQueue.mjs";

const DHAN_OC = { maxDepth: 8, maxWaitMs: 20_000, source: "dhan", focusReserve: 2 };

describe("RateQueue priority lanes", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-17T05:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("serves a focus job within ~3 s behind 8 background multi-expiry jobs", async () => {
    const q = new RateQueue(3000, DHAN_OC);
    const t0 = Date.now();
    const started = [];
    const job = (name) => () => {
      started.push({ name, at: Date.now() - t0 });
      return name;
    };

    // Eight chain-multi callers each queue their next expiry as a background job.
    const background = Array.from({ length: 8 }, (_, i) => q.schedule(job(`bg${i}`), { priority: "background" }).then(
      (v) => ({ ok: v }),
      (e) => ({ err: e }),
    ));
    await vi.advanceTimersByTimeAsync(0); // bg0 starts at once
    expect(started.map((s) => s.name)).toEqual(["bg0"]);

    // The user opens the option chain: one focus job.
    const focus = q.schedule(job("focus"), { priority: "focus" });
    await vi.advanceTimersByTimeAsync(3000);
    await expect(focus).resolves.toBe("focus");
    const f = started.find((s) => s.name === "focus");
    expect(f.at).toBeLessThanOrEqual(3000);
    expect(started.map((s) => s.name)).toEqual(["bg0", "focus"]);

    // Background slots are capped at maxDepth − 2, so the last of the 8 was refused, not queued.
    await vi.advanceTimersByTimeAsync(30_000);
    const results = await Promise.all(background);
    const refused = results.filter((r) => r.err && /kept for on-screen requests/.test(r.err.message));
    expect(refused).toHaveLength(1);
    expect(refused[0].err.status).toBe(429);
    // The last waiting background job would start at 21 s, past maxWaitMs (20 s): dropped, not run.
    const dropped = results.filter((r) => r.err && /wait exceeded/.test(r.err.message));
    expect(dropped).toHaveLength(1);
    expect(results.filter((r) => "ok" in r)).toHaveLength(6);
  });

  it("keeps the last two slots for focus jobs even when background fills the queue", async () => {
    const q = new RateQueue(3000, DHAN_OC);
    const bg = [];
    for (let i = 0; i < 10; i++) bg.push(q.schedule(() => i, { priority: "background" }).catch((e) => e));
    await vi.advanceTimersByTimeAsync(0);
    // 1 running + 6 waiting; the rest were refused.
    expect(q.depthOf("background")).toBe(6);
    const f1 = q.schedule(() => "f1", { priority: "focus" });
    const f2 = q.schedule(() => "f2", { priority: "focus" });
    expect(q.depth).toBe(8);
    // A third focus job finds the queue full.
    await expect(q.schedule(() => "f3", { priority: "focus" })).rejects.toMatchObject({ status: 429 });
    await vi.advanceTimersByTimeAsync(6000);
    await expect(f1).resolves.toBe("f1");
    await expect(f2).resolves.toBe("f2");
    await vi.advanceTimersByTimeAsync(60_000);
    await Promise.all(bg);
  });

  it("keeps at least minInterval between job starts and runs jobs one at a time", async () => {
    const q = new RateQueue(1000);
    const starts = [];
    const t0 = Date.now();
    const p = [1, 2, 3].map((n) => q.schedule(async () => {
      starts.push(Date.now() - t0);
      await new Promise((r) => setTimeout(r, 1500)); // slower than the gap
      return n;
    }));
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(Promise.all(p)).resolves.toEqual([1, 2, 3]);
    expect(starts).toEqual([0, 1500, 3000]);
  });

  it("drops jobs that waited past maxWaitMs without spending a slot", async () => {
    const q = new RateQueue(3000, { maxDepth: 8, maxWaitMs: 5000 });
    const ran = [];
    const jobs = [0, 1, 2, 3].map((i) => q.schedule(() => ran.push(i), { priority: "background" }).catch((e) => e));
    await vi.advanceTimersByTimeAsync(20_000);
    const out = await Promise.all(jobs);
    expect(ran).toEqual([0, 1]); // 0 at 0 s, 1 at 3 s; 2 would start at 6 s > 5 s wait
    expect(out[2]).toBeInstanceOf(Error);
    expect(out[3].message).toMatch(/wait exceeded 5s/);
  });

  it("promote() moves a waiting background job into the focus lane", async () => {
    const q = new RateQueue(3000, DHAN_OC);
    const order = [];
    const run = (n) => () => order.push(n);
    q.schedule(run("bg0"), { priority: "background" });
    q.schedule(run("bg1"), { priority: "background" });
    q.schedule(run("chain"), { priority: "background", key: "dhan:oc:NIFTY:2026-12-23" });
    q.schedule(run("bg3"), { priority: "background" });
    expect(q.promote("dhan:oc:NIFTY:2026-12-23")).toBe(true);
    expect(q.promote("missing")).toBe(false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(order).toEqual(["bg0", "chain", "bg1", "bg3"]);
  });

  it("uses the injected error factory for refusals", async () => {
    class Custom extends Error {}
    const q = new RateQueue(1000, { maxDepth: 1, makeError: (m) => new Custom(m) });
    q.schedule(() => new Promise(() => {})); // starts and never finishes
    await vi.advanceTimersByTimeAsync(0);
    q.schedule(() => 1); // waits
    await expect(q.schedule(() => 2)).rejects.toBeInstanceOf(Custom);
  });
});

describe("chain cache policy", () => {
  it("ranks expiries from today and maps rank to TTL", () => {
    const list = ["2026-12-16", "2026-12-23", "2026-12-30", "2027-01-06"];
    expect(expiryRank("2026-12-23", list, "2026-12-17")).toBe(0);
    expect(expiryRank("2026-12-30", list, "2026-12-17")).toBe(1);
    expect(expiryRank("2027-01-06", list, "2026-12-17")).toBe(2);
    expect(expiryRank("2027-03-31", list, "2026-12-17")).toBe(0); // unknown: shortest TTL
    expect(expiryRank("2026-12-23", null)).toBe(0);
    expect([0, 1, 2, 5].map(chainTtlForRank)).toEqual([3000, 15000, 60000, 60000]);
  });

  it("limits last-good chains to 10 minutes in session", () => {
    expect(chainLastGoodMaxAge(true, 18 * 3600_000)).toBe(600_000);
    expect(chainLastGoodMaxAge(false, 18 * 3600_000)).toBe(18 * 3600_000);
  });

  it("parses priorities", () => {
    expect(parsePriority("Background")).toBe("background");
    expect(parsePriority(" focus ")).toBe("focus");
    expect(parsePriority("urgent")).toBe("focus");
    expect(parsePriority(undefined, "background")).toBe("background");
  });
});
