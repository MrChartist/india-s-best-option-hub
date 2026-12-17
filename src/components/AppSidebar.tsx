import { useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import { Blocks, ChevronRight, Monitor, Moon, Sun } from "lucide-react";
import { MrChartistLogo, MrChartistMark } from "@/components/brand/MrChartistLogo";
import { OutboundLink } from "@/components/brand/OutboundLink";
import { SocialIcon } from "@/components/brand/SocialIcon";
import { BRAND, SOCIALS, type SocialId } from "@/lib/brand/links";
import { NavLink } from "@/components/NavLink";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { useSidebar } from "@/components/ui/sidebar-context";
import { useTheme, type ThemeMode } from "@/hooks/useTheme";
import { prefetchRoute, routesByGroup, type RouteDef } from "@/lib/routes";
import { routeIcon } from "@/lib/routeIcons";
import { cn } from "@/lib/utils";
import { PaletteToggle } from "@/components/PaletteToggle";
import { modKeyLabel } from "@/hooks/useKeyboardShortcuts";

const NAV_GROUPS = routesByGroup();

const THEME_OPTIONS: { mode: ThemeMode; label: string; icon: typeof Sun }[] = [
  { mode: "light", label: "Light", icon: Sun },
  { mode: "system", label: "System", icon: Monitor },
  { mode: "dark", label: "Dark", icon: Moon },
];

/** Active nav row: a soft brand wash, ink text at 550, and the only orange icon in the list. */
const SELECTED_ROW = "bg-wash-brand/60 font-medium text-foreground hover:bg-wash-brand/60 dark:bg-primary/[0.14] dark:hover:bg-primary/[0.14] [&_svg]:!text-primary-ink";

/** Icon-only island controls grow to a 44px target on touch screens. */
const TOUCH_ICON = "[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11";

/** "g c" → "G C" for display. */
const shortcutLabel = (s: string) => s.toUpperCase();

/**
 * Only "Beta" shows in the nav: it is a status worth knowing. "New" badges decorated most of the
 * list on a first visit, so they are no longer drawn (TODO.md, "Remove clutter everywhere").
 */
function NavItem({ route, collapsed }: { route: RouteDef; collapsed: boolean }) {
  const badge = route.badge === "Beta" ? route.badge : undefined;
  const Icon = routeIcon(route.icon);
  const tooltip = route.shortcut ? `${route.navLabel}  (${shortcutLabel(route.shortcut)})` : route.navLabel;
  // Hover, keyboard focus or touch-down fetches the page's chunk, so the click lands on a ready page.
  const warm = () => prefetchRoute(route.path);
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild tooltip={collapsed ? tooltip : undefined} className={collapsed ? "!size-9 !p-0" : undefined}>
        <NavLink
          to={route.path}
          end={route.path === "/"}
          aria-label={collapsed ? route.navLabel : undefined}
          onPointerEnter={warm}
          onPointerDown={warm}
          onFocus={warm}
          className={cn("group", collapsed && "justify-center")}
          // Grey pill while focus is elsewhere; accent pill while the sidebar itself has focus.
          activeClassName={SELECTED_ROW}
        >
          <Icon
            className="h-[18px] w-[18px] shrink-0 text-muted-foreground transition-colors duration-fast group-hover:text-foreground"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          {!collapsed && (
            <>
              <span className="min-w-0 flex-1 truncate">{route.navLabel}</span>
              {badge && (
                <span
                  className={cn(
                    "rounded-chip px-1.5 py-px text-micro leading-[13px]",
                    badge === "Beta" ? "bg-wash-warning text-warning" : "bg-wash-brand text-[hsl(var(--orange-900))] dark:bg-primary/15 dark:text-primary-ink",
                  )}
                >
                  {badge}
                </span>
              )}
              {route.shortcut && (
                <kbd className="hidden font-sans text-[11px] font-regular text-muted-foreground xl:group-hover:inline xl:group-focus-visible:inline [@media(pointer:coarse)]:!hidden">
                  {shortcutLabel(route.shortcut)}
                </kbd>
              )}
            </>
          )}
        </NavLink>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/** Socials shown in the expanded sidebar footer (the rest are on the ecosystem page). */
const SIDEBAR_SOCIALS: readonly SocialId[] = ["x", "youtube", "telegram", "instagram", "linkedin", "github"];

/**
 * Compact "More from Mr. Chartist" link to /ecosystem, plus social icons when expanded. Touch
 * screens skip the 28px social row (too small to tap; the ecosystem page lists them all).
 */
function EcosystemLink({ collapsed }: { collapsed: boolean }) {
  if (collapsed) {
    return (
      <NavLink
        to="/ecosystem"
        aria-label="More from Mr. Chartist"
        title="More from Mr. Chartist"
        className={cn("flex h-9 w-9 items-center justify-center rounded-pill text-muted-foreground transition-colors hover:bg-foreground/[0.04] hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none", TOUCH_ICON)}
        activeClassName={SELECTED_ROW}
      >
        <Blocks className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
      </NavLink>
    );
  }
  const socials = SIDEBAR_SOCIALS.map((id) => SOCIALS.find((s) => s.id === id)).filter((s): s is (typeof SOCIALS)[number] => Boolean(s));
  return (
    <div className="space-y-0.5">
      <NavLink
        to="/ecosystem"
        className="group flex h-8 items-center gap-2 rounded-pill px-3 text-[13px] [@media(pointer:coarse)]:h-11 text-muted-foreground transition-colors duration-fast hover:bg-foreground/[0.04] hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none"
        activeClassName={SELECTED_ROW}
      >
        <MrChartistMark size={18} decorative />
        <span className="min-w-0 flex-1 truncate">More from Mr. Chartist</span>
        <ChevronRight className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
      </NavLink>
      <ul className="flex items-center justify-between px-1 [@media(pointer:coarse)]:hidden" aria-label="Mr. Chartist on social media">
        {socials.map((s) => (
          <li key={s.id}>
            <OutboundLink
              url={s.url}
              campaign="sidebar"
              label={`Mr. Chartist on ${s.label}`}
              title={s.label}
              className="flex h-7 w-7 items-center justify-center rounded-pill text-muted-foreground transition-colors hover:bg-foreground/[0.04] hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none"
            >
              <SocialIcon id={s.id} className="h-3.5 w-3.5" />
            </OutboundLink>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ThemeSwitch({ collapsed }: { collapsed: boolean }) {
  const { mode, setMode, isDark, toggle } = useTheme();
  if (collapsed) {
    return (
      <button
        type="button"
        onClick={toggle}
        className={cn("flex h-9 w-9 items-center justify-center rounded-pill text-muted-foreground transition-colors hover:bg-foreground/[0.04] hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none", TOUCH_ICON)}
        title={isDark ? "Switch to light mode" : "Switch to dark mode"}
        aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
      >
        {isDark ? <Sun className="h-[18px] w-[18px]" strokeWidth={1.75} /> : <Moon className="h-[18px] w-[18px]" strokeWidth={1.75} />}
      </button>
    );
  }
  return (
    // Segmented capsule: outline track, ink-filled active segment.
    <div role="radiogroup" aria-label="Colour theme" className="grid h-8 grid-cols-3 rounded-pill bg-[hsl(var(--tile))] p-[3px] [@media(pointer:coarse)]:h-11">
      {THEME_OPTIONS.map(({ mode: m, label, icon: Icon }) => {
        const active = mode === m;
        return (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => setMode(m)}
            className={cn(
              "flex items-center justify-center gap-1 rounded-pill text-[12px] font-medium transition-[background-color,color] duration-base ease-spring focus-visible:shadow-focus focus-visible:outline-none",
              active ? "bg-background text-foreground shadow-control" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            {label}
          </button>
        );
      })}
    </div>
  );
}

export function AppSidebar() {
  const { state, isMobile, isCompact, setOpen, setOpenMobile } = useSidebar();
  const collapsed = state === "collapsed" && !isMobile;
  const { pathname } = useLocation();

  // Close the mobile drawer, and fold the tablet overlay island back to its rail, after navigating.
  useEffect(() => {
    setOpenMobile(false);
  }, [pathname, setOpenMobile]);
  useEffect(() => {
    if (isCompact) setOpen(false);
    // Only on navigation: opening the overlay must not fold it straight back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className={cn("shrink-0 px-4 pb-3 pt-4", collapsed && "items-center px-0 pb-2 pt-3")}>
        <Link
          to="/"
          // Must start with the visible lockup text ("Mr. Chartist" / "Option Hub") so the
          // accessible name matches what sighted voice-control users read (WCAG 2.5.3).
          aria-label={`${BRAND.name} ${BRAND.product}, go to dashboard`}
          title={collapsed ? BRAND.productFull : undefined}
          className={cn(
            "flex min-w-0 items-center rounded-pill text-foreground focus-visible:shadow-focus focus-visible:outline-none",
            collapsed ? "h-9 w-9 justify-center" : "-mx-1 px-1 py-0.5",
          )}
        >
          {collapsed ? <MrChartistMark size={24} decorative /> : <MrChartistLogo size={30} />}
        </Link>
      </SidebarHeader>

      {/*
        SidebarContent is the only scroll container: header and footer are
        shrink-0 flex siblings, so the footer can never sit on top of the nav.
        The bottom padding lets the last item scroll clear of the fade mask,
        and the mask itself hints that more items sit below the fold.
      */}
      <SidebarContent
        className={cn(
          "min-h-0 flex-1 gap-0 overflow-y-auto overscroll-contain px-2.5 pb-5 pt-0",
          "[mask-image:linear-gradient(to_bottom,black_calc(100%-1rem),transparent)]",
          "group-data-[collapsible=icon]:overflow-y-auto",
          collapsed && "items-center px-0 [scrollbar-width:none]",
        )}
      >
        <nav aria-label="Main" className={cn("flex flex-col", collapsed && "items-center")}>
          {NAV_GROUPS.map(({ group, routes }, i) => (
            <SidebarGroup key={group} className={cn("p-0", collapsed ? "items-center" : i > 0 && "mt-5")}>
              {collapsed ? (
                i > 0 && <div className="my-2 h-px w-6 bg-border" aria-hidden="true" />
              ) : (
                <SidebarGroupLabel>{group}</SidebarGroupLabel>
              )}
              <SidebarGroupContent>
                <SidebarMenu className={cn(collapsed ? "items-center gap-1" : "gap-0.5")}>
                  {routes.map((route) => (
                    <NavItem key={route.path} route={route} collapsed={collapsed} />
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ))}
        </nav>
      </SidebarContent>

      <SidebarFooter
        className={cn(
          // Hairline inset from the island edges, like a grouped-list separator.
          "relative shrink-0 gap-1.5 px-2.5 pb-2.5 pt-2 before:absolute before:inset-x-3 before:top-0 before:h-px before:bg-border",
          collapsed && "items-center px-0 before:inset-x-3",
        )}
      >
        <EcosystemLink collapsed={collapsed} />
        <ThemeSwitch collapsed={collapsed} />
        <PaletteToggle collapsed={collapsed} className={collapsed ? TOUCH_ICON : "[@media(pointer:coarse)]:min-h-11"} />
        {/* Keyboard hints are noise on touch screens; hide them on mobile and when collapsed. */}
        {!collapsed && !isMobile && (
          <p className="whitespace-nowrap px-1 text-[11px] leading-4 text-muted-foreground">
            <kbd className="rounded-chip border border-border px-1 font-sans">?</kbd> for shortcuts ·{" "}
            <kbd className="rounded-chip border border-border px-1 font-sans">{modKeyLabel("K")}</kbd> to search
          </p>
        )}
      </SidebarFooter>
    </Sidebar>
  );
}
