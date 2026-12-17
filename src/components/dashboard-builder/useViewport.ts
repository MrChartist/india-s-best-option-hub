import { useEffect, useState } from "react";
import { breakpointFor, type Breakpoint } from "@/lib/dashboards";

const width = () => (typeof window === "undefined" ? 1280 : window.innerWidth);

/** Phone (1 column), tablet (6) or desktop (12), from the window width. */
export function useBreakpoint(): Breakpoint {
  const [bp, setBp] = useState<Breakpoint>(() => breakpointFor(width()));
  useEffect(() => {
    const on = () => setBp(breakpointFor(width()));
    window.addEventListener("resize", on);
    on();
    return () => window.removeEventListener("resize", on);
  }, []);
  return bp;
}

const QUERY = "(prefers-reduced-motion: reduce)";

/** True when the user asked the OS for less motion. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(QUERY).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia(QUERY);
    const on = () => setReduced(mql.matches);
    mql.addEventListener?.("change", on);
    return () => mql.removeEventListener?.("change", on);
  }, []);
  return reduced;
}
