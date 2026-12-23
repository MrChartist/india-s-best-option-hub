import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { generateSampleChain } from "@/lib/options";
import type { OptionData } from "@/lib/mockData";
import type { FeedStatus, InstrumentSet, TickData, TickListener } from "@/lib/websocketClient";
import type { InstrumentRef } from "@/lib/instrumentKeys";
import { useChainTicks, useInstrumentTicks, type TickClient } from "@/hooks/useChainTicks";
import { TICK_SILENCE_MS } from "@/lib/ticks/policy";

const NOW = new Date("2026-10-15T05:00:00Z");

function chainFor(expiry: string, idBase: number, strikes = 41): OptionData[] {
  const { chain } = generateSampleChain({ symbol: "NIFTY", spot: 24500, expiry, now: NOW, seed: 4, strikes });
  return chain.map((r, i) => ({ ...r, ce: { ...r.ce, securityId: String(idBase + i) }, pe: { ...r.pe, securityId: String(idBase + 5000 + i) } }));
}

/** An in-memory market client: records the wanted set and lets the test push ticks. */
function fakeClient() {
  const listeners = new Set<TickListener>();
  const feedListeners = new Set<(s: FeedStatus) => void>();
  const updates: string[][] = [];
  let held: string[] = [];
  let opened = 0;
  let closed = 0;
  const client: TickClient = {
    openInstrumentSet(cb) {
      opened++;
      listeners.add(cb);
      const set: InstrumentSet = {
        update(refs: readonly InstrumentRef[]) {
          held = refs.map((r) => `${r.exchangeSegment}:${r.securityId}`);
          updates.push(held);
        },
        close() {
          closed++;
          held = [];
          listeners.delete(cb);
        },
        get size() {
          return held.length;
        },
        keys: () => held,
      };
      return set;
    },
    onFeedStatus(cb) {
      feedListeners.add(cb);
      return () => feedListeners.delete(cb);
    },
  };
  return {
    client,
    updates,
    get held() {
      return held;
    },
    get opened() {
      return opened;
    },
    get closed() {
      return closed;
    },
    feed(up: boolean) {
      const s: FeedStatus = { proxyConnected: up, dhanConnected: up, disconnectCode: null, message: null, zerodhaConnected: false, zerodhaMessage: null, bridgeConnected: false, bridgeMessage: null };
      feedListeners.forEach((cb) => cb(s));
    },
    tick(securityId: string, fields: Partial<TickData>) {
      const t: TickData = { type: "full", key: `NSE_FNO:${securityId}`, securityId: Number(securityId), exchangeSegment: "NSE_FNO", symbol: "", timestamp: Date.now(), ...fields };
      listeners.forEach((cb) => cb(t));
    },
  };
}

/** Manual animation frames. */
function frames() {
  let q: Array<() => void> = [];
  return {
    raf: (cb: () => void) => q.push(cb),
    cancelRaf: () => {
      q = [];
    },
    run() {
      const run = q;
      q = [];
      act(() => run.forEach((cb) => cb()));
    },
  };
}

