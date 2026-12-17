// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { generateSampleChain, getExpiries, istDateString } from "@/lib/options";
import { parseLegsParam } from "@/lib/strategy/state";
import { loadPins, PINS_KEY } from "@/lib/strategyLab/compare";
import { buildIdea } from "../build";
import { builderUrl, pinIdeaToCompare } from "../share";
import { __resetIdeasSettingsCache, DEFAULT_IDEAS_SETTINGS, getIdeasSettings, IDEAS_STORAGE_KEY, sanitizeIdeasSettings, setIdeasSettings } from "../store";
import { makeRegime } from "./fixtures";

const now = new Date();
const today = istDateString(now);
const expiry = getExpiries("NIFTY", now, 3).map((e) => e.date).find((d) => d > today)!;
const chain = generateSampleChain({ symbol: "NIFTY", spot: 25000, expiry, seed: 1 }).chain;

function ideaLegs() {
  const out = buildIdea({ family: "iron_condor", fit: 0.8, ruleId: "t", why: "", notes: [] }, { symbol: "NIFTY", spot: 25000, now, r: 0.065, front: { expiry, chain }, back: null, lotSize: 65, strikeStep: 50 }, makeRegime());
  if (!out.ok) throw new Error(out.reason);
  return out.idea.legs;
}

describe("Open in Strategy builder", () => {
  it("round-trips the legs through the builder's ?legs= parser", () => {
    const legs = ideaLegs();
    const url = builderUrl(legs);
    expect(url.startsWith("/strategy-builder?legs=")).toBe(true);
    expect(new URL(builderUrl(legs, "Iron condor"), "https://x.in").searchParams.get("from")).toBe("ideas");
    expect(new URL(builderUrl(legs, "Iron condor"), "https://x.in").searchParams.get("name")).toBe("Iron condor");
    const param = new URL(url, "https://x.in").searchParams.get("legs");
    const back = parseLegsParam(param, () => 65);
    expect(back).toHaveLength(legs.length);
    back.forEach((b, i) => {
      expect(b.symbol).toBe("NIFTY");
      expect(b.type).toBe(legs[i].type);
      expect(b.side).toBe(legs[i].side);
      expect(b.strike).toBe(legs[i].strike);
      expect(b.expiry).toBe(legs[i].expiry);
      expect(b.lots).toBe(legs[i].lots);
      expect(b.premium).toBeCloseTo(legs[i].premium, 2);
      expect(b.iv).toBeCloseTo(legs[i].iv!, 4);
      expect(b.manual).toBe(true);
    });
  });
});

describe("Add to compare", () => {
  beforeEach(() => window.localStorage.removeItem(PINS_KEY));
  it("pins the idea in the builder's compare store", () => {
    pinIdeaToCompare({ name: "Iron condor", symbol: "NIFTY", legs: ideaLegs() });
    const pins = loadPins();
    expect(pins).toHaveLength(1);
    expect(pins[0].name).toBe("Iron condor");
    expect(pins[0].symbol).toBe("NIFTY");
    expect(pins[0].origin).toBe("ideas");
  });

  it("keeps older stored pins (template, saved, current) valid alongside the new Ideas origin", () => {
    const old = [
      { id: "a", name: "Old template", symbol: "NIFTY", origin: "template", share: "x", key: "x", pinnedAt: 1 },
      { id: "b", name: "Old saved", symbol: "NIFTY", origin: "saved", share: "y", key: "y", pinnedAt: 2 },
      { id: "c", name: "Bad origin", symbol: "NIFTY", origin: "elsewhere", share: "z", key: "z", pinnedAt: 3 },
    ];
    window.localStorage.setItem(PINS_KEY, JSON.stringify(old));
    expect(loadPins().map((p) => p.origin)).toEqual(["template", "saved"]);
    pinIdeaToCompare({ name: "Iron condor", symbol: "NIFTY", legs: ideaLegs() });
    expect(loadPins().map((p) => p.origin)).toEqual(["template", "saved", "ideas"]);
  });
});

describe("ideas settings store", () => {
  beforeEach(() => {
    window.localStorage.removeItem(IDEAS_STORAGE_KEY);
    __resetIdeasSettingsCache();
  });

  it("repairs bad stored values", () => {
    expect(sanitizeIdeasSettings(null)).toEqual(DEFAULT_IDEAS_SETTINGS);
    expect(sanitizeIdeasSettings({ symbol: "nifty", expiry: "2026-12-23", definedRiskOnly: false, maxMargin: 100000 })).toEqual({
      symbol: "NIFTY",
      expiry: "2026-12-23",
      definedRiskOnly: false,
      maxMargin: 100000,
    });
    expect(sanitizeIdeasSettings({ symbol: "<script>", expiry: "soon", definedRiskOnly: "yes", maxMargin: -5 })).toEqual(DEFAULT_IDEAS_SETTINGS);
    expect(sanitizeIdeasSettings({ maxMargin: Number.POSITIVE_INFINITY }).maxMargin).toBeNull();
  });

  it("persists and reloads", () => {
    setIdeasSettings({ symbol: "BANKNIFTY", maxMargin: 200000 });
    __resetIdeasSettingsCache();
    expect(getIdeasSettings()).toMatchObject({ symbol: "BANKNIFTY", maxMargin: 200000, definedRiskOnly: true });
  });

  it("survives corrupt JSON", () => {
    window.localStorage.setItem(IDEAS_STORAGE_KEY, "{not json");
    expect(getIdeasSettings()).toEqual(DEFAULT_IDEAS_SETTINGS);
  });
});
