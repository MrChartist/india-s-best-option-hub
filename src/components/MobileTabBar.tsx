import { NavLink, useLocation } from "react-router-dom";
import { LayoutGrid } from "lucide-react";
import { useSidebar } from "@/components/ui/sidebar";
import { ROUTES, type RouteDef } from "@/lib/routes";
import { routeIcon } from "@/lib/routeIcons";
import { cn } from "@/lib/utils";

/** The four most-used pages; everything else lives under "More" (the island drawer). */
const TAB_PATHS = ["/", "/option-chain", "/futures", "/strategy-builder"] as const;
/** Shorter labels for the tab bar only. */
const SHORT: Record<string, string> = { "/": "Home", "/option-chain": "Chain", "/futures": "Futures", "/strategy-builder": "Strategy" };

const TAB =
  "flex min-h-[48px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-capsule px-1 text-[10.5px] font-[550] leading-none transition-colors duration-fast focus-visible:shadow-focus focus-visible:outline-none";

/**
 * Glass tab bar for phones (below 768 px), the native iOS pattern: Home, Chain, Futures, Strategy
 * and More, which opens the full navigation (the island drawer). Docked in the shell footer above the
 * status line, so it never covers page content or the compliance line. Hidden from 768 px up, where
 * the island sidebar / icon rail is used.
 */
export function MobileTabBar() {
  const { setOpenMobile, openMobile } = useSidebar();
  const { pathname } = useLocation();
  const tabs = TAB_PATHS.map((p) => ROUTES.find((r) => r.path === p)).filter((r): r is RouteDef => Boolean(r));
  const onTab = tabs.some((r) => (r.path === "/" ? pathname === "/" : pathname.startsWith(r.path)));

  return (
    <nav aria-label="Quick navigation" className="mobile-tabbar shell-glass mx-3 mb-1.5 flex items-stretch gap-1 rounded-[24px] p-1.5 md:hidden">
      {tabs.map((r) => {
        const Icon = routeIcon(r.icon);
        return (
          <NavLink
            key={r.path}
            to={r.path}
            end={r.path === "/"}
            className={({ isActive }) =>
              cn(TAB, isActive ? "bg-foreground/[0.06] text-foreground" : "text-muted-foreground hover:text-foreground")
            }
          >
            {({ isActive }) => (
              <>
                <Icon className={cn("h-[22px] w-[22px]", isActive && "text-primary-ink")} strokeWidth={isActive ? 2 : 1.75} aria-hidden="true" />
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
        className={cn(TAB, !onTab || openMobile ? "bg-foreground/[0.06] text-foreground" : "text-muted-foreground hover:text-foreground")}
      >
        <LayoutGrid className={cn("h-[22px] w-[22px]", !onTab && "text-primary-ink")} strokeWidth={1.75} aria-hidden="true" />
        <span>More</span>
      </button>
    </nav>
  );
}
