import { describe, expect, it } from "vitest";
import { routesByGroup } from "@/lib/routes";
import { STATIC_FNO_STOCKS } from "@/lib/screener/universe";
import { CUSTOMISE_IDS, customiseEntries, rankEntries, scoreEntry, type PaletteEntry } from "../commandPaletteSearch";

const entries: PaletteEntry[] = [
  ...routesByGroup().flatMap(({ group, routes }) =>
    routes.map((r) => ({ id: r.path, kind: "route" as const, label: r.navLabel, alt: r.title, keywords: r.keywords, path: r.path, group })),
  ),
  ...["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY"].map((s) => ({
    id: `i:${s}`,
    kind: "index" as const,
    label: s,
    keywords: ["index"],
    path: `/option-chain?symbol=${s}`,
    group: "Index",
  })),
  ...STATIC_FNO_STOCKS.map((s) => ({ id: `s:${s}`, kind: "stock" as const, label: s, keywords: [], path: `/option-chain?symbol=${s}`, group: "Stock" })),
];

const top = (q: string) => rankEntries(entries, q)[0]?.entry.path;

describe("command palette ranking", () => {
  it.each([
    ["gex", "/gex"],
    ["gamma", "/gex"],
    ["reliance", "/option-chain?symbol=RELIANCE"],
    ["RELIANCE", "/option-chain?symbol=RELIANCE"],
    ["banknifty", "/option-chain?symbol=BANKNIFTY"],
    ["pcr", "/max-pain-pcr"],
    ["max pain", "/max-pain-pcr"],
    ["iv", "/volatility"],
    ["charges", "/calculators"],
    ["nism", "/learn"],
    ["fii", "/participants"],
    ["option chain", "/option-chain"],
    ["oc", "/option-chain"],
  ])("'%s' opens %s", (q, path) => {
    expect(top(q)).toBe(path);
  });

  it("ranks a command matching inside a word above a ticker that merely contains the query", () => {
    const withCommands = [...entries, ...customiseEntries({ pageLabel: "Option chain", pinned: true, hideable: true, isDark: false, compact: false })];
    const ranked = rankEntries(withCommands, "pin").map((r) => r.entry);
    const unpin = ranked.findIndex((e) => e.id === CUSTOMISE_IDS.unpin);
    const lupin = ranked.findIndex((e) => e.label === "LUPIN");
    expect(unpin).toBeGreaterThanOrEqual(0);
    expect(lupin).toBeGreaterThanOrEqual(0);
    expect(unpin).toBeLessThan(lupin);
  });

  it("ranks exact and prefix command matches above fuzzy symbol matches", () => {
    const withCommands = [...entries, ...customiseEntries({ pageLabel: "Option chain", pinned: false, hideable: true, isDark: false, compact: false })];
    for (const q of ["pin", "hide", "theme", "density"]) {
      const ranked = rankEntries(withCommands, q);
      const firstSymbol = ranked.findIndex((r) => r.entry.kind === "stock" || r.entry.kind === "index");
      const firstAction = ranked.findIndex((r) => r.entry.kind === "action");
      expect(firstAction).toBeGreaterThanOrEqual(0);
      if (firstSymbol >= 0) expect(firstAction).toBeLessThan(firstSymbol);
    }
  });

  it("drops loose subsequence matches", () => {
    const events = entries.find((e) => e.path === "/events")!;
    expect(scoreEntry(events, "gex")).toBe(0);
    expect(scoreEntry(events, "nism")).toBe(0);
  });

  it("returns nothing for an empty query", () => {
    expect(rankEntries(entries, "  ")).toEqual([]);
  });
});

describe("customise commands", () => {
  const base = { pageLabel: "Futures & rollover", pinned: false, hideable: true, isDark: false, compact: false };
  const labels = (ctx: Parameters<typeof customiseEntries>[0]) => customiseEntries(ctx).map((e) => e.label);

  it("offers pin and hide for the current page, plus the global commands", () => {
    expect(labels(base)).toEqual(["Pin current page", "Hide current page", "Open Personalise", "Switch theme", "Toggle compact density"]);
  });

  it("offers unpin for a pinned page and no hide for the dashboard", () => {
    expect(labels({ ...base, pinned: true, hideable: false })).toEqual(["Unpin current page", "Open Personalise", "Switch theme", "Toggle compact density"]);
  });

  it("has no page commands off the sidebar's pages, and is searchable", () => {
    expect(labels({ ...base, pageLabel: null })).toEqual(["Open Personalise", "Switch theme", "Toggle compact density"]);
    expect(rankEntries(customiseEntries(base), "density")[0].entry.id).toBe(CUSTOMISE_IDS.density);
    expect(rankEntries(customiseEntries(base), "pin")[0].entry.id).toBe(CUSTOMISE_IDS.pin);
  });
});
