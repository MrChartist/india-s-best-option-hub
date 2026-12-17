import { describe, expect, it, vi } from "vitest";
import { createFrameBatcher } from "../frameBatcher";
import { chainPollInterval, formatPollInterval, ticksFlowing, TICK_BACKSTOP_POLL_MS, TICK_SILENCE_MS } from "../policy";

/** A manual frame clock: frames run only when the test says so. */
function frames() {
  let queue: Array<() => void> = [];
  let id = 0;
  return {
    raf: (cb: () => void) => {
      queue.push(cb);
      return ++id;
    },
    cancelRaf: () => {
      queue = [];
    },
    run() {
      const q = queue;
      queue = [];
      q.forEach((cb) => cb());
    },
    get pending() {
      return queue.length;
    },
  };
}

describe("createFrameBatcher", () => {
  it("runs one flush per frame however many ticks were scheduled", () => {
    const f = frames();
    const flush = vi.fn();
    const b = createFrameBatcher(flush, { raf: f.raf, cancelRaf: f.cancelRaf });
    for (let i = 0; i < 500; i++) b.schedule();
    expect(f.pending).toBe(1);
    expect(flush).not.toHaveBeenCalled();
    f.run();
    expect(flush).toHaveBeenCalledTimes(1);
    b.schedule();
    b.schedule();
    f.run();
    expect(flush).toHaveBeenCalledTimes(2);
    expect(b.flushes).toBe(2);
  });

  it("waits out the minimum interval before the next frame", () => {
    vi.useFakeTimers();
    try {
      const f = frames();
      const flush = vi.fn();
      let t = 0;
      const b = createFrameBatcher(flush, { raf: f.raf, cancelRaf: f.cancelRaf, minIntervalMs: 1000, now: () => t });
      b.schedule();
      f.run();
      expect(flush).toHaveBeenCalledTimes(1);
      t = 100;
      b.schedule();
      f.run(); // too soon: defers to a timer
      expect(flush).toHaveBeenCalledTimes(1);
      t = 1000;
      vi.advanceTimersByTime(900);
      f.run();
      expect(flush).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancel drops a scheduled flush", () => {
    const f = frames();
    const flush = vi.fn();
    const b = createFrameBatcher(flush, { raf: f.raf, cancelRaf: f.cancelRaf });
    b.schedule();
    b.cancel();
    f.run();
    expect(flush).not.toHaveBeenCalled();
  });
});

describe("tick polling policy", () => {
  it("slows REST polling to the backstop only while ticks flow", () => {
    expect(chainPollInterval(3000, true)).toBe(TICK_BACKSTOP_POLL_MS);
    expect(chainPollInterval(3000, false)).toBe(3000);
    expect(chainPollInterval(300_000, true)).toBe(300_000);
  });

  it("counts ticks as flowing until the silence window ends", () => {
    expect(ticksFlowing(1000, 1000 + TICK_SILENCE_MS - 1)).toBe(true);
    expect(ticksFlowing(1000, 1000 + TICK_SILENCE_MS)).toBe(false);
    expect(ticksFlowing(null, 0)).toBe(false);
  });

  it("formats the poll interval for the pill", () => {
    expect(formatPollInterval(3000)).toBe("3 s");
    expect(formatPollInterval(120_000)).toBe("2 min");
    expect(formatPollInterval(0)).toBe("");
  });
});
