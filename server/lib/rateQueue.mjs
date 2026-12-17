/**
 * Per-upstream rate queue with two priority lanes, plus the expiry-rank cache policy for option
 * chains. Kept free of proxy state so it can be tested with fake timers.
 *
 * Queue rules:
 * - Jobs run one at a time, at least `minIntervalMs` apart (start to start), and the next job never
 *   starts before the previous one has finished.
 * - Two lanes: "focus" (the chain a user is looking at) and "background" (multi-expiry fetches,
 *   dashboards, the recorder). When a slot opens, a waiting focus job always goes first.
 * - Bounded: at most `maxDepth` jobs wait. Background jobs may not take the last `focusReserve`
 *   slots, so a burst of background work can never lock a focus request out with a "queue full".
 * - A job that waited longer than `maxWaitMs` is dropped (its caller has most likely timed out)
 *   instead of spending upstream quota.
 * - `promote(key)` moves a waiting background job with that key into the focus lane, for when a
 *   focus request coalesces onto a background fetch of the same chain.
 */

export const PRIORITIES = Object.freeze(["focus", "background"]);

/** "focus" | "background" from a query value or header; anything else falls back to `fallback`. */
export function parsePriority(value, fallback = "focus") {
  const v = String(value ?? "").trim().toLowerCase();
  return v === "focus" || v === "background" ? v : fallback;
}

function defaultError(source, message, retryAfterMs) {
  const err = new Error(message);
  err.source = source;
  err.status = 429;
  err.retryAfterMs = retryAfterMs;
  return err;
}

export class RateQueue {
  /**
   * @param {number} minIntervalMs minimum gap between job starts
   * @param {{ maxDepth?: number, maxWaitMs?: number, source?: string, focusReserve?: number,
   *   makeError?: (message: string, retryAfterMs: number) => Error, now?: () => number }} [opts]
   */
  constructor(minIntervalMs, { maxDepth = Infinity, maxWaitMs = Infinity, source = "queue", focusReserve = 2, makeError, now } = {}) {
    this.minIntervalMs = minIntervalMs;
    this.maxDepth = maxDepth;
    this.maxWaitMs = maxWaitMs;
    this.source = source;
    // Never reserve every slot: with a tiny maxDepth background work still gets one.
    this.focusReserve = Number.isFinite(maxDepth) ? Math.max(0, Math.min(focusReserve, maxDepth - 1)) : 0;
    this.makeError = makeError || ((message, retryAfterMs) => defaultError(source, message, retryAfterMs));
    this.now = now || (() => Date.now());
    this.last = -Infinity;
    this.lanes = { focus: [], background: [] };
    this.running = false;
    this.timer = null;
  }

  /** Jobs waiting (not yet started), both lanes. */
  get depth() {
    return this.lanes.focus.length + this.lanes.background.length;
  }

  /** Jobs waiting in one lane. */
  depthOf(priority) {
    return this.lanes[parsePriority(priority)].length;
  }

  /**
   * Queue `fn`. Resolves or rejects with its result. Rejects at once (429-style error) when the
   * lane has no free slot.
   * @param {() => Promise<unknown> | unknown} fn
   * @param {{ priority?: "focus" | "background", key?: string }} [opts]
   */
  schedule(fn, { priority = "focus", key } = {}) {
    const lane = parsePriority(priority);
    const limit = lane === "background" ? this.maxDepth - this.focusReserve : this.maxDepth;
    if (this.depth >= limit) {
      const why = lane === "background" && this.depth < this.maxDepth
        ? `${this.source} queue busy (${this.depth} waiting; last ${this.focusReserve} slots kept for on-screen requests); retry shortly`
        : `${this.source} queue full (${this.depth} waiting); retry shortly`;
      return Promise.reject(this.makeError(why, this.minIntervalMs));
    }
    return new Promise((resolve, reject) => {
      this.lanes[lane].push({ fn, resolve, reject, enqueuedAt: this.now(), key });
      this.pump();
    });
  }

  /** Move a waiting background job with this key to the back of the focus lane. True when moved. */
  promote(key) {
    if (key === undefined || key === null) return false;
    const bg = this.lanes.background;
    const i = bg.findIndex((j) => j.key === key);
    if (i < 0) return false;
    const [job] = bg.splice(i, 1);
    this.lanes.focus.push(job);
    return true;
  }

  /** Drop every waiting job that has already waited past maxWaitMs. */
  dropExpired() {
    if (!Number.isFinite(this.maxWaitMs)) return;
    const t = this.now();
    for (const name of PRIORITIES) {
      const keep = [];
      for (const job of this.lanes[name]) {
        if (t - job.enqueuedAt > this.maxWaitMs) {
          job.reject(this.makeError(`${this.source} queue wait exceeded ${Math.round(this.maxWaitMs / 1000)}s; request dropped`, this.minIntervalMs));
        } else keep.push(job);
      }
      this.lanes[name] = keep;
    }
  }

  pump() {
    if (this.running || this.timer) return;
    this.dropExpired();
    if (this.depth === 0) return;
    const wait = this.last + this.minIntervalMs - this.now();
    if (wait > 0) {
      this.timer = setTimeout(() => {
        this.timer = null;
        this.pump();
      }, wait);
      return;
    }
    // Chosen when the slot opens, not when queued: a focus job that arrived during the wait wins.
    const job = this.lanes.focus.length > 0 ? this.lanes.focus.shift() : this.lanes.background.shift();
    this.last = this.now();
    this.running = true;
    Promise.resolve()
      .then(job.fn)
      .then(job.resolve, job.reject)
      .finally(() => {
        this.running = false;
        this.pump();
      });
  }
}

// ── Option-chain cache policy by expiry rank ──

/** Fresh-cache TTL by expiry rank: nearest 3 s, second 15 s, third and later 60 s. */
export const CHAIN_TTL_BY_RANK = Object.freeze([3_000, 15_000, 60_000]);

/** How long a last-good chain may stand in for a failed fetch during the market session. */
export const CHAIN_LAST_GOOD_IN_SESSION_MS = 10 * 60_000;

/**
 * Rank of `expiry` in the sorted expiry list (0 = nearest). Expiries before `todayIso` are
 * skipped; an expiry not in the list (or no list) ranks 0, the shortest TTL.
 */
export function expiryRank(expiry, list, todayIso = "") {
  if (!expiry || !Array.isArray(list) || list.length === 0) return 0;
  const live = todayIso ? list.filter((e) => e >= todayIso) : list;
  const i = live.indexOf(expiry);
  return i < 0 ? 0 : i;
}

/** Fresh-cache TTL (ms) for a chain of the given expiry rank. */
export function chainTtlForRank(rank) {
  const r = Number.isInteger(rank) && rank > 0 ? rank : 0;
  return CHAIN_TTL_BY_RANK[Math.min(r, CHAIN_TTL_BY_RANK.length - 1)];
}

/**
 * Oldest last-good chain copy (ms) that may be served for a failed fetch: 10 minutes while the
 * market is in session (older data would mislead), the store's own TTL otherwise (after hours the
 * last copy is the closing picture).
 */
export function chainLastGoodMaxAge(inSession, storeTtlMs) {
  return inSession ? CHAIN_LAST_GOOD_IN_SESSION_MS : storeTtlMs;
}
