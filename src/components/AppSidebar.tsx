import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { Blocks, ChevronDown, ChevronRight, ChevronUp, Eye, EyeOff, GripVertical, Monitor, Moon, PanelBottom, SlidersHorizontal, Star, Sun } from "lucide-react";
import { MrChartistLogo, MrChartistMark } from "@/components/brand/MrChartistLogo";
import { OutboundLink } from "@/components/brand/OutboundLink";
import { SocialIcon } from "@/components/brand/SocialIcon";
import { BRAND, SOCIALS, type SocialId } from "@/lib/brand/links";
import { NavLink } from "@/components/NavLink";
import { NavIcon } from "@/components/NavIcon";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { useSidebar } from "@/components/ui/sidebar-context";
import { useTheme, type ThemeMode } from "@/hooks/useTheme";
import { prefetchRoute, routesByGroup, type RouteDef } from "@/lib/routes";
import { routeIcon } from "@/lib/routeIcons";
import { useRememberedToggle } from "@/lib/ui/useRememberedToggle";
import { cn } from "@/lib/utils";
import { PaletteToggle } from "@/components/PaletteToggle";
import { PhoneMenu } from "@/components/PhoneMenu";
import { MobileTabsEditor } from "@/components/MobileTabBar";
import { modKeyLabel } from "@/hooks/useKeyboardShortcuts";
import { MAX_FAVOURITES, canHide, moveFavourite, resetSidebar, setHidden, sidebarModel, togglePin } from "@/lib/navPrefs/navModel";
import { recordPage } from "@/lib/navPrefs/recent";
import { updateNav, useNavPrefs } from "@/lib/navPrefs/useNav";

/** Every visible page by group: edit mode lists them all, hidden ones greyed. */
const ALL_GROUPS = routesByGroup().map((g) => ({ group: g.group, routes: g.routes.filter((r) => !r.path.includes(":")) }));

const ALL_ROUTES = ALL_GROUPS.flatMap((g) => g.routes);

const THEME_OPTIONS: { mode: ThemeMode; label: string; icon: typeof Sun }[] = [
  { mode: "light", label: "Light", icon: Sun },
  { mode: "system", label: "System", icon: Monitor },
  { mode: "dark", label: "Dark", icon: Moon },
];

/**
 * Active nav row: label at 550 over a neutral fill, with its icon plate solid (NavIcon). The fill is
 * drawn by ActiveMarker, one element that glides from row to row.
 */
const SELECTED_ROW = "font-medium text-foreground hover:bg-transparent";

/** Icon-only island controls grow to a 44px target on touch screens. */
const TOUCH_ICON = "[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11";

/** "g c" → "G C" for display. */
const shortcutLabel = (s: string) => s.toUpperCase();

/**
 * Only "Beta" shows in the nav: it is a status worth knowing. "New" badges decorated most of the
 * list on a first visit, so they are no longer drawn (TODO.md, "Remove clutter everywhere").
 */
