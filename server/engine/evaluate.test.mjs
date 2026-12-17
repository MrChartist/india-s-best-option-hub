import { describe, expect, it } from "vitest";
import { evaluateServerRules } from "./evaluate.mjs";
import { marketFromChain } from "./market.mjs";
import { validateRuleSet } from "./rules.mjs";
// The browser engine, to prove both fire on the same readings (shared primitives).
import { evaluateRules } from "../../src/lib/alerts/evaluate.ts";

const T0 = Date.parse("2026-12-17T05:00:00Z"); // 10:30 IST
const leg = (ltp, oi, oiChange = 0, iv = 14) => ({ ltp, oi, oiChange, iv, bidPrice: ltp - 0.5, askPrice: ltp + 0.5 });
const chain = (ceAt25000 = 100) => [
  { strikePrice: 24900, ce: leg(160, 1000), pe: leg(60, 5000) },
  { strikePrice: 25000, ce: leg(ceAt25000, 3000), pe: leg(95, 4000) },
  { strikePrice: 25100, ce: leg(55, 8000), pe: leg(150, 1000) },
];
const market = (spot, ts, c = chain()) => marketFromChain({ symbol: "NIFTY", expiry: "2026-12-23", spot, chain: c, ts });
const rules = (list) => validateRuleSet(list).rules;

function run(ruleList, readings) {
  let state = {};
  const out = [];
  for (const [i, m] of readings.entries()) {
    const now = T0 + i * 30_000;
    const r = evaluateServerRules(ruleList, { now, markets: m ? { NIFTY: m } : {}, banList: null }, state);
    state = r.state;
    out.push(...r.events);
  }
  return out;
}

describe("server rule evaluation on fake quotes", () => {
  const priceRule = rules([{ id: "p", type: "price_level", symbol: "NIFTY", direction: "above", level: 25000, cooldownMin: 0 }]);

  it("fires once on a crossing, never on the first reading", () => {
    const ev = run(priceRule, [market(24990, T0), market(25010, T0 + 30_000), market(25020, T0 + 60_000)]);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ ruleId: "p", type: "price_level", symbol: "NIFTY", tone: "bullish", id: `p:${T0 + 30_000}` });
    expect(ev[0].title).toBe("NIFTY crossed above 25,000");
    expect(run(priceRule, [market(25010, T0)])).toHaveLength(0);
  });

  it("does not re-evaluate on unchanged data (same data timestamp ⇒ dedupe)", () => {
    const m1 = market(24990, T0);
    const m2 = market(25010, T0 + 30_000);
    // The second reading is served again from the cache with the same ts: one event only.
    const ev = run(priceRule, [m1, m2, m2, m2]);
    expect(ev.map((e) => e.id)).toEqual([`p:${T0 + 30_000}`]);
  });

  it("respects the cooldown", () => {
    const either = rules([{ id: "e", type: "price_level", symbol: "NIFTY", direction: "either", level: 25000, cooldownMin: 5 }]);
    const ts = (i) => T0 + i * 30_000;
    const ev = run(either, [market(24990, ts(0)), market(25010, ts(1)), market(24990, ts(2)), market(25010, ts(3))]);
    expect(ev).toHaveLength(1); // crossings 2 and 3 fall inside the 5-minute cooldown
    const noCool = rules([{ id: "e", type: "price_level", symbol: "NIFTY", direction: "either", level: 25000, cooldownMin: 0 }]);
    expect(run(noCool, [market(24990, ts(0)), market(25010, ts(1)), market(24990, ts(2)), market(25010, ts(3))])).toHaveLength(3);
  });

  it("keeps memory but does not fire while snoozed", () => {
    const snoozed = rules([{ id: "s", type: "price_level", symbol: "NIFTY", direction: "above", level: 25000, cooldownMin: 0, snoozeUntil: T0 + 10 * 60_000 }]);
    expect(run(snoozed, [market(24990, T0), market(25010, T0 + 30_000)])).toHaveLength(0);
  });

  it("strike rules enter their zone once, on the named expiry", () => {
    const strike = rules([{ id: "k", type: "strike_level", symbol: "NIFTY", expiry: "2026-12-23", strike: 25000, side: "CE", field: "premium", op: "gte", value: 120, cooldownMin: 0 }]);
    const ev = run(strike, [market(25000, T0, chain(110)), market(25000, T0 + 1, chain(125)), market(25000, T0 + 2, chain(130)), market(25000, T0 + 3, chain(100)), market(25000, T0 + 4, chain(121))]);
    expect(ev).toHaveLength(2);
    expect(ev[0].message).toBe("Now ₹125.00.");
    const otherExpiry = rules([{ id: "k", type: "strike_level", symbol: "NIFTY", expiry: "2027-01-28", strike: 25000, side: "CE", field: "premium", op: "gte", value: 120, cooldownMin: 0 }]);
    expect(run(otherExpiry, [market(25000, T0, chain(130))])).toHaveLength(0);
  });

  it("computes PCR, ATM IV and max pain from the chain", () => {
    const m = market(25010, T0);
    expect(m.pcr).toBeCloseTo(10000 / 12000, 6);
    expect(m.atmIv).toBeCloseTo(14, 6);
    expect(m.maxPain).toBe(25000);
  });

  it("ban rules fire on entry only", () => {
    const ban = rules([{ id: "b", type: "ban_entry", symbol: "ANY", cooldownMin: 0 }]);
    let state = {};
    const step = (list, now) => {
      const r = evaluateServerRules(ban, { now, markets: {}, banList: list }, state);
      state = r.state;
      return r.events;
    };
    expect(step(["IDEA"], T0)).toHaveLength(0);
    expect(step(["IDEA", "RBLBANK"], T0 + 1)[0].title).toBe("F&O ban: RBLBANK");
    expect(step(["IDEA", "RBLBANK"], T0 + 2)).toHaveLength(0);
  });

  it("fires on the same readings as the browser engine", () => {
    const list = [
      { id: "p", type: "price_level", symbol: "NIFTY", direction: "either", level: 25000, cooldownMin: 1 },
      { id: "c", type: "pcr_cross", symbol: "NIFTY", direction: "either", level: 0.85, cooldownMin: 0 },
      { id: "w", type: "oi_wall_shift", symbol: "NIFTY", side: "BOTH", cooldownMin: 0 },
    ];
    const server = rules(list);
    const browser = list.map((r) => ({ ...r, enabled: true, createdAt: 0 }));
    const spots = [24990, 25010, 25005, 24980, 25030, 25030, 24950];
    const chains = spots.map((_, i) => {
      const c = chain();
      c[2].ce.oi = i % 3 === 0 ? 8000 : 2000; // the call wall moves between 25100 and 25000
      c[0].pe.oi = 5000 + i * 400; // PCR drifts upwards
      return c;
    });
    let ss = {};
    let bs = {};
    const sFired = [];
    const bFired = [];
    spots.forEach((spot, i) => {
      const now = T0 + i * 60_000;
      const m = market(spot, now, chains[i]);
      const s = evaluateServerRules(server, { now, markets: { NIFTY: m }, banList: null }, ss);
      const b = evaluateRules(browser, { now, markets: { NIFTY: m }, prints: [] }, bs);
      ss = s.state;
      bs = b.state;
      sFired.push(...s.events.map((e) => `${i}:${e.ruleId}`));
      bFired.push(...b.events.map((e) => `${i}:${e.ruleId}`));
    });
    expect(sFired.length).toBeGreaterThan(3);
    expect(sFired).toEqual(bFired);
  });
});
