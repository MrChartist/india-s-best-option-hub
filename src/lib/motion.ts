/** True when motion should be reduced: Personalise › Motion first, then the OS setting. */
export function motionReduced(): boolean {
  if (typeof document !== "undefined") {
    const pref = document.documentElement.getAttribute("data-motion");
    if (pref === "reduced") return true;
    if (pref === "full") return false;
  }
  try {
    return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}
