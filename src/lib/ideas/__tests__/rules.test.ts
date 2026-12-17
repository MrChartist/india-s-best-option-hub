import { describe, expect, it } from "vitest";
import { evaluateRules, RULES } from "../rules";
import type { FamilyId, IvLevel, TrendDir } from "../types";
import { HOLIDAY, makeRegime, RBI } from "./fixtures";

const families = (r: ReturnType<typeof evaluateRules>) => r.picks.map((p) => p.family);
const fired = (r: ReturnType<typeof evaluateRules>) => r.fired.map((f) => f.ruleId).sort();

describe("rules engine: every regime combination", () => {
  // Expected rule ids and the families that must be proposed (undefined-risk families allowed).
  const table: Array<{ iv: IvLevel; trend: TrendDir; event: boolean; rules: string[]; must: FamilyId[]; mustNot?: FamilyId[] }> = [
    { iv: "high", trend: "range", event: false, rules: ["range-defined", "rich-iv-range"], must: ["iron_condor", "short_strangle", "iron_fly"] },
    { iv: "high", trend: "range", event: true, rules: ["range-defined", "rich-iv-range"], must: ["iron_condor", "short_strangle"] },
    { iv: "high", trend: "up", event: false, rules: ["uptrend"], must: ["bull_put_spread", "bull_call_spread"], mustNot: ["iron_condor"] },
    { iv: "high", trend: "down", event: false, rules: ["downtrend"], must: ["bear_call_spread", "bear_put_spread"] },
    { iv: "normal", trend: "range", event: false, rules: ["normal-iv-range", "range-defined"], must: ["iron_condor", "iron_fly", "call_calendar"], mustNot: ["short_strangle"] },
    { iv: "normal", trend: "up", event: false, rules: ["uptrend"], must: ["bull_call_spread", "bull_put_spread"] },
    { iv: "normal", trend: "down", event: true, rules: ["downtrend"], must: ["bear_put_spread", "bear_call_spread"] },
    { iv: "low", trend: "range", event: true, rules: ["cheap-iv-event"], must: ["long_straddle", "call_calendar", "long_strangle"], mustNot: ["iron_condor"] },
    { iv: "low", trend: "range", event: false, rules: ["cheap-iv-quiet"], must: ["call_calendar"], mustNot: ["long_straddle", "iron_condor"] },
    { iv: "low", trend: "up", event: true, rules: ["cheap-iv-event", "uptrend"], must: ["long_straddle", "bull_call_spread"] },
    { iv: "low", trend: "down", event: false, rules: ["downtrend"], must: ["bear_put_spread"] },
  ];

  it.each(table)("$iv IV · $trend · event $event", ({ iv, trend, event, rules, must, mustNot }) => {
    const out = evaluateRules(makeRegime({ iv, trend, events: event ? [RBI] : [] }));
    expect(fired(out)).toEqual([...rules].sort());
    for (const f of must) expect(families(out)).toContain(f);
    for (const f of mustNot ?? []) expect(families(out)).not.toContain(f);
    expect(out.skipped).toEqual([]);
  });

  it("orders debit vs credit spreads by IV level", () => {
    const fitOf = (iv: IvLevel, f: FamilyId) => evaluateRules(makeRegime({ iv, trend: "up" })).picks.find((p) => p.family === f)!.fit;
    expect(fitOf("high", "bull_put_spread")).toBeGreaterThan(fitOf("high", "bull_call_spread"));
    expect(fitOf("low", "bull_call_spread")).toBeGreaterThan(fitOf("low", "bull_put_spread"));
  });

  it("cites the signals in every reason", () => {
    const out = evaluateRules(makeRegime({ iv: "high", trend: "range" }));
    const ic = out.picks.find((p) => p.family === "iron_condor")!;
    expect(ic.ruleId).toBe("rich-iv-range");
    expect(ic.why).toMatch(/IV rank 75/);
    expect(ic.why).toMatch(/range-bound \(20-day \+0\.2%/);
    const ev = evaluateRules(makeRegime({ iv: "low", trend: "range", events: [RBI] }));
    expect(ev.picks.find((p) => p.family === "long_straddle")!.why).toMatch(/RBI policy decision on/);
  });

  it("does not treat a holiday as an IV catalyst", () => {
    const out = evaluateRules(makeRegime({ iv: "low", trend: "range", events: [HOLIDAY] }));
    expect(fired(out)).toEqual(["cheap-iv-quiet"]);
  });
});

describe("rules engine: missing inputs", () => {
  it("skips every IV rule, says why, and still runs trend-only rules", () => {
    const out = evaluateRules(makeRegime({ iv: null, trend: "up" }));
    const skippedIds = out.skipped.map((s) => s.ruleId).sort();
    expect(skippedIds).toEqual(["cheap-iv-event", "cheap-iv-quiet", "normal-iv-range", "rich-iv-range"]);
    for (const s of out.skipped) expect(s.reason).toMatch(/^IV rank unavailable: IV rank needs at least 20 days/);
    expect(fired(out)).toEqual(["uptrend"]);
    expect(out.picks.find((p) => p.family === "bull_call_spread")!.why).toMatch(/IV rank is unavailable/);
  });

  it("skips trend rules without closes", () => {
    const out = evaluateRules(makeRegime({ iv: "high", trend: null }));
    expect(out.picks).toEqual([]);
    expect(out.skipped.map((s) => s.ruleId)).toEqual(expect.arrayContaining(["uptrend", "downtrend", "range-defined", "rich-iv-range"]));
    expect(out.skipped.every((s) => /^(Trend|IV rank|Events calendar) unavailable/.test(s.reason ?? ""))).toBe(true);
  });

  it("skips event rules when the calendar is unavailable", () => {
    const out = evaluateRules(makeRegime({ iv: "low", trend: "range", events: null }));
    expect(out.skipped.map((s) => s.ruleId)).toEqual(["cheap-iv-event", "cheap-iv-quiet"]);
    expect(out.skipped[0].reason).toMatch(/^Events calendar unavailable/);
  });

  it("returns nothing (and no throw) with no signals at all", () => {
    const out = evaluateRules(makeRegime({ iv: null, trend: null, events: null, pcr: null, dte: null, emMultiple: null }));
    expect(out.picks).toEqual([]);
    expect(out.fired).toEqual([]);
    expect(out.skipped).toHaveLength(RULES.length);
  });
});

describe("rules engine: modifiers and risk preference", () => {
  it("lowers short-premium fit and adds a note when an event is before expiry", () => {
    const calm = evaluateRules(makeRegime({ iv: "high", trend: "range" })).picks.find((p) => p.family === "short_strangle")!;
    const ev = evaluateRules(makeRegime({ iv: "high", trend: "range", events: [RBI] })).picks.find((p) => p.family === "short_strangle")!;
    expect(ev.fit).toBeLessThan(calm.fit);
    expect(ev.notes.join(" ")).toMatch(/gap risk/);
  });

  it("warns on expiry day", () => {
    const out = evaluateRules(makeRegime({ iv: "high", trend: "range", dte: 0 }));
    expect(out.picks[0].notes.join(" ")).toMatch(/Expiry is today/);
  });

  it("tilts towards the PCR side", () => {
    const base = evaluateRules(makeRegime({ trend: "up", pcr: 1 })).picks.find((p) => p.family === "bull_put_spread")!;
    const put = evaluateRules(makeRegime({ trend: "up", pcr: 1.4 })).picks.find((p) => p.family === "bull_put_spread")!;
    expect(put.fit).toBeCloseTo(base.fit + 0.05, 6);
    expect(put.notes.join(" ")).toMatch(/PCR 1\.40/);
  });

  it("drops undefined-risk families with definedRiskOnly and says why", () => {
    const out = evaluateRules(makeRegime({ iv: "high", trend: "range" }), { definedRiskOnly: true });
    expect(families(out)).not.toContain("short_strangle");
    expect(out.filtered).toEqual([{ family: "short_strangle", reason: "Short strangle has unlimited risk." }]);
  });

  it("keeps fits within 0..1 and sorts by fit", () => {
    const out = evaluateRules(makeRegime({ iv: "low", trend: "up", events: [RBI], pcr: 1.4 }));
    for (const p of out.picks) expect(p.fit).toBeGreaterThanOrEqual(0);
    for (const p of out.picks) expect(p.fit).toBeLessThanOrEqual(1);
    const fits = out.picks.map((p) => p.fit);
    expect(fits).toEqual([...fits].sort((a, b) => b - a));
  });
});