describe("useChainTicks", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }));
  afterEach(() => vi.useRealTimers());

  it("subscribes ATM ±15 of the displayed expiry, diffs on an expiry change and releases on unmount", () => {
    const fc = fakeClient();
    const a = chainFor("2026-10-20", 1000);
    const b = chainFor("2026-10-27", 2000);
    const { rerender, unmount } = renderHook(({ chain }) => useChainTicks(chain, { symbol: "NIFTY", atmStrike: chain[20].strikePrice, client: fc.client }), {
      initialProps: { chain: a },
    });
    expect(fc.opened).toBe(1);
    expect(fc.held).toHaveLength(62);
    expect(fc.held).toContain("NSE_FNO:1020");
    // A REST poll with the same ids changes nothing.
    rerender({ chain: a.map((r) => ({ ...r })) });
    expect(fc.updates).toHaveLength(1);
    rerender({ chain: b });
    expect(fc.opened).toBe(1); // one set, updated: only the difference goes to the proxy
    expect(fc.updates).toHaveLength(2);
    expect(fc.held.every((k) => /NSE_FNO:(2\d{3}|7\d{3})/.test(k))).toBe(true);
    unmount();
    expect(fc.closed).toBe(1);
    expect(fc.held).toEqual([]);
  });

  it("caps the subscription at 200 instruments", () => {
    const fc = fakeClient();
    const chain = chainFor("2026-10-20", 1000, 181);
    renderHook(() => useChainTicks(chain, { symbol: "NIFTY", atmStrike: chain[90].strikePrice, window: Infinity, client: fc.client }));
    expect(fc.held).toHaveLength(200);
  });

  it("subscribes nothing when disabled (sample data)", () => {
    const fc = fakeClient();
    const chain = chainFor("2026-10-20", 1000);
    const { result } = renderHook(() => useChainTicks(chain, { symbol: "NIFTY", atmStrike: chain[20].strikePrice, client: fc.client, enabled: false }));
    expect(fc.opened).toBe(0);
    expect(result.current.ticksLive).toBe(false);
  });

  it("commits many ticks once per frame", () => {
    const fc = fakeClient();
    const f = frames();
    const chain = chainFor("2026-10-20", 1000);
    let renders = 0;
    const { result } = renderHook(() => {
      renders++;
      return useChainTicks(chain, { symbol: "NIFTY", atmStrike: chain[20].strikePrice, client: fc.client, raf: f.raf, cancelRaf: f.cancelRaf });
    });
    act(() => fc.feed(true));
    const before = renders;
    act(() => {
      for (let n = 0; n < 10; n++) for (let i = 10; i < 30; i++) fc.tick(String(1000 + i), { ltp: 100 + n });
    });
    expect(renders).toBe(before); // nothing committed until the frame
    f.run();
    expect(renders).toBe(before + 1);
    expect(result.current.patches.size).toBe(20);
    expect(result.current.patches.get("NSE_FNO:1010")?.ltp).toBe(109); // the newest value won
    expect(result.current.ticksLive).toBe(true);
  });

  it("falls back to polling after 10 s without a tick, and at once when the feed drops", () => {
    const fc = fakeClient();
    const f = frames();
    const chain = chainFor("2026-10-20", 1000);
    const { result } = renderHook(() => useChainTicks(chain, { symbol: "NIFTY", atmStrike: chain[20].strikePrice, client: fc.client, raf: f.raf, cancelRaf: f.cancelRaf }));
    act(() => fc.feed(true));
    act(() => fc.tick("1020", { ltp: 50 }));
    f.run();
    expect(result.current.ticksLive).toBe(true);
    act(() => vi.advanceTimersByTime(TICK_SILENCE_MS - 1000));
    expect(result.current.ticksLive).toBe(true);
    act(() => vi.advanceTimersByTime(1500));
    expect(result.current.ticksLive).toBe(false);
    // Ticks resume: live again. Then the feed drops: not live, without waiting for silence.
    act(() => fc.tick("1020", { ltp: 51 }));
    f.run();
    expect(result.current.ticksLive).toBe(true);
    act(() => fc.feed(false));
    expect(result.current.ticksLive).toBe(false);
  });

  it("does not treat a replayed old tick as live", () => {
    const fc = fakeClient();
    const f = frames();
    const chain = chainFor("2026-10-20", 1000);
    const { result } = renderHook(() => useChainTicks(chain, { symbol: "NIFTY", atmStrike: chain[20].strikePrice, client: fc.client, raf: f.raf, cancelRaf: f.cancelRaf }));
    act(() => fc.feed(true));
    act(() => fc.tick("1020", { ltp: 50, timestamp: Date.now() - 60_000 }));
    f.run();
    expect(result.current.patches.size).toBe(1);
    expect(result.current.ticksLive).toBe(false);
  });
});

describe("useInstrumentTicks", () => {
  it("drops patches for instruments that left the set", () => {
    const fc = fakeClient();
    const f = frames();
    const one: InstrumentRef[] = [{ exchangeSegment: "NSE_FNO", securityId: "1" }];
    const { result, rerender } = renderHook(({ refs }) => useInstrumentTicks(refs, { client: fc.client, raf: f.raf, cancelRaf: f.cancelRaf }), { initialProps: { refs: one } });
    act(() => fc.tick("1", { ltp: 5 }));
    f.run();
    expect(result.current.patches.size).toBe(1);
    rerender({ refs: [{ exchangeSegment: "NSE_FNO", securityId: "2" }] });
    expect(result.current.patches.size).toBe(0);
    expect(fc.held).toEqual(["NSE_FNO:2"]);
  });
});
