// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { MAX_RECENT, RECENT_KEY, __resetRecentCache, getRecent, pushRecent, recordPage, recordSymbol, sanitizeRecent, type RecentItem } from "./recent";

describe("recent pages and symbols", () => {
  beforeEach(() => {
    localStorage.clear();
    __resetRecentCache();
  });

  it("is capped at five, newest first", () => {
    let list: RecentItem[] = [];
    for (const s of ["NIFTY", "BANKNIFTY", "INFY", "TCS", "SBIN", "RELIANCE", "ITC"]) list = pushRecent(list, { kind: "symbol", symbol: s });
    expect(MAX_RECENT).toBe(5);
    expect(list).toHaveLength(5);
    expect(list.map((x) => (x.kind === "symbol" ? x.symbol : x.path))).toEqual(["ITC", "RELIANCE", "SBIN", "TCS", "INFY"]);
  });

  it("moves a repeat to the top instead of duplicating it", () => {
    recordPage("/futures");
    recordSymbol("infy");
    recordPage("/futures/");
    expect(getRecent()).toEqual([
      { kind: "page", path: "/futures" },
      { kind: "symbol", symbol: "INFY" },
    ]);
  });

  it("persists and stays capped across many visits", () => {
    for (const p of ["/", "/option-chain", "/futures", "/journal", "/alerts", "/gex", "/watchlist"]) recordPage(p);
    __resetRecentCache();
    expect(getRecent()).toHaveLength(5);
    expect(JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]")).toHaveLength(5);
  });

  it("drops unknown pages, detail routes and bad symbols", () => {
    recordPage("/no-such-page");
    recordPage("/learn/greeks");
    recordSymbol("<script>");
    expect(getRecent()).toEqual([]);
    expect(sanitizeRecent([{ kind: "page", path: "/gone" }, { kind: "symbol", symbol: "TCS" }, "junk", null])).toEqual([{ kind: "symbol", symbol: "TCS" }]);
    expect(sanitizeRecent("not a list")).toEqual([]);
  });

  it("survives corrupt storage", () => {
    localStorage.setItem(RECENT_KEY, "{oops");
    __resetRecentCache();
    expect(getRecent()).toEqual([]);
  });
});
