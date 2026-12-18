import { describe, expect, it } from "vitest";
import { convertExitValue, exitToPrice, expiryBreakeven, formatRatio, freezeNote, limitNote, maxAffordableLots, nudgeTick, priceToExit, rewardRisk, snapToTick, submitLabel, timeExitNote, trailExample, triggerNote } from "./ticketMath";
import { draftSummary, positionExitState, resolveExits, EMPTY_EXITS } from "./exitDraft";

const buy = { side: "BUY" as const, entry: 150, lotSize: 65 };
const sell = { side: "SELL" as const, entry: 100, lotSize: 65 };

describe("ticket math", () => {
  it("snaps and nudges by the tick", () => {
    expect(snapToTick(150.53)).toBe(150.55);
    expect(snapToTick(150.52)).toBe(150.5);
    expect(nudgeTick(150.5, 1)).toBe(150.55);
    expect(nudgeTick(0.05, -1)).toBe(0.05);
    expect(nudgeTick(NaN, 1)).toBe(0.1);
  });

  it("converts stop and target units both ways", () => {
    expect(exitToPrice("sl", 10, "pts", buy)).toBe(140);
    expect(exitToPrice("sl", 10, "pct", buy)).toBe(135);
    expect(exitToPrice("sl", 650, "rs", buy)).toBe(140);
    expect(exitToPrice("target", 20, "pts", buy)).toBe(170);
    expect(exitToPrice("sl", 10, "pts", sell)).toBe(110);
    expect(exitToPrice("target", 10, "pct", sell)).toBe(90);
    expect(priceToExit("sl", 140, "pct", buy)).toBe(6.67);
    expect(convertExitValue("sl", 10, "pts", "rs", buy)).toBe(650);
    expect(convertExitValue("sl", 10, "pts", "price", buy)).toBe(140);
    expect(convertExitValue("sl", 140, "price", "pts", buy)).toBe(10);
    // Before the fill (1Cliq): points and ₹ per lot still convert; percent cannot.
    expect(convertExitValue("sl", 10, "pts", "rs", { ...buy, entry: NaN })).toBe(650);
    expect(convertExitValue("sl", 10, "pts", "pct", { ...buy, entry: NaN })).toBeNaN();
  });

  it("works out reward:risk and rupees at risk for the position", () => {
    const rr = rewardRisk({ ...buy, lots: 2 }, 140, 180);
    expect(rr).toEqual({ risk: 1300, reward: 3900, ratio: 3 });
    expect(formatRatio(rr.ratio)).toBe("1 : 3");
    expect(rewardRisk({ ...sell, lots: 1 }, 110, 80).ratio).toBe(2);
  });

  it("labels the submit with side, lots and contract", () => {
    expect(submitLabel({ side: "BUY", lots: 2, symbol: "NIFTY", strike: 24300, type: "CE" })).toBe("Buy 2 lots NIFTY 24,300 CE");
    expect(submitLabel({ side: "SELL", lots: 1, symbol: "BANKNIFTY", strike: 52000, type: "PE" })).toBe("Sell 1 lot BANKNIFTY 52,000 PE");
  });

  it("explains limit and trigger prices against the touch", () => {
    const q = { bid: 149.5, ask: 150.5, ltp: 150 };
    expect(limitNote("BUY", 151, q)?.text).toMatch(/fill immediately as taker/);
    expect(limitNote("SELL", 149, q)?.text).toMatch(/at or below the bid/);
    expect(limitNote("BUY", 100, q)).toMatchObject({ tone: "warning", text: /33% away/ });
    expect(limitNote("BUY", 149.8, q)).toBeNull();
    expect(triggerNote("BUY", 149, 150)).toMatch(/above the last price/);
    expect(triggerNote("SELL", 151, 150)).toMatch(/below the last price/);
    expect(triggerNote("BUY", 160, 150)).toBeNull();
  });

  it("warns above the freeze quantity and caps lots by free funds", () => {
    expect(freezeNote(30, 65, 1800, "NSE")).toMatch(/1,950 qty is above the NSE freeze limit of 1,800 per order\. A broker would need 2 orders/);
    expect(freezeNote(2, 65, 1800, "NSE")).toBeNull();
    expect(freezeNote(2, 65, undefined, "NSE")).toBeNull();
    expect(maxAffordableLots(100_000, 9_800)).toBe(10);
    expect(maxAffordableLots(0, 9_800)).toBe(0);
  });

  it("gives the trailing example and the expiry breakeven", () => {
    expect(trailExample("BUY", 150, { unit: "pts", amount: 10 })).toEqual({ reach: 160, stop: 150 });
    expect(trailExample("BUY", 150, { unit: "pts", amount: 30, activateAfter: 20 })).toEqual({ reach: 180, stop: 150 });
    expect(trailExample("SELL", 100, { unit: "pct", amount: 10 })).toEqual({ reach: 90, stop: 99 });
    expect(expiryBreakeven("CE", 24300, 150)).toBe(24450);
    expect(expiryBreakeven("PE", 24300, 150)).toBe(24150);
  });

  it("checks a time exit against IST market hours", () => {
    const now = new Date("2026-12-17T05:00:00Z"); // 10:30 IST
    expect(timeExitNote("15:15", now)).toBeNull();
    expect(timeExitNote("10:00", now)).toMatch(/already passed/);
    expect(timeExitNote("16:00", now)).toMatch(/market hours/);
    expect(timeExitNote("9:7", now)).toMatch(/HH:MM/);
  });
});

