import { afterEach, describe, expect, it, vi } from "vitest";
import {
  editDistance,
  hasPage,
  missingPages,
  pageLoader,
  findRoute,
  LEGACY_REDIRECTS,
  matchPath,
  normalizePathname,
  ROUTE_GROUPS,
  ROUTES,
  routeForShortcut,
  routeTitle,
  prefetchRoute,
  resetPrefetchedRoutes,
  idlePrefetchAllowed,
  routesByGroup,
  staticPaths,
  suggestRoutes,
  type RouteDef,
} from "./routes";

describe("ROUTES registry", () => {
  it("has unique paths, nav labels and shortcuts", () => {
    const paths = ROUTES.map((r) => r.path);
    expect(new Set(paths).size).toBe(paths.length);
    const shortcuts = ROUTES.map((r) => r.shortcut).filter(Boolean);
    expect(new Set(shortcuts).size).toBe(shortcuts.length);
    const labels = ROUTES.filter((r) => !r.hidden).map((r) => r.navLabel);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("covers every existing and planned page", () => {
    const expected = [
      "/", "/option-chain", "/oi-analysis", "/watchlist", "/strategy-builder", "/position-tracker", "/broker-settings",
      "/optimizer", "/ideas", "/volatility", "/gex", "/max-pain-pcr", "/flow", "/screener", "/participants", "/expiry-day",
      "/calculators", "/paper-trading", "/learn", "/learn/:slug",
      "/straddles", "/contract/:symbol/:expiry/:strike/:type", "/futures", "/backtest", "/journal", "/alerts", "/events",
      "/ecosystem",
      "/one-cliq", "/orders", "/personalise",
    ];
    expect(ROUTES.map((r) => r.path).sort()).toEqual([...expected].sort());
  });

  it("uses only known groups, PascalCase icons and g-letter shortcuts", () => {
    for (const r of ROUTES) {
      expect(ROUTE_GROUPS).toContain(r.group);
      expect(r.icon).toMatch(/^[A-Z][A-Za-z0-9]+$/);
      if (r.shortcut) expect(r.shortcut).toMatch(/^g [a-z]$/);
      expect(typeof r.lazy).toBe("function");
      expect(r.keywords.length).toBeGreaterThan(0);
    }
  });

  it("binds the documented g-sequences", () => {
    const map = Object.fromEntries(ROUTES.filter((r) => r.shortcut).map((r) => [r.shortcut, r.path]));
    expect(map).toEqual({
      "g d": "/",
      "g c": "/option-chain",
      "g o": "/oi-analysis",
      "g s": "/strategy-builder",
      "g v": "/volatility",
      "g x": "/gex",
      "g f": "/flow",
      "g t": "/one-cliq",
      "g p": "/position-tracker",
      "g l": "/learn",
    });
  });

  it("points every legacy redirect at a real static route", () => {
    const statics = new Set(staticPaths());
    for (const target of Object.values(LEGACY_REDIRECTS)) expect(statics.has(target)).toBe(true);
  });
});

describe("path helpers", () => {
  it("normalises pathnames", () => {
    expect(normalizePathname("")).toBe("/");
    expect(normalizePathname("/")).toBe("/");
    expect(normalizePathname("/Option-Chain/")).toBe("/option-chain");
    expect(normalizePathname("option-chain?x=1#y")).toBe("/option-chain");
  });

  it("matches params", () => {
    expect(matchPath("/learn/:slug", "/learn/what-is-delta")).toEqual({ slug: "what-is-delta" });
    expect(matchPath("/learn/:slug", "/learn")).toBeNull();
    expect(matchPath("/", "/")).toEqual({});
    expect(matchPath("/gex", "/gexx")).toBeNull();
  });

  it("finds routes and titles", () => {
    expect(findRoute("/learn")?.path).toBe("/learn");
    expect(findRoute("/learn/iv-crush")?.path).toBe("/learn/:slug");
    expect(routeTitle("/option-chain/")).toBe("Option chain");
    expect(routeTitle("/")).toBe("Dashboard");
    expect(routeTitle("/does-not-exist")).toBe("Page not found");
  });

  it("groups visible routes in order and hides detail routes", () => {
    const groups = routesByGroup();
    expect(groups.map((g) => g.group)).toEqual(ROUTE_GROUPS.filter((g) => groups.some((x) => x.group === g)));
    expect(groups.flatMap((g) => g.routes).some((r) => r.path.includes(":"))).toBe(false);
  });

  it("resolves shortcuts case-insensitively", () => {
    expect(routeForShortcut("c")?.path).toBe("/option-chain");
    expect(routeForShortcut("C")?.path).toBe("/option-chain");
    expect(routeForShortcut("z")).toBeUndefined();
  });
});

describe("suggestions", () => {
  it("computes edit distance", () => {
    expect(editDistance("", "abc")).toBe(3);
    expect(editDistance("kitten", "sitting")).toBe(3);
    expect(editDistance("gex", "gex")).toBe(0);
  });

  it.each([
    ["/optionchain", "/option-chain"],
    ["/option-chian", "/option-chain"],
    ["/strategy", "/strategy-builder"],
    ["/greeks", "/option-chain"],
    ["/volatilty", "/volatility"],
    ["/calculator", "/calculators"],
    ["/paper-trade", "/paper-trading"],
    ["/fii", "/participants"],
    ["/maxpain", "/max-pain-pcr"],
    ["/watch-list", "/watchlist"],
  ])("suggests %s → %s first", (input, expected) => {
    expect(suggestRoutes(input)[0]?.path).toBe(expected);
  });

  it("returns nothing for nonsense and respects the limit", () => {
    expect(suggestRoutes("/qqqqzzzzxxxx")).toEqual([]);
    expect(suggestRoutes("/option", { limit: 1 })).toHaveLength(1);
  });

  it.each(["/this-page-does-not-exist", "/foo/bar", "/test", "/api/v1/users", "/random-stuff", "/login", "/charts"])(
    "suggests nothing for %s rather than an unrelated page",
    (input) => {
      expect(suggestRoutes(input)).toEqual([]);
    },
  );

  it.each([
    ["/strategies", "/strategy-builder"],
    ["/positions", "/position-tracker"],
    ["/journel", "/journal"],
    ["/learn/abc", "/learn"],
    ["/optionchain/nifty", "/option-chain"],
  ])("still finds %s → %s with stop words and extra segments", (input, expected) => {
    expect(suggestRoutes(input)[0]?.path).toBe(expected);
  });

  it("drops weak secondary matches that share only one word with a multi-word path", () => {
    expect(suggestRoutes("/option-chian").map((r) => r.path)).toEqual(["/option-chain"]);
  });

  it("never suggests hidden routes", () => {
    expect(suggestRoutes("/lesson").some((r) => r.hidden)).toBe(false);
  });
});

describe("page loaders", () => {
  it("finds the pages that exist today", () => {
    for (const name of ["Index", "OptionChain", "OIAnalysis", "Watchlist", "StrategyBuilder", "PositionTracker", "BrokerSettings", "NotFound"]) {
      expect(hasPage(name)).toBe(true);
    }
  });

  it("names a page file for every route", () => {
    for (const r of ROUTES) expect(r.page).toMatch(/^[A-Z][A-Za-z0-9]+$/);
  });

  it("rejects with a clear message for a missing page", async () => {
    expect(hasPage("DefinitelyNotAPage")).toBe(false);
    await expect(pageLoader("DefinitelyNotAPage")()).rejects.toThrow("src/pages/DefinitelyNotAPage.tsx is missing");
  });

  it("reports missing pages against a custom list", () => {
    const fake = { ...ROUTES[0], page: "DefinitelyNotAPage" };
    expect(missingPages([ROUTES[0], fake])).toEqual([fake]);
  });
});

describe("label case", () => {
  // Sentence case for titles and sidebar labels: only the first word, acronyms (OI, PCR, F&O, API,
  // FII / DII, NISM…), product names (1Cliq) and proper nouns (Mr. Chartist) start with a capital.
  const ALLOWED = new Set(["Mr.", "Chartist", "1Cliq", "(NISMExams)"]);
  const isAcronym = (w: string) => /^[A-Z0-9&/().-]+$/.test(w) && /[A-Z]/.test(w);
  it.each(ROUTES.flatMap((r) => [r.title, r.navLabel]))("%s is sentence case", (label) => {
    const rest = label.split(/\s+/).slice(1);
    const offenders = rest.filter((w) => /^[A-Z]/.test(w) && !isAcronym(w) && !ALLOWED.has(w));
    expect(offenders).toEqual([]);
  });

  it("matches the page headings", () => {
    expect(routeTitle("/expiry-day")).toBe("Expiry day");
    expect(routeTitle("/max-pain-pcr")).toBe("Max pain & PCR");
    expect(routeTitle("/screener")).toBe("F&O screener");
    expect(routeTitle("/flow")).toBe("Options flow");
    expect(routeTitle("/events")).toBe("Events calendar");
    expect(routeTitle("/participants")).toBe("FII / DII positioning");
  });
});

describe("prefetching", () => {
  afterEach(() => resetPrefetchedRoutes());

  const fakeRoutes = (lazy: RouteDef["lazy"]): RouteDef[] => [{ ...ROUTES[0], path: "/x/:id", page: "X", lazy }];

  it("loads a page chunk once, whatever the path parameters", async () => {
    const lazy = vi.fn(() => Promise.resolve({ default: () => null }));
    const routes = fakeRoutes(lazy);
    prefetchRoute("/x/1", routes);
    prefetchRoute("/x/2", routes);
    prefetchRoute("/nowhere", routes);
    expect(lazy).toHaveBeenCalledTimes(1);
  });

  it("forgets a failed prefetch so a later one retries", async () => {
    const lazy = vi.fn(() => Promise.reject(new Error("offline")));
    const routes = fakeRoutes(lazy);
    prefetchRoute("/x/1", routes);
    await Promise.resolve();
    await Promise.resolve();
    prefetchRoute("/x/1", routes);
    expect(lazy).toHaveBeenCalledTimes(2);
  });

  it("skips idle prefetching with Data Saver or on slow links", () => {
    expect(idlePrefetchAllowed(undefined)).toBe(true);
    expect(idlePrefetchAllowed({ effectiveType: "4g" })).toBe(true);
    expect(idlePrefetchAllowed({ effectiveType: "4g", saveData: true })).toBe(false);
    expect(idlePrefetchAllowed({ effectiveType: "3g" })).toBe(false);
    expect(idlePrefetchAllowed({ effectiveType: "slow-2g" })).toBe(false);
  });
});
