/**
 * Touch hit areas (WCAG 2.5.5 / DESIGN.md: at least 44 px on phones).
 *
 * On coarse pointers only, an invisible pseudo-element centred on the control grows its hit area to
 * at least 44 × 44 px. A side that is already 44 px or more is left alone (`min(0px, 50% - 22px)`),
 * so the pseudo-element never shrinks a big control and never reaches further than it must.
 * Desktop (fine pointer) layout and paint are untouched.
 *
 * Overlap guard: a later sibling paints (and hit-tests) on top of an earlier one, so a control that
 * directly follows another link or button does not reach left. In a tight row (e.g. B and S buttons
 * 2px apart) its hit area then never covers its neighbour, and a tap on a control's visible box
 * always lands on that control.
 *
 * Tailwind only generates classes it can read literally in source, so the strings are spelled out.
 */

/** Uses `::after`. Adds `relative`; a later `absolute`/`fixed`/`sticky` passed through `cn` wins. */
export const touchHitArea =
  "relative [@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:inset-x-[min(0px,calc(50%_-_22px))] [@media(pointer:coarse)]:after:inset-y-[min(0px,calc(50%_-_22px))] [@media(pointer:coarse)]:after:content-[''] [@media(pointer:coarse)]:[:is(a,button)+&]:after:left-0";

/** Same as `touchHitArea` on `::before`, for controls whose `::after` already draws something. */
export const touchHitAreaBefore =
  "relative [@media(pointer:coarse)]:before:absolute [@media(pointer:coarse)]:before:inset-x-[min(0px,calc(50%_-_22px))] [@media(pointer:coarse)]:before:inset-y-[min(0px,calc(50%_-_22px))] [@media(pointer:coarse)]:before:content-[''] [@media(pointer:coarse)]:[:is(a,button)+&]:before:left-0";
