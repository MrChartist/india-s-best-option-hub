import { describe, expect, it } from "vitest";
import { EngineInputError, MAX_RULES, chainSymbolsFor, isServerEvaluable, parseServerRule, validateRuleSet } from "./rules.mjs";

const price = (over = {}) => ({ id: "r1", type: "price_level", symbol: "nifty", enabled: true, cooldownMin: 5, direction: "above", level: 25000, ...over });

describe("rule sync validation", () => {
  it("normalises a good rule and keeps only the fields the server reads", () => {
    const r = parseServerRule({ ...price(), note: "private", createdAt: 1, label: "  Breakout  " });
    expect(r).toEqual({ id: "r1", type: "price_level", symbol: "NIFTY", enabled: true, cooldownMin: 5, label: "Breakout", direction: "above", level: 25000 });
  });

  it("rejects bad payloads outright", () => {
    expect(() => validateRuleSet("nope")).toThrow(EngineInputError);
    expect(() => validateRuleSet(Array.from({ length: MAX_RULES + 1 }, (_, i) => price({ id: `r${i}` })))).toThrow(/at most 200/);
  });

  it("drops individual bad rules with a reason and keeps the rest", () => {
    const res = validateRuleSet([
      price(),
      price({ id: "r1" }), // duplicate
      price({ id: "bad id!" }),
      price({ id: "r3", level: -1 }),
      price({ id: "r4", type: "made_up" }),
      price({ id: "r5", symbol: "ANY" }),
      { id: "r6", type: "strike_level", symbol: "NIFTY", expiry: "28-10-2025", strike: 25000, side: "CE", field: "premium", op: "gte", value: 100 },
      null,
    ]);
    expect(res.rules.map((r) => r.id)).toEqual(["r1"]);
    expect(res.rejected).toHaveLength(7);
    expect(res.rejected.map((r) => r.reason)).toEqual(
      expect.arrayContaining(["duplicate rule id", "rule id is missing or malformed", "level must be above zero", "unknown rule type made_up", "price_level needs an underlying, not ANY", "expiry must be yyyy-mm-dd", "rule must be an object"]),
    );
  });

  it("stores browser-only types and reports them, without evaluating them", () => {
    const res = validateRuleSet([
      price(),
      { id: "f1", type: "big_opening_print", symbol: "ANY", minPremium: 1e7 },
      { id: "g1", type: "spot_cross_ref", symbol: "NIFTY", ref: "gamma_flip" },
      { id: "b1", type: "ban_entry", symbol: "ANY" },
    ]);
    expect(res.rules).toHaveLength(4);
    expect(res.evaluated).toBe(2);
    expect(res.browserOnly).toEqual(["f1", "g1"]);
    expect(isServerEvaluable(res.rules[3])).toBe(true);
  });

  it("clamps the cooldown and keeps only webhook/telegram channel overrides", () => {
    const r = parseServerRule(price({ cooldownMin: 99999, channels: { toast: false, webhook: false, telegram: true } }));
    expect(r.cooldownMin).toBe(1440);
    expect(r.channels).toEqual({ webhook: false, telegram: true });
  });

  it("lists the chain symbols enabled server rules need", () => {
    const { rules } = validateRuleSet([price(), price({ id: "r2", symbol: "SENSEX", enabled: false }), price({ id: "r3", symbol: "BANKNIFTY" }), { id: "b", type: "ban_entry", symbol: "ANY" }]);
    expect(chainSymbolsFor(rules)).toEqual(["BANKNIFTY", "NIFTY"]);
  });
});