describe("exit drafts", () => {
  const now = new Date("2026-12-17T05:00:00Z");
  it("resolves a full Protect draft into engine settings", () => {
    const r = resolveExits({ ...EMPTY_EXITS, sl: "10", target: "30", trailOn: true, trail: "8", trailAfter: "15", beOn: true, beAfter: "12", timeOn: true, time: "15:15" }, buy, now);
    expect(r.errors).toEqual([]);
    expect(r.exits).toEqual({ sl: 140, target: 180, trail: { unit: "pts", amount: 8, activateAfter: 15 }, beAfter: 12, timeExit: Date.parse("2026-12-17T09:45:00Z") });
    expect(draftSummary({ ...EMPTY_EXITS, sl: "10", trailOn: true, trail: "8" }, r)).toBe("SL 140.00 · Trail 8 pts");
  });

  it("reports wrong-side and incomplete exits", () => {
    expect(resolveExits({ ...EMPTY_EXITS, sl: "155", slUnit: "price" }, buy, now).errors).toEqual(["Stop-loss must be below the entry for a buy."]);
    expect(resolveExits({ ...EMPTY_EXITS, trailOn: true }, buy, now).errors[0]).toMatch(/Trailing stop needs an amount/);
    expect(resolveExits({ ...EMPTY_EXITS, sl: "200" }, buy, now).errors[0]).toMatch(/at or below zero premium/);
    // An open position checks the stop against its mark, so a stop above entry is fine in profit.
    expect(resolveExits({ ...EMPTY_EXITS, sl: "155", slUnit: "price" }, { ...buy, checkAt: 170 }, now).errors).toEqual([]);
  });

  it("describes a position's live exit state", () => {
    const p = { key: "k", symbol: "NIFTY", expiry: "2026-12-23", strike: 25000, type: "CE" as const, netLots: 2, lotSize: 65, avgPrice: 150, openedAt: 0, sl: 130, trail: { unit: "pts" as const, amount: 10 }, peak: 152.5, trailStop: 142.5, trailKind: "trail" as const };
    expect(positionExitState(p)).toEqual({ text: "Trail 10 pts · SL 142.50 ↑", moved: true, none: false });
    expect(positionExitState({ ...p, netLots: -1, sl: 170, trailStop: 160 }).text).toBe("Trail 10 pts · SL 160.00 ↓");
    expect(positionExitState({ ...p, trail: undefined, trailStop: undefined, sl: undefined }).none).toBe(true);
  });
});
