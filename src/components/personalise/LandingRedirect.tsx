import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { getPreferences } from "@/lib/preferences";
import { landingHandled, landingRedirectTarget, markLandingHandled } from "@/lib/personalise/landing";

/**
 * Opens the user's chosen landing page when a session starts on "/". Runs on the session's first
 * location only, so the Dashboard is still reachable afterwards. Renders nothing.
 */
export function LandingRedirect() {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  // A passive effect, not a layout effect: the router subscribes to history in its own layout
  // effect, which runs after this child's layout effects, so an earlier navigate would be lost.
  useEffect(() => {
    const done = landingHandled();
    if (done) return;
    markLandingHandled();
    const target = landingRedirectTarget(pathname, getPreferences().defaults.landingPath, done);
    if (target) navigate({ pathname: target, search, hash }, { replace: true });
  }, [pathname, search, hash, navigate]);
  return null;
}
