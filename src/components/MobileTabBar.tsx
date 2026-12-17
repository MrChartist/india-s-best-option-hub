import { useEffect, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { LayoutGrid } from "lucide-react";
import { useSidebar } from "@/components/ui/sidebar-context";
import { ROUTES, idlePrefetchAllowed, prefetchRoute, type RouteDef } from "@/lib/routes";
import { routeIcon } from "@/lib/routeIcons";
import { cn } from "@/lib/utils";

/** The four most-used pages; everything else lives under "More" (the island drawer). */
const TAB_PATHS = ["/", "/option-chain", "/futures", "/strategy-builder"] as const;
/** Shorter labels for the tab bar only. */
const SHORT: Record<string, string> = { "/": "Home", "/option-chain": "Chain", "/futures": "Futures", "/strategy-builder": "Strategy" };

/** 48px tall (Apple HIG asks for 44+), full fifth of the bar wide; press feedback lives in index.css (.mobile-tab). */
const TAB =
  "mobile-tab flex min-h-[48px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-capsule px-1 text-[10.5px] font-[550] leading-none focus-visible:shadow-focus focus-visible:outline-none";

/** How far the visual viewport must shrink before we call it an on-screen keyboard (not a toolbar). */
const KEYBOARD_MIN_PX = 120;

function isEditable(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
  if (el instanceof HTMLInputElement) return !/^(checkbox|radio|range|button|submit|reset|color|file|image)$/.test(el.type);
  return (el as HTMLElement).isContentEditable === true;
}

/**
 * True while the on-screen keyboard is up: a text field has focus and the visual viewport has
 * shrunk (iOS / Android). The tab bar then steps aside instead of riding on top of the keyboard.
 */
function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const vv = window.visualViewport;
    const update = () => {
      const shrunk = vv ? window.innerHeight - vv.height > KEYBOARD_MIN_PX : false;
      setOpen(isEditable(document.activeElement) && shrunk);
    };
    // focusout fires before focus moves on; wait a frame so tabbing between fields doesn't flicker.
    const deferred = () => window.requestAnimationFrame(update);
    vv?.addEventListener("resize", update);
    document.addEventListener("focusin", deferred);
    document.addEventListener("focusout", deferred);
    return () => {
      vv?.removeEventListener("resize", update);
      document.removeEventListener("focusin", deferred);
      document.removeEventListener("focusout", deferred);
    };
  }, []);
  return open;
}

/**
 * Once the current page has loaded and the browser is idle, warm the other tab pages so switching
 * tabs is instant. Phones only (the tab bar is hidden from 768px), and never with Data Saver or on
 * a slow link.
 */
function useIdleTabPrefetch() {
  useEffect(() => {
    if (!window.matchMedia?.("(max-width: 767px)").matches || !idlePrefetchAllowed()) return;
    let idle = 0;
    let timer = 0;
    const run = () => {
      const ric = window.requestIdleCallback;
      const go = () => TAB_PATHS.forEach((p) => prefetchRoute(p));
      if (ric) idle = ric(go, { timeout: 4000 });
      else timer = window.setTimeout(go, 1500);
    };
    // Give the page that is loading now the network first.
    const start = () => {
      timer = window.setTimeout(run, 2500);
    };
    if (document.readyState === "complete") start();
    else window.addEventListener("load", start, { once: true });
    return () => {
      window.removeEventListener("load", start);
      window.clearTimeout(timer);
      if (idle) window.cancelIdleCallback?.(idle);
    };
  }, []);
}

/**
 * Glass tab bar for phones (below 768 px), the native iOS pattern: Home, Chain, Futures, Strategy
 * and More, which opens the full navigation (the island drawer). Docked in the shell footer above the
 * status line, so it never covers page content or the compliance line; the footer pads it clear of
 * the home indicator and, in landscape, the sensor housing. It hides while the on-screen keyboard is
 * up, warms a tab's page on touch-down, and is hidden from 768 px up, where the island sidebar /
 * icon rail is used.
 */
export function MobileTabBar() {
  const { setOpenMobile, openMobile } = useSidebar();
  const { pathname } = useLocation();
  const keyboardOpen = useKeyboardOpen();
  useIdleTabPrefetch();
  const tabs = TAB_PATHS.map((p) => ROUTES.find((r) => r.path === p)).filter((r): r is RouteDef => Boolean(r));
  const onTab = tabs.some((r) => (r.path === "/" ? pathname === "/" : pathname.startsWith(r.path)));
  const moreActive = !onTab || openMobile;

  return (
    <nav
      aria-label="Quick navigation"
      data-keyboard={keyboardOpen ? "open" : undefined}
      className="mobile-tabbar shell-glass mx-3 mb-1.5 flex items-stretch gap-1 rounded-[24px] p-1.5 md:hidden"
    >
      {tabs.map((r) => {
        const Icon = routeIcon(r.icon);
        const warm = () => prefetchRoute(r.path);
        return (
          <NavLink
            key={r.path}
            to={r.path}
            end={r.path === "/"}
            onPointerDown={warm}
            onPointerEnter={warm}
            onFocus={warm}
            className={({ isActive }) =>
              cn(TAB, isActive ? "bg-foreground/[0.06] text-foreground" : "text-muted-foreground hover:text-foreground")
            }
          >
            {({ isActive }) => (
              <>
                <Icon
                  className={cn("mobile-tab-icon h-[22px] w-[22px]", isActive && "text-primary-ink")}
                  strokeWidth={isActive ? 2 : 1.75}
                  aria-hidden="true"
                />
                <span className="max-w-full truncate">{SHORT[r.path] ?? r.navLabel}</span>
              </>
            )}
          </NavLink>
        );
      })}
      <button
        type="button"
        onClick={() => setOpenMobile(true)}
        aria-label="More pages"
        aria-expanded={openMobile}
        aria-haspopup="dialog"
        className={cn(TAB, moreActive ? "bg-foreground/[0.06] text-foreground" : "text-muted-foreground hover:text-foreground")}
      >
        <LayoutGrid
          className={cn("mobile-tab-icon h-[22px] w-[22px]", moreActive && "text-primary-ink")}
          strokeWidth={moreActive ? 2 : 1.75}
          aria-hidden="true"
        />
        <span>More</span>
      </button>
    </nav>
  );
}
