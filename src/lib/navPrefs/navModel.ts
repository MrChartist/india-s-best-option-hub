/**
 * Pure rules for customising navigation: favourites, hidden pages and the phone tab bar.
 *
 * The values live in the shared preferences record (`nav.favourites`, `nav.hidden`,
 * `nav.mobileTabs` in src/lib/preferences.ts). That file only checks their shape; this module
 * checks them against the route list, so a stored path for a page that was renamed or removed is
 * dropped instead of drawing a dead link. No React and no storage here, so it is unit tested
 * directly.
 */
import type { NavPrefs } from "@/lib/preferences";
import { ROUTES, routesByGroup, type RouteDef, type RouteGroup } from "@/lib/routes";

/** The settings page. It may not be in ROUTES in every build, so it is named here. */
export const PERSONALISE_PATH = "/personalise";
/** Pages that can never be hidden: the dashboard (home) and the page that un-hides things. */
export const UNHIDEABLE_PATHS: readonly string[] = ["/", PERSONALISE_PATH];
/** Phone tab bar by default: Dashboard, Option chain, Futures and Strategy (More is always added). */
export const DEFAULT_MOBILE_TABS: readonly string[] = ["/", "/option-chain", "/futures", "/strategy-builder"];
export const MIN_MOBILE_TABS = 2;
export const MAX_MOBILE_TABS = 4;
export const MAX_FAVOURITES = 12;

/** Pages that can appear in the sidebar, the More sheet and the tab bar (no detail routes). */
export function navRoutes(routes: readonly RouteDef[] = ROUTES): RouteDef[] {
  return routes.filter((r) => !r.hidden && !r.path.includes(":"));
}

export function navRoute(path: string, routes: readonly RouteDef[] = ROUTES): RouteDef | undefined {
  return navRoutes(routes).find((r) => r.path === path);
}

export function canHide(path: string): boolean {
  return !UNHIDEABLE_PATHS.includes(path);
}

/** Known nav paths only, first occurrence kept, at most `max`. */
function knownPaths(list: readonly unknown[] | undefined, routes: readonly RouteDef[], max: number): string[] {
  const known = new Set(navRoutes(routes).map((r) => r.path));
  const out: string[] = [];
  for (const p of list ?? []) {
    if (typeof p === "string" && known.has(p) && !out.includes(p)) out.push(p);
    if (out.length >= max) break;
  }
  return out;
}

export function cleanFavourites(list: readonly unknown[] | undefined, routes: readonly RouteDef[] = ROUTES): string[] {
  return knownPaths(list, routes, MAX_FAVOURITES);
}

/** Hidden pages, minus the ones that may never be hidden. */
export function cleanHidden(list: readonly unknown[] | undefined, routes: readonly RouteDef[] = ROUTES): string[] {
  return knownPaths(list, routes, 64).filter(canHide);
}

/** Move one item of a list; out-of-range indexes return the list unchanged. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return [...list];
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export function isFavourite(nav: NavPrefs, path: string): boolean {
  return nav.favourites.includes(path);
}

/** Pin a page to the top of the sidebar (appended last), or unpin it. Pinning also un-hides it. */
export function togglePin(nav: NavPrefs, path: string, routes: readonly RouteDef[] = ROUTES): NavPrefs {
  if (!navRoute(path, routes)) return nav;
  if (nav.favourites.includes(path)) return { ...nav, favourites: nav.favourites.filter((p) => p !== path) };
  if (nav.favourites.length >= MAX_FAVOURITES) return nav;
  return { ...nav, favourites: [...nav.favourites, path], hidden: nav.hidden.filter((p) => p !== path) };
}

export function moveFavourite(nav: NavPrefs, from: number, to: number): NavPrefs {
  return { ...nav, favourites: moveItem(nav.favourites, from, to) };
}

/** Hide or show a page. The dashboard and Personalise can never be hidden; hiding also unpins. */
export function setHidden(nav: NavPrefs, path: string, hidden: boolean, routes: readonly RouteDef[] = ROUTES): NavPrefs {
  if (!hidden) return { ...nav, hidden: nav.hidden.filter((p) => p !== path) };
  if (!canHide(path) || !navRoute(path, routes) || nav.hidden.includes(path)) return nav;
  return { ...nav, hidden: [...nav.hidden, path], favourites: nav.favourites.filter((p) => p !== path) };
}

/** "Restore default" for the sidebar: no favourites, nothing hidden. The tab bar is left alone. */
export function resetSidebar(nav: NavPrefs): NavPrefs {
  return { ...nav, favourites: [], hidden: [] };
}

/**
 * The phone tab bar's pages: 2 to 4 known pages in the stored order. Unknown or duplicate paths
 * are dropped first; if fewer than two remain, the default set is used.
 */
export function resolveMobileTabs(list: readonly unknown[] | undefined, routes: readonly RouteDef[] = ROUTES): string[] {
  const tabs = knownPaths(list, routes, MAX_MOBILE_TABS);
  if (tabs.length >= MIN_MOBILE_TABS) return tabs;
  return knownPaths(DEFAULT_MOBILE_TABS, routes, MAX_MOBILE_TABS);
}

/** Add a page to the tab selection (if there is room) or remove it (if more than the minimum remain). */
export function toggleMobileTab(tabs: readonly string[], path: string): string[] {
  if (tabs.includes(path)) return tabs.length > MIN_MOBILE_TABS ? tabs.filter((p) => p !== path) : [...tabs];
  return tabs.length < MAX_MOBILE_TABS ? [...tabs, path] : [...tabs];
}

/** Store the default as an empty list, so a future change to the default reaches the user. */
export function mobileTabsForStorage(tabs: readonly string[]): string[] {
  const same = tabs.length === DEFAULT_MOBILE_TABS.length && tabs.every((p, i) => p === DEFAULT_MOBILE_TABS[i]);
  return same ? [] : [...tabs];
}

export interface SidebarModel {
  favourites: RouteDef[];
  groups: { group: RouteGroup; routes: RouteDef[] }[];
}

/**
 * What the sidebar draws outside edit mode: favourites on top (in the user's order), then the
 * usual groups without hidden or pinned pages. Empty groups are dropped.
 */
export function sidebarModel(nav: NavPrefs, routes: readonly RouteDef[] = ROUTES): SidebarModel {
  const favPaths = cleanFavourites(nav.favourites, routes);
  const hidden = new Set(cleanHidden(nav.hidden, routes));
  const byPath = new Map(navRoutes(routes).map((r) => [r.path, r] as const));
  const favourites = favPaths.map((p) => byPath.get(p)).filter((r): r is RouteDef => Boolean(r));
  const skip = new Set([...favPaths, ...hidden]);
  const groups = routesByGroup(routes)
    .map((g) => ({ group: g.group, routes: g.routes.filter((r) => !r.path.includes(":") && !skip.has(r.path)) }))
    .filter((g) => g.routes.length > 0);
  return { favourites, groups };
}
