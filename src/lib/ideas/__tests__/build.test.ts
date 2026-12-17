import { describe, expect, it } from "vitest";
import { generateSampleChain, getExpiries, istDateString } from "@/lib/options";
import { buildIdea, buildIdeas, wrongIf, type IdeaMarket } from "../build";
import { FAMILIES, FAMILY_IDS } from "../families";
import { rankIdeas, thetaEdge } from "../rank";
import type { FamilyPick, Idea } from "../types";
import { makeRegime } from "./fixtures";

const now = new Date();
const today = istDateString(now);
const [front, back] = getExpiries("NIFTY", now, 4).map((e) => e.date).filter((d) => d > today);
const SPOT = 25000;
const market: IdeaMarket = {
  symbol: "NIFTY",
  spot: SPOT,
  now,
  r: 0.065,
  front: { expiry: front, chain: generateSampleChain({ symbol: "NIFTY", spot: SPOT, expiry: front, seed: 1 }).chain },
  back: { expiry: back, chain: generateSampleChain({ symbol: "NIFTY", spot: SPOT, expiry: back, seed: 2 }).chain },
  lotSize: 65,
  strikeStep: 50,
};
const regime = makeRegime({ iv: "high", trend: "range" });
const pick = (family: FamilyPick["family"], fit = 0.7): FamilyPick => ({ family, fit, ruleId: "test", why: "because", notes: [] });

describe("buildIdea on a chain", () => {
  it.each(FAMILY_IDS)("builds %s with real quotes and finite metrics", (family) => {
    const out = buildIdea(pick(family), market, regime);
    if (!out.ok) throw new Error(out.reason);
    const i = out.idea;
    expect(i.legs.length).toBeGreaterThan(0);
    for (const l of i.legs) expect(l.premium).toBeGreaterThan(0);
    expect(i.pop).toBeGreaterThan(0);
    expect(i.pop).toBeLessThan(1);
    expect(i.margin).toBeGreaterThan(0);
    expect(Number.isFinite(i.thetaPerDay)).toBe(true);
    expect(i.payoff.length).toBeGreaterThan(10);
    expect(i.label.startsWith(FAMILIES[family].label)).toBe(true);
    expect(i.definedRisk).toBe(FAMILIES[family].definedRisk);
    if (FAMILIES[family].definedRisk) expect(Number.isFinite(i.maxLoss)).toBe(true);
    expect(i.wrong).toMatch(/^Wrong if NIFTY/);
  });

  it("refuses a calendar without the next expiry", () => {
    const out = buildIdea(pick("call_calendar"), { ...market, back: null }, regime);
    expect(out).toEqual({ ok: false, family: "call_calendar", reason: "Call calendar needs the next expiry's chain, which is not available." });
  });

  it("refuses legs without a market quote instead of pricing them off the model", () => {
    const thin = market.front.chain.map((row) => ({ ...row, ce: { ...row.ce, ltp: 0, bidPrice: 0, askPrice: 0 } }));
    const out = buildIdea(pick("bull_call_spread"), { ...market, front: { ...market.front, chain: thin } }, regime);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toMatch(/No market quote/);
  });

  it("collects build failures with reasons", () => {
    const { ideas, failed } = buildIdeas([pick("iron_condor"), pick("call_calendar")], { ...market, back: null }, regime);
    expect(ideas.map((i) => i.family)).toEqual(["iron_condor"]);
    expect(failed.map((f) => f.family)).toEqual(["call_calendar"]);
  });
});

describe("wrongIf", () => {
  it("names the levels that break each bias", () => {
    expect(wrongIf(FAMILIES.bull_put_spread, [24600], regime)).toBe("Wrong if NIFTY is below 24,600 (breakeven) at expiry, or it closes below the 20-day low of 24,250.");
    expect(wrongIf(FAMILIES.bear_call_spread, [25400], regime)).toMatch(/above 25,400 \(breakeven\).*20-day high of 25,750/);
    expect(wrongIf(FAMILIES.iron_condor, [24500, 25500], regime)).toMatch(/outside 24,500–25,500 \(breakevens\), or breaks the 20-day range/);
    expect(wrongIf(FAMILIES.long_straddle, [24500, 25500], regime)).toMatch(/stays inside 24,500–25,500.*IV crush/);
    expect(wrongIf(FAMILIES.call_calendar, [], regime)).toMatch(/outside 24,600–25,400 \(1σ\)/);
  });
});

describe("rankIdeas", () => {
  const base: Idea = {
    id: "a",
    family: "iron_condor",
    name: "Iron condor",
    label: "Iron condor",
    why: "",
    notes: [],
    wrong: "",
    legs: [],
    expiry: front,
    maxProfit: 5000,
    maxLoss: -10000,
    unlimitedProfit: false,
    unlimitedLoss: false,
    maxIsEstimate: false,
    breakevens: [],
    pop: 0.6,
    margin: 50000,
    thetaPerDay: 300,
    rewardRisk: 0.5,
    returnOnMargin: 0.1,
    netPremium: 5000,
    definedRisk: true,
    fit: 0.7,
    payoff: [],
  };

  it("ranks by the optimizer's utility plus fit, best first", () => {
    const strong = { ...base, id: "strong", pop: 0.75, returnOnMargin: 0.2, fit: 0.9 };
    const weak = { ...base, id: "weak", pop: 0.35, returnOnMargin: 0.05, fit: 0.5 };
    const mid = { ...base, id: "mid" };
    const { ranked } = rankIdeas([weak, mid, strong]);
    expect(ranked.map((r) => r.id)).toEqual(["strong", "mid", "weak"]);
    expect(ranked.map((r) => r.rank)).toEqual([1, 2, 3]);
    expect(ranked[0].score).toBeGreaterThan(ranked[1].score);
  });

  it("lets a better regime fit outrank a slightly better payoff", () => {
    const fits = { ...base, id: "fits", fit: 0.9, pop: 0.55 };
    const payoff = { ...base, id: "payoff", fit: 0.4, pop: 0.6 };
    expect(rankIdeas([payoff, fits]).ranked[0].id).toBe("fits");
  });

  it("sets aside ideas over the max margin and keeps the top five", () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ ...base, id: `i${i}`, margin: 40000 + i * 20000 }));
    const { ranked, overBudget } = rankIdeas(many, { maxMargin: 100000 });
    expect(overBudget.map((i) => i.id)).toEqual(["i4", "i5", "i6", "i7"]);
    expect(ranked).toHaveLength(4);
    expect(rankIdeas(many).ranked).toHaveLength(5);
  });

  it("is deterministic on ties", () => {
    const a = rankIdeas([{ ...base, id: "b" }, { ...base, id: "a" }]).ranked.map((r) => r.id);
    expect(a).toEqual(["a", "b"]);
  });

  it("scores theta against the worst case", () => {
    expect(thetaEdge({ thetaPerDay: 250, maxLoss: -10000, margin: 1 })).toBeCloseTo(0.5, 6);
    expect(thetaEdge({ thetaPerDay: -5000, maxLoss: -10000, margin: 1 })).toBe(-1);
    expect(thetaEdge({ thetaPerDay: Number.NaN, maxLoss: -1, margin: 1 })).toBe(0);
  });

  it("ranks real ideas built on the chain", () => {
    const { ideas } = buildIdeas(FAMILY_IDS.map((f) => pick(f)), market, regime);
    const { ranked } = rankIdeas(ideas);
    expect(ranked).toHaveLength(5);
    for (const r of ranked) expect(Number.isFinite(r.score)).toBe(true);
  });
});
