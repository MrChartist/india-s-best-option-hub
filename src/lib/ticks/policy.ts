/**
 * When ticks count as flowing, and how the REST chain polls around them.
 */

/** No tick for this long means the feed went quiet: fall back to polling. */
export const TICK_SILENCE_MS = 10_000;
/** REST chain refresh while ticks flow (it still corrects IV, Greeks and far strikes). */
export const TICK_BACKSTOP_POLL_MS = 15_000;

/** True while the last tick is younger than the silence window. */
export function ticksFlowing(lastTickAt: number | null | undefined, now: number, silenceMs: number = TICK_SILENCE_MS): boolean {
  return typeof lastTickAt === "number" && Number.isFinite(lastTickAt) && now - lastTickAt < silenceMs;
}

/** The REST interval to use: the normal policy, slowed to the backstop while ticks flow. */
export function chainPollInterval(base: number, ticksLive: boolean): number {
  return ticksLive ? Math.max(base, TICK_BACKSTOP_POLL_MS) : base;
}

/** "3 s" / "15 s" / "2 min" for the source pill. */
export function formatPollInterval(ms: number): string {
  if (!(ms > 0) || !Number.isFinite(ms)) return "";
  if (ms < 60_000) return `${Math.round(ms / 1000)} s`;
  return `${Math.round(ms / 60_000)} min`;
}
