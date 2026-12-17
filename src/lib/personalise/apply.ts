/**
 * Applies the appearance preferences to the document. Runs once in main.tsx before React renders
 * (so there is no flash of the default look), then again on every preferences change.
 *
 * On <html> it sets:
 *  - data-accent, data-density, data-corners, data-motion, data-show-points
 *  - the --text-scale CSS variable
 * src/index.css turns those into tokens (accent hues, radii, table and card padding, motion).
 * It also sets the digit grouping used by the number formatters (src/lib/options/format.ts).
 */
import { setNumberGrouping } from "@/lib/options/format";
import { getPreferences, sanitizePreferences, subscribePreferences, type Preferences } from "@/lib/preferences";

/** Attributes applyPreferences owns on <html>; anything else there is left alone. */
export const APPLIED_ATTRIBUTES = ["data-accent", "data-density", "data-corners", "data-motion", "data-show-points"] as const;

export function applyPreferences(prefs: Preferences, root: HTMLElement | null = typeof document === "undefined" ? null : document.documentElement): void {
  const p = sanitizePreferences(prefs);
  const a = p.appearance;
  setNumberGrouping(a.numberGrouping);
  if (!root) return;
  root.setAttribute("data-accent", a.accent);
  root.setAttribute("data-density", a.density);
  root.setAttribute("data-corners", a.corners);
  root.setAttribute("data-motion", a.motion);
  root.setAttribute("data-show-points", a.showPoints ? "true" : "false");
  root.style.setProperty("--text-scale", String(a.textScale));
}

let stop: (() => void) | null = null;

/**
 * Apply the stored preferences now and keep applying them on every change (this tab or another).
 * Idempotent: calling it again keeps one subscription. Returns a function that stops following.
 */
export function startApplyingPreferences(): () => void {
  applyPreferences(getPreferences());
  if (!stop) {
    const unsubscribe = subscribePreferences(() => applyPreferences(getPreferences()));
    stop = () => {
      unsubscribe();
      stop = null;
    };
  }
  return stop;
}