function NavItem({ route, collapsed, pinned }: { route: RouteDef; collapsed: boolean; pinned: boolean }) {
  const badge = route.badge === "Beta" ? route.badge : undefined;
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
          className={cn("group/nav", collapsed && "justify-center")}
          // Grey pill while focus is elsewhere; accent pill while the sidebar itself has focus.
          activeClassName={SELECTED_ROW}
        >
          <NavIcon route={route} className={collapsed ? "h-7 w-7 rounded-[8px]" : undefined} />
          {!collapsed && (
            <>
              <span className="min-w-0 flex-1 truncate">{route.navLabel}</span>
              {badge && (
                <span
                  className={cn(
                    "-mr-5 rounded-chip px-1.5 py-px text-micro leading-[13px] group-hover/menu-item:hidden group-focus-within/menu-item:hidden [@media(pointer:coarse)]:!block",
                    badge === "Beta" ? "bg-wash-warning text-warning" : "bg-wash-brand text-primary-ink",
                  )}
                >
                  {badge}
                </span>
              )}
              {route.shortcut && (
                <kbd className="hidden font-sans text-[11px] font-regular text-muted-foreground xl:group-hover/nav:inline xl:group-focus-visible/nav:inline [@media(pointer:coarse)]:!hidden">
                  {shortcutLabel(route.shortcut)}
                </kbd>
              )}
            </>
          )}
        </NavLink>
      </SidebarMenuButton>
      {/* Pin / unpin: shown on hover or keyboard focus with a mouse; touch screens use "Edit sidebar". */}
      {!collapsed && (
        <SidebarMenuAction
          showOnHover
          onClick={() => updateNav((n) => togglePin(n, route.path))}
          aria-label={pinned ? `Unpin ${route.navLabel}` : `Pin ${route.navLabel} to favourites`}
          aria-pressed={pinned}
          title={pinned ? "Unpin" : "Pin to favourites"}
          className="right-0.5 top-1/2 h-7 w-7 -translate-y-1/2 rounded-pill text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground focus-visible:shadow-focus focus-visible:ring-0 [@media(pointer:coarse)]:hidden [&>svg]:size-3.5"
        >
          <Star className={cn(pinned && "fill-current text-foreground")} strokeWidth={1.75} aria-hidden="true" />
        </SidebarMenuAction>
      )}
    </SidebarMenuItem>
  );
}

interface MarkerBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The fill behind the current page's row. One element for the whole list, so moving between pages
 * reads as movement. Follows folding groups and list edits; gone while its row is folded away.
 */
