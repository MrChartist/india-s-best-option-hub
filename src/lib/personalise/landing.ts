/**
 * Startup page. When a session starts on "/" and the user chose another landing page, the app
 * opens that page instead, once. Every later visit to "/" (the Dashboard tab, the logo) stays on the
 * Dashboard, so it is always reachable.
 *
 * "Session" is the browser tab session (sessionStorage), with an in-memory fallback when storage is
 * blocked.
 */
import { ROUTES, type RouteDef } from "@/lib/routes";

export const LANDING_SESSION_KEY = "mc_landing_done_v1";

/** Pages that can be a landing page: visible, static (no :params) routes. */
export function landingChoices(routes: readonly RouteDef[] = ROUTES): RouteDef[] {
  return routes.filter((r) => !r.hidden && !r.path.includes(":"));
}

/** A landing path is valid when it is one of the landing choices. */
export function isValidLandingPath(path: string, routes: readonly RouteDef[] = ROUTES): boolean {
  return landingChoices(routes).some((r) => r.path === path);
}

/**
 * Pure decision: where to send the first location of a session, or null to stay.
 * Only "/" redirects, only to a valid page other than "/", and only once.
 */
export function landingRedirectTarget(pathname: string, landingPath: string, alreadyDone: boolean, routes: readonly RouteDef[] = ROUTES): string | null {
  if (alreadyDone) return null;
  if (pathname !== "/") return null;
  if (!landingPath || landingPath === "/") return null;
  return isValidLandingPath(landingPath, routes) ? landingPath : null;
}

let doneInMemory = false;

function sessionStore(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

/** Whether this session has already had its first location (and so its one chance to redirect). */
export function landingHandled(): boolean {
  if (doneInMemory) return true;
  try {
    return sessionStore()?.getItem(LANDING_SESSION_KEY) === "1";
  } catch {
    return false;
  }
}

export function markLandingHandled(): void {
  doneInMemory = true;
  try {
    sessionStore()?.setItem(LANDING_SESSION_KEY, "1");
  } catch {
    /* storage blocked: the in-memory flag still holds for this page load */
  }
}

/** Test helper. */
export function __resetLandingState(): void {
  doneInMemory = false;
  try {
    sessionStore()?.removeItem(LANDING_SESSION_KEY);
  } catch {
    /* ignore */
  }
}
