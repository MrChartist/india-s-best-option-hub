import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_WATCH_VIEW, WATCHLIST_VIEW_KEY, readWatchView, sanitizeWatchView, toggleWatchColumn, writeWatchView } from "./prefs";

describe("watchlist view preferences", () => {
  beforeEach(() => localStorage.clear());

  it("defaults to every column, your order and comfortable rows", () => {
    expect(readWatchView()).toEqual(DEFAULT_WATCH_VIEW);
  });

  it("persists columns, sort and density", () => {
    const v = { ...toggleWatchColumn(DEFAULT_WATCH_VIEW, "trend", false), sort: { key: "changePercent" as const, dir: "asc" as const }, density: "compact" as const };
    writeWatchView(v);
    expect(readWatchView()).toEqual({ columns: ["range", "volume", "oi"], sort: { key: "changePercent", dir: "asc" }, density: "compact" });
    expect(toggleWatchColumn(v, "trend", true).columns).toEqual(["trend", "range", "volume", "oi"]);
  });

  it("repairs bad stored values field by field", () => {
    localStorage.setItem(WATCHLIST_VIEW_KEY, JSON.stringify({ columns: ["oi", "bogus"], sort: { key: "nope", dir: "sideways" }, density: 3 }));
    expect(readWatchView()).toEqual({ columns: ["oi"], sort: { key: null, dir: "desc" }, density: "comfortable" });
    localStorage.setItem(WATCHLIST_VIEW_KEY, "{");
    expect(readWatchView()).toEqual(DEFAULT_WATCH_VIEW);
    expect(sanitizeWatchView([])).toEqual(DEFAULT_WATCH_VIEW);
  });
});
