/**
 * Coalesce many ticks into one commit per animation frame.
 *
 * `schedule()` may be called for every tick; `flush` runs once on the next animation frame, and
 * not sooner than `minIntervalMs` after the previous flush (a floor that keeps a page that has a
 * lot to re-render from committing at the display's full rate). Without requestAnimationFrame
 * (tests, a hidden tab's polyfill) a timer stands in.
 */
export interface FrameBatcherOptions {
  /** Minimum gap between two flushes, in ms. 0 flushes on every frame that has work. */
  minIntervalMs?: number;
  raf?: (cb: () => void) => number;
  cancelRaf?: (id: number) => void;
  now?: () => number;
}

export interface FrameBatcher {
  /** Ask for a flush on the next eligible frame. Cheap to call many times per frame. */
  schedule(): void;
  /** Drop any scheduled flush. */
  cancel(): void;
  /** Number of flushes run so far (diagnostics and tests). */
  readonly flushes: number;
}

function defaultRaf(cb: () => void): number {
  if (typeof requestAnimationFrame === "function") return requestAnimationFrame(() => cb());
  return setTimeout(cb, 16) as unknown as number;
}

function defaultCancel(id: number): void {
  if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(id);
  clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
}

export function createFrameBatcher(flush: () => void, opts: FrameBatcherOptions = {}): FrameBatcher {
  const raf = opts.raf ?? defaultRaf;
  const cancelRaf = opts.cancelRaf ?? defaultCancel;
  const now = opts.now ?? (() => Date.now());
  const floor = Math.max(0, opts.minIntervalMs ?? 0);
  let frame: number | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let last = -Infinity;
  let count = 0;

  const run = () => {
    frame = null;
    last = now();
    count++;
    flush();
  };
  const onFrame = () => {
    const wait = last + floor - now();
    if (wait > 0) {
      // Too soon after the last flush: wait out the floor, then take the next frame.
      frame = null;
      timer = setTimeout(() => {
        timer = null;
        frame = raf(run);
      }, wait);
      return;
    }
    run();
  };

  return {
    schedule() {
      if (frame !== null || timer !== null) return;
      frame = raf(onFrame);
    },
    cancel() {
      if (frame !== null) cancelRaf(frame);
      if (timer !== null) clearTimeout(timer);
      frame = null;
      timer = null;
    },
    get flushes() {
      return count;
    },
  };
}
