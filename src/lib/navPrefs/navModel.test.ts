import { describe, expect, it } from "vitest";
import type { NavPrefs } from "@/lib/preferences";
import {
  DEFAULT_MOBILE_TABS,
  MAX_MOBILE_TABS,
  canHide,
  cleanFavourites,
  cleanHidden,
  mobileTabsForStorage,
  moveFavourite,
  resetSidebar,
  resolveMobileTabs,
  setHidden,
  sidebarModel,
  togglePin,
  toggleMobileTab,
} from "./navModel";

const empty: NavPrefs = { favourites: [], hidden: [], mobileTabs: [] };

describe("favourites", () => {
  it("pins in order and unpins", () => {
    let nav = togglePin(empty, "/option-chain");
    nav = togglePin(nav, "/futures");
    expect(nav.favourites).toEqual(["/option-chain", "/futures"]);
    nav = togglePin(nav, "/option-chain");
    expect(nav.favourites).toEqual(["/futures"]);
  });

  it("ignores unknown and detail routes", () => {
    expect(togglePin(empty, "/nope")).toBe(empty);
    expect(togglePin(empty, "/learn/:slug")).toBe(empty);
    expect(cleanFavourites(["/futures", "/futures", "/gone", 42])).toEqual(["/futures"]);
  });

  it("reorders, and leaves the list alone for out-of-range moves", () => {
    const nav: NavPrefs = { ...empty, favourites: ["/", "/option-chain", "/futures"] };
    expect(moveFavourite(nav, 2, 0).favourites).toEqual(["/futures", "/", "/option-chain"]);
    expect(moveFavourite(nav, 0, 1).favourites).toEqual(["/option-chain", "/", "/futures"]);
    expect(moveFavourite(nav, 0, 5).favourites).toEqual(nav.favourites);
  });

  it("shows favourites on top and takes them out of their group", () => {
    const m = sidebarModel({ ...empty, favourites: ["/futures", "/option-chain"] });
    expect(m.favourites.map((r) => r.path)).toEqual(["/futures", "/option-chain"]);
    const all = m.groups.flatMap((g) => g.routes.map((r) => r.path));
    expect(all).not.toContain("/futures");
    expect(all).toContain("/");
  });
});

describe("hidden pages", () => {
  it("hides a page, unpins it, and shows it again", () => {
    let nav = togglePin(empty, "/journal");
    nav = setHidden(nav, "/journal", true);
    expect(nav.hidden).toEqual(["/journal"]);
    expect(nav.favourites).toEqual([]);
    expect(sidebarModel(nav).groups.flatMap((g) => g.routes.map((r) => r.path))).not.toContain("/journal");
    nav = setHidden(nav, "/journal", false);
    expect(nav.hidden).toEqual([]);
  });

  it("never hides the dashboard or Personalise", () => {
    expect(canHide("/")).toBe(false);
    expect(canHide("/personalise")).toBe(false);
    expect(setHidden(empty, "/", true)).toBe(empty);
    expect(setHidden(empty, "/personalise", true)).toBe(empty);
    expect(cleanHidden(["/", "/personalise", "/journal"])).toEqual(["/journal"]);
    // A hand-edited record that hides the dashboard still shows it.
    expect(sidebarModel({ ...empty, hidden: ["/"] }).groups[0].routes[0].path).toBe("/");
  });

  it("restore default clears favourites and hidden pages but keeps the tab bar", () => {
    const nav: NavPrefs = { favourites: ["/futures"], hidden: ["/journal"], mobileTabs: ["/", "/futures"] };
    expect(resetSidebar(nav)).toEqual({ favourites: [], hidden: [], mobileTabs: ["/", "/futures"] });
  });
});

describe("phone tab bar selection", () => {
  it("defaults to Dashboard, Option chain, Futures and Strategy", () => {
    expect(resolveMobileTabs([])).toEqual([...DEFAULT_MOBILE_TABS]);
    expect(resolveMobileTabs(undefined)).toEqual([...DEFAULT_MOBILE_TABS]);
  });

  it("keeps 2 to 4 known pages in order and drops unknown paths", () => {
    expect(resolveMobileTabs(["/watchlist", "/nope", "/option-chain"])).toEqual(["/watchlist", "/option-chain"]);
    expect(resolveMobileTabs(["/a", "/b", "/", "/futures", "/journal", "/alerts", "/gex"])).toEqual(["/", "/futures", "/journal", "/alerts"]);
    expect(resolveMobileTabs(["/futures", "/futures"])).toEqual([...DEFAULT_MOBILE_TABS]);
  });

  it("falls back to the default when fewer than two remain", () => {
    expect(resolveMobileTabs(["/watchlist"])).toEqual([...DEFAULT_MOBILE_TABS]);
    expect(resolveMobileTabs(["/nope", "/learn/:slug"])).toEqual([...DEFAULT_MOBILE_TABS]);
  });

  it("adds up to four and never goes below two", () => {
    let tabs = toggleMobileTab(["/", "/futures"], "/journal");
    tabs = toggleMobileTab(tabs, "/alerts");
    expect(tabs).toHaveLength(MAX_MOBILE_TABS);
    expect(toggleMobileTab(tabs, "/gex")).toEqual(tabs);
    expect(toggleMobileTab(["/", "/futures"], "/futures")).toEqual(["/", "/futures"]);
  });

  it("stores the default as an empty list", () => {
    expect(mobileTabsForStorage([...DEFAULT_MOBILE_TABS])).toEqual([]);
    expect(mobileTabsForStorage(["/futures", "/"])).toEqual(["/futures", "/"]);
  });
});