function ActiveMarker({ watch }: { watch: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [box, setBox] = useState<MarkerBox | null>(null);
  useLayoutEffect(() => {
    // Found from its own element: a parent ref is not attached yet when this effect first runs.
    const nav = ref.current?.parentElement;
    if (!nav) return;
    const measure = () => {
      const row = nav.querySelector<HTMLElement>('a[aria-current="page"]');
      if (!row || row.offsetWidth === 0 || row.closest('[data-folded="true"]')) {
        setBox(null);
        return;
      }
      const a = nav.getBoundingClientRect();
      const b = row.getBoundingClientRect();
      const next = { x: b.left - a.left, y: b.top - a.top, w: b.width, h: b.height };
      setBox((p) => (p && p.x === next.x && p.y === next.y && p.w === next.w && p.h === next.h ? p : next));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(nav);
    return () => ro.disconnect();
  }, [watch]);
  return (
    <span
      ref={ref}
      hidden={!box}
      aria-hidden="true"
      data-testid="nav-marker"
      className="pointer-events-none absolute left-0 top-0 rounded-md bg-foreground/[0.07] before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-full before:bg-primary transition-[transform,width,height] duration-sheet ease-expo motion-reduce:transition-none"
      style={box ? { width: box.w, height: box.h, transform: `translate(${box.x}px, ${box.y}px)` } : undefined}
    />
  );
}

/** One sidebar section. Its caption folds it, remembered per section; the accent dot says the current page is inside. */
function NavGroup({ group, routes, pathname, first, favourites }: { group: string; routes: RouteDef[]; pathname: string; first: boolean; favourites: ReadonlySet<string> }) {
  const [open, , toggle] = useRememberedToggle(`nav-${group.toLowerCase().replace(/[^a-z]+/g, "-")}`, true);
  const id = useId();
  const holdsCurrent = routes.some((r) => (r.path === "/" ? pathname === "/" : pathname === r.path || pathname.startsWith(`${r.path}/`)));
  return (
    <SidebarGroup className={cn("p-0", !first && "mt-2")}>
      <SidebarGroupLabel asChild>
        <button type="button" onClick={toggle} aria-expanded={open} aria-controls={id} className="group/cap w-full gap-1.5 text-left hover:text-foreground [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:items-center [@media(pointer:coarse)]:pb-0">
          <span className="truncate">{group}</span>
          {!open && holdsCurrent ? <span className="mb-[3px] h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true" /> : null}
          <ChevronDown
            className={cn(
              "ml-auto !size-3.5 transition-[transform,opacity] duration-base ease-out",
              open ? "opacity-50 group-hover/cap:opacity-100 group-focus-visible/cap:opacity-100" : "-rotate-90",
            )}
            aria-hidden="true"
          />
        </button>
      </SidebarGroupLabel>
      <div
        id={id}
        data-folded={!open}
        className={cn("grid transition-[grid-template-rows,visibility] duration-sheet ease-expo", open ? "visible grid-rows-[1fr]" : "invisible grid-rows-[0fr]")}
      >
        <SidebarGroupContent className="min-h-0 overflow-hidden">
          <SidebarMenu className="gap-px">
            {routes.map((route) => (
              <NavItem key={route.path} route={route} collapsed={false} pinned={favourites.has(route.path)} />
            ))}
          </SidebarMenu>
        </SidebarGroupContent>
      </div>
    </SidebarGroup>
  );
}

const EDIT_BTN =
  "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-pill text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none disabled:pointer-events-none disabled:opacity-30 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11";
const EDIT_ROW = "flex min-h-9 items-center gap-1 rounded-pill pl-3 pr-1 text-[14px] [@media(pointer:coarse)]:min-h-11";

/**
 * Edit mode: reorder favourites (up / down buttons, or drag), pin with the star and hide with the
 * eye. Hidden pages stay listed here, greyed, and stay reachable by URL and from the command palette.
 * The dashboard and Personalise cannot be hidden.
 */
function SidebarEditor() {
  const nav = useNavPrefs();
  const model = useMemo(() => sidebarModel(nav), [nav]);
  const hidden = new Set(nav.hidden);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);

  const onDragStart = (i: number) => (e: DragEvent) => {
    setDragFrom(i);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", String(i));
  };
  const onDrop = (i: number) => (e: DragEvent) => {
    e.preventDefault();
    const from = dragFrom ?? Number(e.dataTransfer.getData("text/plain"));
    if (Number.isInteger(from)) updateNav((n) => moveFavourite(n, from, i));
    setDragFrom(null);
    setDragOver(null);
  };

  return (
    <div className="flex flex-col" data-testid="sidebar-editor">
      <p className="px-3 pb-2 text-[12px] leading-4 text-muted-foreground">
        Star pages to pin them on top. Hidden pages stay in search ({modKeyLabel("K")}) and work by link.
      </p>

      <SidebarGroup className="p-0">
        <SidebarGroupLabel>Favourites</SidebarGroupLabel>
        <SidebarGroupContent>
          {model.favourites.length === 0 ? (
            <p className="px-3 py-1.5 text-[13px] text-muted-foreground">No favourites yet. Star a page below.</p>
          ) : (
            <ol aria-label="Favourites order" className="flex flex-col gap-0.5">
              {model.favourites.map((r, i) => {
                const Icon = routeIcon(r.icon);
                return (
                  <li
                    key={r.path}
                    draggable
                    onDragStart={onDragStart(i)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOver(i);
                    }}
                    onDragLeave={() => setDragOver((o) => (o === i ? null : o))}
                    onDragEnd={() => {
                      setDragFrom(null);
                      setDragOver(null);
                    }}
                    onDrop={onDrop(i)}
                    className={cn(EDIT_ROW, "cursor-grab bg-foreground/[0.03] pl-1 active:cursor-grabbing", dragOver === i && dragFrom !== i && "shadow-focus", dragFrom === i && "opacity-50")}
                  >
                    <GripVertical className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <Icon className="h-[18px] w-[18px] shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
                    <span className="ml-2 min-w-0 flex-1 truncate">{r.navLabel}</span>
                    <button type="button" className={EDIT_BTN} disabled={i === 0} onClick={() => updateNav((n) => moveFavourite(n, i, i - 1))} aria-label={`Move ${r.navLabel} up`}>
                      <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className={EDIT_BTN}
                      disabled={i === model.favourites.length - 1}
                      onClick={() => updateNav((n) => moveFavourite(n, i, i + 1))}
                      aria-label={`Move ${r.navLabel} down`}
                    >
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button type="button" className={EDIT_BTN} onClick={() => updateNav((n) => togglePin(n, r.path))} aria-label={`Unpin ${r.navLabel}`} aria-pressed>
                      <Star className="h-3.5 w-3.5 fill-current text-foreground" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
        </SidebarGroupContent>
      </SidebarGroup>

      {ALL_GROUPS.map(({ group, routes }) => (
        <SidebarGroup key={group} className="mt-5 p-0">
          <SidebarGroupLabel>{group}</SidebarGroupLabel>
          <SidebarGroupContent>
            <ul className="flex flex-col gap-0.5">
              {routes.map((r) => {
                const Icon = routeIcon(r.icon);
                const isHidden = hidden.has(r.path);
                const pinned = nav.favourites.includes(r.path);
                const lockable = !canHide(r.path);
                return (
                  <li key={r.path} className={cn(EDIT_ROW, isHidden && "text-muted-foreground")} data-hidden={isHidden || undefined}>
                    <Icon className={cn("h-[18px] w-[18px] shrink-0 text-muted-foreground", isHidden && "opacity-50")} strokeWidth={1.75} aria-hidden="true" />
                    <span className={cn("ml-2 min-w-0 flex-1 truncate", isHidden && "opacity-60")}>{r.navLabel}</span>
                    <button
                      type="button"
                      className={EDIT_BTN}
                      disabled={!pinned && nav.favourites.length >= MAX_FAVOURITES}
                      onClick={() => updateNav((n) => togglePin(n, r.path))}
                      aria-label={pinned ? `Unpin ${r.navLabel}` : `Pin ${r.navLabel} to favourites`}
                      aria-pressed={pinned}
                    >
                      <Star className={cn("h-3.5 w-3.5", pinned && "fill-current text-foreground")} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className={EDIT_BTN}
                      disabled={lockable}
                      onClick={() => updateNav((n) => setHidden(n, r.path, !isHidden))}
                      aria-label={lockable ? `${r.navLabel} is always shown` : isHidden ? `Show ${r.navLabel}` : `Hide ${r.navLabel}`}
                      aria-pressed={lockable ? undefined : !isHidden}
                      title={lockable ? "Always shown" : isHidden ? "Show in sidebar" : "Hide from sidebar"}
                    >
                      {isHidden ? <EyeOff className="h-3.5 w-3.5" aria-hidden="true" /> : <Eye className="h-3.5 w-3.5" aria-hidden="true" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </SidebarGroupContent>
        </SidebarGroup>
      ))}
    </div>
  );
}

/** Socials shown in the expanded sidebar footer (the rest are on the ecosystem page). */
const SIDEBAR_SOCIALS: readonly SocialId[] = ["x", "youtube", "telegram", "instagram", "linkedin", "github"];

/**
 * Compact "More from Mr. Chartist" link to /ecosystem, plus social icons on tall windows (below
 * 1000px the page list needs the height, and the ecosystem page lists them all). Touch screens skip the 28px social row (too small to tap; the ecosystem page lists them all).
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
      <ul className="hidden items-center justify-between px-1 [@media(pointer:coarse)]:!hidden [@media(min-height:1000px)]:flex" aria-label="Mr. Chartist on social media">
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

function ThemeSwitch({ collapsed, labelled = false }: { collapsed: boolean; labelled?: boolean }) {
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
    <div role="radiogroup" aria-label="Colour theme" className={cn("grid grid-cols-3 rounded-pill bg-segment-track p-[3px]", labelled ? "h-12 w-full" : "h-9 w-[114px] shrink-0 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-[132px]")}>
      {THEME_OPTIONS.map(({ mode: m, label, icon: Icon }) => {
        const active = mode === m;
        return (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={label}
            title={`${label} theme`}
            onClick={() => setMode(m)}
            className={cn(
              "flex items-center justify-center gap-1.5 rounded-pill text-[13px] font-medium transition-[background-color,color] duration-base ease-spring focus-visible:shadow-focus focus-visible:outline-none",
              active ? "bg-primary text-primary-foreground shadow-segment" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            {labelled ? <span aria-hidden="true">{label}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

/** Footer control that enters and leaves edit mode; Restore default sits next to Done while editing. */
function EditControls({ collapsed, editing, onEdit, onDone }: { collapsed: boolean; editing: boolean; onEdit: () => void; onDone: () => void }) {
  if (collapsed) {
    return (
      <button
        type="button"
        onClick={onEdit}
        className={cn("flex h-9 w-9 items-center justify-center rounded-pill text-muted-foreground transition-colors hover:bg-foreground/[0.04] hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none", TOUCH_ICON)}
        title="Edit sidebar"
        aria-label="Edit sidebar"
      >
        <SlidersHorizontal className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
      </button>
    );
  }
  if (editing) {
    return (
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => updateNav(resetSidebar)}
          aria-label="Restore default"
          className="h-8 flex-1 rounded-pill px-3 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-foreground/[0.04] hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none [@media(pointer:coarse)]:h-11"
        >
          Restore
        </button>
        <button
          type="button"
          onClick={onDone}
          className="h-8 flex-1 rounded-pill bg-foreground px-3 text-[13px] font-medium text-background transition-opacity hover:opacity-90 focus-visible:shadow-focus focus-visible:outline-none [@media(pointer:coarse)]:h-11"
        >
          Done
        </button>
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={onEdit}
      className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-pill text-muted-foreground transition-colors duration-fast hover:bg-foreground/[0.05] hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none", TOUCH_ICON)}
      title="Edit sidebar"
      aria-label="Edit sidebar"
    >
      <SlidersHorizontal className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
    </button>
  );
}

export function AppSidebar() {
  const { state, isMobile, isCompact, setOpen, openMobile, setOpenMobile } = useSidebar();
  const collapsed = state === "collapsed" && !isMobile;
  const { pathname } = useLocation();
  const nav = useNavPrefs();
  const model = useMemo(() => sidebarModel(nav), [nav]);
  const [editing, setEditing] = useState(false);
  const [tabsOpen, setTabsOpen] = useState(false);

  // Close the mobile drawer, and fold the tablet overlay island back to its rail, after navigating.
  useEffect(() => {
    setOpenMobile(false);
    setEditing(false);
    // Feeds the command palette's "Recent" group (the palette itself loads lazily).
    recordPage(pathname);
  }, [pathname, setOpenMobile]);
  useEffect(() => {
    if (isCompact) setOpen(false);
    // Only on navigation: opening the overlay must not fold it straight back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);
  // The icon rail has no room for the editor: folding the island ends edit mode.
  useEffect(() => {
    if (collapsed) setEditing(false);
  }, [collapsed]);

  const startEditing = () => {
    if (collapsed) setOpen(true);
    setEditing(true);
  };
  const openTabsEditor = () => {
    setOpenMobile(false);
    setTabsOpen(true);
  };

  // Keep the current page's row in view (the list can be longer than the window). Scrolls the nav only.
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const row = navRef.current?.querySelector<HTMLElement>('a[aria-current="page"]');
    const box = navRef.current?.parentElement;
    if (!row || !box) return;
    const r = row.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    if (r.top < b.top + 24) box.scrollTop -= b.top + 24 - r.top;
    else if (r.bottom > b.bottom - 32) box.scrollTop += r.bottom - b.bottom + 32;
  }, [pathname]);

  const groups = model.favourites.length > 0 ? [{ group: "Favourites", routes: model.favourites }, ...model.groups] : model.groups;
  const favouriteSet = new Set(nav.favourites);

  if (isMobile) {
    const row = "flex min-h-12 w-full items-center gap-3 rounded-lg px-2 text-left text-[14.5px] text-foreground active:bg-foreground/[0.05] focus-visible:shadow-focus focus-visible:outline-none";
    return (
      <>
        <PhoneMenu
          open={openMobile}
          onOpenChange={(o) => {
            setOpenMobile(o);
            if (!o) setEditing(false);
          }}
          model={model}
          allRoutes={ALL_ROUTES}
          editor={
            editing ? (
              <>
                <SidebarEditor />
                <div className="sticky bottom-0 mt-3 border-t bg-background pt-2">
                  <EditControls collapsed={false} editing onEdit={startEditing} onDone={() => setEditing(false)} />
                </div>
              </>
            ) : undefined
          }
          settings={
            <>
              <div className="pb-2 pt-1">
                <ThemeSwitch collapsed={false} labelled />
              </div>
              <PaletteToggle className="min-h-12 gap-3 text-[14.5px]" />
              <button type="button" onClick={openTabsEditor} className={row}>
                <PanelBottom className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
                <span className="flex-1">Edit tabs</span>
                <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              </button>
              <button type="button" onClick={startEditing} className={row}>
                <SlidersHorizontal className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
                <span className="flex-1">Arrange pages</span>
                <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              </button>
            </>
          }
        />
        <MobileTabsEditor open={tabsOpen} onOpenChange={setTabsOpen} />
      </>
    );
  }

  return (
    <>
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
          <nav ref={navRef} aria-label="Main" className={cn("relative flex flex-col", collapsed && "items-center")}>
            {editing && !collapsed ? (
              <SidebarEditor />
            ) : (
              <>
                <ActiveMarker watch={`${pathname}|${collapsed}|${groups.map((g) => g.routes.length).join()}`} />
                {groups.map(({ group, routes }, i) =>
                  collapsed ? (
                    <SidebarGroup key={group} className="items-center p-0">
                      {i > 0 && <div className="my-1.5 h-px w-5 bg-border" aria-hidden="true" />}
                      <SidebarGroupContent>
                        <SidebarMenu className="items-center gap-0.5">
                          {routes.map((route) => (
                            <NavItem key={route.path} route={route} collapsed pinned={favouriteSet.has(route.path)} />
                          ))}
                        </SidebarMenu>
                      </SidebarGroupContent>
                    </SidebarGroup>
                  ) : (
                    <NavGroup key={group} group={group} routes={routes} pathname={pathname} first={i === 0} favourites={favouriteSet} />
                  ),
                )}
              </>
            )}
          </nav>
        </SidebarContent>

        <SidebarFooter
          className={cn(
            // Hairline inset from the island edges, like a grouped-list separator.
            "relative shrink-0 gap-1.5 px-2.5 pb-2.5 pt-2 before:absolute before:inset-x-3 before:top-0 before:h-px before:bg-border",
            collapsed && "items-center px-0 before:inset-x-3",
          )}
        >
          {editing || collapsed ? <EditControls collapsed={collapsed} editing={editing} onEdit={startEditing} onDone={() => setEditing(false)} /> : null}
          {!editing && <EcosystemLink collapsed={collapsed} />}
          {!editing && collapsed && (
            <>
              <ThemeSwitch collapsed />
              <PaletteToggle collapsed className={TOUCH_ICON} />
            </>
          )}
          {/* One quiet row of settings, so the page list keeps the island's height. */}
          {!editing && !collapsed && (
            <div className="flex items-center justify-between gap-1">
              <ThemeSwitch collapsed={false} />
              <div className="flex items-center gap-0.5">
                <PaletteToggle collapsed className={cn("h-8 w-8", TOUCH_ICON)} />
                <EditControls collapsed={false} editing={false} onEdit={startEditing} onDone={() => setEditing(false)} />
              </div>
            </div>
          )}
        </SidebarFooter>
      </Sidebar>
      <MobileTabsEditor open={tabsOpen} onOpenChange={setTabsOpen} />
    </>
  );
}
