/**
 * Alert primitives shared by the browser rule engine (src/lib/alerts/evaluate.ts) and the proxy's
 * background engine (server/engine/evaluate.mjs). Pure: no I/O, no DOM, never throws.
 *
 * Kept as plain .mjs under server/ because the Docker runtime image only ships server/, and the
 * browser bundle can import an .mjs file (types in alertCore.d.mts).
 */

/** True for a finite number. */
export const finite = (x) => typeof x === "number" && Number.isFinite(x);

/**
 * A level crossing between two readings: "up" when prev was below and curr is at or above the
 * level, "down" for the reverse, filtered by direction ("above", "below" or "either").
 */
export function crossed(prev, curr, level, dir) {
  if (!finite(prev) || !finite(curr) || !finite(level)) return null;
  const up = prev < level && curr >= level;
  const down = prev > level && curr <= level;
  if (up && (dir === "above" || dir === "either")) return "up";
  if (down && (dir === "below" || dir === "either")) return "down";
  return null;
}

/** Strike with the largest OI on a side (NaN when none). */
export function oiWall(strikes, side) {
  let best = NaN;
  let max = 0;
  for (const s of strikes ?? []) {
    const v = side === "CE" ? s?.ceOi : s?.peOi;
    if (finite(v) && v > max) {
      max = v;
      best = s.strike;
    }
  }
  return best;
}

/** Zone rules fire when the value ENTERS the zone (including the first reading). Mutates mem.inZone. */
export function zoneEntered(mem, inZone) {
  const entered = !!inZone && !mem.inZone;
  mem.inZone = !!inZone;
  return entered;
}

/** True while a rule that fired at lastFiredAt is still inside its cooldown. */
export function coolingDown(lastFiredAt, now, cooldownMin) {
  return finite(lastFiredAt) && now - lastFiredAt < Math.max(0, finite(cooldownMin) ? cooldownMin : 0) * 60_000;
}
