/**
 * Managed paper exits: trailing stop, move-to-cost (breakeven), OCO stop/target, time exit and
 * SL / SL-M entry orders, run through the browser ledger and the proxy's background engine on the
 * same readings. Both must agree to the paisa.
 */
import { describe, expect, it } from "vitest";
import {
  applyEngineFills,
  applyEngineRatchets,
  createPaperState,
  effectiveStop,
  engineBook,
  initialStop,
  moveStopToCost,
  parsePaperState,
  placeOrder,
  processTick,
  setPositionExits,
  squareOff,
  worstCaseLoss,
  type OrderInput,
  type PaperState,
  type Quote,
} from "@/lib/paperTrading";
import { advanceExits, evaluateExits, mergeRatchet, trailStopFor } from "../../../server/engine/shared/paperCore.mjs";
import { evaluatePaper, mergePaperSync, paperRatchets, validatePaperSync } from "../../../server/engine/paper.mjs";

const NOW = new Date("2026-12-17T05:00:00Z"); // Thu 10:30 IST
const EXP = "2026-12-23";
const KEY = `NIFTY|${EXP}|25000|CE`;
const q = (ltp: number): Quote => ({ bid: ltp - 0.5, ask: ltp + 0.5, ltp, source: "dhan" });
const at = (min: number) => new Date(NOW.getTime() + min * 60_000);

function open(side: "BUY" | "SELL", extra: Partial<OrderInput> = {}, entry = 150): PaperState {
  const s0 = createPaperState(5_000_000, NOW, { slippagePct: 0, guardrails: { beginnerMode: false, maxRiskPct: 100, dailyLossCap: null } });
  const r = placeOrder(s0, { symbol: "NIFTY", expiry: EXP, strike: 25000, type: "CE", side, lots: 2, lotSize: 75, orderType: "MARKET", ...extra }, { quote: q(entry), now: NOW, spots: { NIFTY: 25000 } });
  expect(r.outcome).toBe("filled");
  return r.state;
}

/** Feed marks one by one through processTick; returns the state and every event. */
function run(s0: PaperState, marks: number[]) {
  let s = s0;
  const events: Array<{ kind: string; message: string }> = [];
  marks.forEach((m, i) => {
    const res = processTick(s, { [KEY]: q(m) }, at(i + 1), { NIFTY: 25000 });
    s = res.state;
    events.push(...res.events);
  });
  return { s, events, pos: s.positions.find((p) => p.key === KEY) };
}

describe("trailing stop (pure core)", () => {
  it("ratchets a long's stop up with the peak and never down", () => {
    const p = { netLots: 2, avgPrice: 150, trail: { unit: "pts" as const, amount: 10 } };
    let r = advanceExits(p, 160);
    expect(r).toMatchObject({ peak: 160, trailStop: 150, trailKind: "trail", changed: true });
    r = advanceExits({ ...p, ...r }, 170);
    expect(r.trailStop).toBe(160);
    r = advanceExits({ ...p, ...r }, 165);
    expect(r).toMatchObject({ peak: 170, trailStop: 160, changed: false });
  });

  it("ratchets a short's stop down as the premium falls", () => {
    const p = { netLots: -1, avgPrice: 100, trail: { unit: "pct" as const, amount: 10 } };
    let r = advanceExits(p, 80);
    expect(r).toMatchObject({ peak: 80, trailStop: 88, trailKind: "trail" });
    r = advanceExits({ ...p, ...r }, 90); // adverse move: stop holds
    expect(r).toMatchObject({ peak: 80, trailStop: 88 });
    expect(evaluateExits({ ...p, ...r }, 90, 0).hit).toBe("trail");
  });

  it("waits for the activation threshold before trailing", () => {
    const p = { netLots: 1, avgPrice: 150, trail: { unit: "pts" as const, amount: 30, activateAfter: 20 } };
    expect(advanceExits(p, 165).trailStop).toBeUndefined();
    expect(advanceExits(p, 170)).toMatchObject({ peak: 170, trailStop: 140 });
  });

  it("rounds the trailing stop to the tick away from the market", () => {
    expect(trailStopFor(true, 123.37, { unit: "pct", amount: 10 })).toBe(111);
    expect(trailStopFor(false, 123.37, { unit: "pct", amount: 10 })).toBe(135.75);
  });

  it("merges two copies of a ratchet without loosening", () => {
    expect(mergeRatchet(1, { peak: 170, trailStop: 160, trailKind: "trail" }, { peak: 165, trailStop: 155, trailKind: "trail" })).toEqual({ peak: 170, trailStop: 160, trailKind: "trail" });
    expect(mergeRatchet(-1, { peak: 80, trailStop: 88 }, { peak: 85, trailStop: 93.5 })).toMatchObject({ peak: 80, trailStop: 88 });
  });
});

describe("trailing stop in the paper ledger", () => {
  it("long: trails after activation, holds on a pullback, exits on a gap through the stop at the quote", () => {
    const s0 = open("BUY", { trail: { unit: "pts", amount: 10, activateAfter: 15 } });
    let r = run(s0, [160, 164]);
    expect(r.pos?.trailStop).toBeUndefined(); // +14 < +15
    r = run(r.s, [170]);
    expect(r.pos).toMatchObject({ peak: 170, trailStop: 160, trailKind: "trail" });
    r = run(r.s, [180, 175]);
    expect(r.pos).toMatchObject({ peak: 180, trailStop: 170 });
    // Gap from 175 straight to 150: fills at the quote seen (bid/ask mid 150), not at the 170 stop.
    r = run(r.s, [150]);
    expect(r.pos).toBeUndefined();
    const exit = r.s.orders.at(-1);
    expect(exit).toMatchObject({ origin: "trail", exitReason: "trail", side: "SELL", fillPrice: 150 });
    expect(r.s.trades.at(-1)?.exitReason).toBe("trail");
    expect(r.events.some((e) => e.kind === "trail" && /Trailing stop hit/.test(e.message))).toBe(true);
  });

  it("short: favourable is the premium falling; exits when it bounces through the trail", () => {
    const s0 = open("SELL", { trail: { unit: "pts", amount: 8 } }, 100);
    let r = run(s0, [95, 80, 85]);
    expect(r.pos).toMatchObject({ peak: 80, trailStop: 88 });
    r = run(r.s, [89]);
    expect(r.pos).toBeUndefined();
    expect(r.s.orders.at(-1)).toMatchObject({ side: "BUY", exitReason: "trail" });
  });

  it("move SL to cost after +X: a breakeven stop that closes flat", () => {
    const s0 = open("BUY", { beAfter: 20, sl: 120 });
    let r = run(s0, [165]);
    expect(effectiveStop(r.pos!)).toEqual({ stop: 120, kind: "sl" });
    r = run(r.s, [171]);
    expect(effectiveStop(r.pos!)).toEqual({ stop: 150, kind: "breakeven" });
    r = run(r.s, [149.5]);
    expect(r.s.orders.at(-1)).toMatchObject({ exitReason: "breakeven", origin: "breakeven" });
  });

  it("OCO: the target fills, the stop goes with the position and never fires", () => {
    const s0 = open("BUY", { sl: 130, target: 180 });
    let r = run(s0, [181]);
    expect(r.pos).toBeUndefined();
    expect(r.s.orders.at(-1)?.exitReason).toBe("target");
    const before = r.s.orders.length;
    r = run(r.s, [120]);
    expect(r.s.orders.length).toBe(before);
    expect(r.events).toHaveLength(0);
  });

  it("time exit squares off at the first quote at or after the time (IST)", () => {
    const exitAt = new Date("2026-12-17T09:45:00Z").getTime(); // 15:15 IST
    const s0 = open("BUY", { timeExit: exitAt });
    let res = processTick(s0, { [KEY]: q(155) }, new Date(exitAt - 60_000), { NIFTY: 25000 });
    expect(res.state.positions).toHaveLength(1);
    res = processTick(res.state, { [KEY]: q(156) }, new Date(exitAt), { NIFTY: 25000 });
    expect(res.state.positions).toHaveLength(0);
    expect(res.state.orders.at(-1)).toMatchObject({ exitReason: "time", fillPrice: 156 });
    expect(placeOrder(s0, { symbol: "NIFTY", expiry: EXP, strike: 25100, type: "CE", side: "BUY", lots: 1, lotSize: 75, orderType: "MARKET", timeExit: NOW.getTime() - 1 }, { quote: q(50), now: NOW, spots: {} }).message).toMatch(/already passed/);
  });

  it("editing exits restarts the ratchet; partial exits keep the rest protected", () => {
    let r = run(open("BUY", { trail: { unit: "pts", amount: 10 } }), [170]);
    expect(r.pos?.trailStop).toBe(160);
    const edited = setPositionExits(r.s, KEY, { trail: { unit: "pts", amount: 5 } });
    expect(edited.positions[0].trailStop).toBeUndefined();
    r = run(edited, [168]);
    expect(r.pos).toMatchObject({ peak: 168, trailStop: 163 });
    const half = squareOff(r.s, KEY, { quote: q(168), now: at(10), spots: {} }, "square-off", 1);
    expect(half?.state.positions[0]).toMatchObject({ netLots: 1, trailStop: 163 });
  });

  it("move SL to cost only once the position is in profit", () => {
    const s0 = open("BUY");
    expect(moveStopToCost(s0, KEY).ok).toBe(false);
    const up = run(s0, [160]).s;
    const res = moveStopToCost(up, KEY);
    expect(res).toMatchObject({ ok: true, stop: 150 });
  });

  it("a trailing stop that starts at once bounds the worst case like a stop", () => {
    expect(initialStop("BUY", 150, undefined, { unit: "pts", amount: 10 })).toBe(140);
    expect(initialStop("SELL", 100, 115, { unit: "pts", amount: 10 })).toBe(110);
    expect(initialStop("BUY", 150, undefined, { unit: "pts", amount: 10, activateAfter: 5 })).toBeUndefined();
    const legs = [{ input: { symbol: "NIFTY", expiry: EXP, strike: 25000, type: "CE" as const, side: "SELL" as const, lots: 1, lotSize: 75, trail: { unit: "pts" as const, amount: 10 } }, price: 100 }];
    expect(worstCaseLoss(legs).unlimited).toBe(false);
  });
});

describe("stop entry orders and validity", () => {
  const base = { symbol: "NIFTY", expiry: EXP, strike: 25000, type: "CE" as const, lots: 1, lotSize: 75 };

  it("SL-M buy triggers when the mark rises to the trigger and fills at market", () => {
    const s0 = createPaperState(5_000_000, NOW, { slippagePct: 0 });
    expect(placeOrder(s0, { ...base, side: "BUY", orderType: "SL-M", triggerPrice: 100 }, { quote: q(105), now: NOW, spots: {} }).message).toMatch(/fire at once/);
    const r = placeOrder(s0, { ...base, side: "BUY", orderType: "SL-M", triggerPrice: 110 }, { quote: q(105), now: NOW, spots: {} });
    expect(r.outcome).toBe("open");
    const t1 = processTick(r.state, { [KEY]: q(109) }, at(1), {});
    expect(t1.state.positions).toHaveLength(0);
    const t2 = processTick(t1.state, { [KEY]: q(111) }, at(2), {});
    expect(t2.state.positions[0]).toMatchObject({ netLots: 1, avgPrice: 111 });
  });

  it("SL (stop-limit) rests as a limit once triggered", () => {
    const s0 = createPaperState(5_000_000, NOW, { slippagePct: 0 });
    expect(placeOrder(s0, { ...base, side: "BUY", orderType: "SL", triggerPrice: 110, limitPrice: 105 }, { quote: q(100), now: NOW, spots: {} }).message).toMatch(/at or above the trigger/);
    const r = placeOrder(s0, { ...base, side: "BUY", orderType: "SL", triggerPrice: 110, limitPrice: 112 }, { quote: q(100), now: NOW, spots: {} });
    const t1 = processTick(r.state, { [KEY]: q(115) }, at(1), {});
    expect(t1.state.orders[0]).toMatchObject({ status: "OPEN", triggered: true });
    expect(t1.events[0].kind).toBe("triggered");
    const t2 = processTick(t1.state, { [KEY]: q(111) }, at(2), {});
    expect(t2.state.positions[0].avgPrice).toBe(111);
  });

  it("IOC limits that are not marketable cancel; DAY limits lapse at the close", () => {
    const s0 = createPaperState(5_000_000, NOW, { slippagePct: 0 });
    const ioc = placeOrder(s0, { ...base, side: "BUY", orderType: "LIMIT", limitPrice: 90, validity: "IOC" }, { quote: q(100), now: NOW, spots: {} });
    expect(ioc.order.status).toBe("CANCELLED");
    const day = placeOrder(s0, { ...base, side: "BUY", orderType: "LIMIT", limitPrice: 90, validity: "DAY" }, { quote: q(100), now: NOW, spots: {} });
    expect(day.order.validUntil).toBe(new Date("2026-12-17T10:00:00Z").getTime());
    const after = processTick(day.state, { [KEY]: q(100) }, new Date("2026-12-17T10:01:00Z"), {});
    expect(after.state.orders[0]).toMatchObject({ status: "CANCELLED", reason: /lapsed/ });
  });
});

describe("browser and proxy engine parity", () => {
  type Case = { name: string; side: "BUY" | "SELL"; entry: number; extra: Partial<OrderInput>; marks: number[] };
  const exitAt = NOW.getTime() + 6 * 60_000;
  const cases: Case[] = [
    { name: "long trail with activation, gap through", side: "BUY", entry: 150, extra: { trail: { unit: "pts", amount: 10, activateAfter: 15 }, sl: 120 }, marks: [158, 166, 172, 169, 181, 176, 150] },
    { name: "short percent trail", side: "SELL", entry: 100, extra: { trail: { unit: "pct", amount: 12 } }, marks: [97, 91, 84, 86, 90, 95] },
    { name: "breakeven then stop", side: "BUY", entry: 150, extra: { beAfter: 12, target: 200 }, marks: [155, 163, 158, 151, 149] },
    { name: "OCO target", side: "SELL", entry: 100, extra: { sl: 120, target: 70, trail: { unit: "pts", amount: 15 } }, marks: [95, 88, 76, 69.5, 130] },
    { name: "time exit", side: "BUY", entry: 150, extra: { timeExit: exitAt, trail: { unit: "pts", amount: 40 } }, marks: [151, 152, 153, 154, 155, 156, 157, 158] },
  ];

  for (const c of cases) {
    it(c.name, () => {
      let s = open(c.side, c.extra, c.entry);
      let book = mergePaperSync({}, validatePaperSync({ active: false, ...engineBook(s), ackFillIds: [] }), NOW.getTime());
      let browserExit: { kind?: string; price?: number } | null = null;
      let serverExit: { kind?: string; price?: number } | null = null;
      c.marks.forEach((m, i) => {
        const t = at(i + 1);
        if (!browserExit) {
          const res = processTick(s, { [KEY]: q(m) }, t, { NIFTY: 25000 });
          s = res.state;
          const exit = res.state.orders.find((o) => o.exitReason);
          if (exit) browserExit = { kind: exit.exitReason, price: exit.fillPrice };
        }
        if (!serverExit) {
          const res = evaluatePaper(book, () => q(m), t.getTime());
          book = res.book;
          if (res.fills[0]) serverExit = { kind: res.fills[0].kind, price: res.fills[0].price };
        }
        // Same ratchet after every reading while both still hold the position.
        if (!browserExit && !serverExit) {
          const p = s.positions[0];
          expect({ peak: book.positions[0].peak, trailStop: book.positions[0].trailStop, trailKind: book.positions[0].trailKind }).toEqual({ peak: p.peak, trailStop: p.trailStop, trailKind: p.trailKind });
        }
      });
      expect(browserExit).not.toBeNull();
      expect(serverExit).toEqual(browserExit);
    });
  }

  it("a server exit books once with its reason; a stale re-sync never loosens the server's ratchet", () => {
    const s0 = open("BUY", { trail: { unit: "pts", amount: 10 } });
    let book = mergePaperSync({}, validatePaperSync({ active: false, ...engineBook(s0), ackFillIds: [] }), NOW.getTime());
    book = evaluatePaper(book, () => q(175), at(1).getTime()).book;
    expect(book.positions[0]).toMatchObject({ peak: 175, trailStop: 165 });
    // The browser (stale, peak unknown) syncs again: the tighter stop stays.
    book = mergePaperSync(book, validatePaperSync({ active: true, ...engineBook(s0), ackFillIds: [] }), at(2).getTime());
    expect(book.positions[0]).toMatchObject({ peak: 175, trailStop: 165 });
    // The browser takes the ratchet over when it reopens.
    const adopted = applyEngineRatchets(s0, paperRatchets(book));
    expect(adopted.positions[0]).toMatchObject({ peak: 175, trailStop: 165, trailKind: "trail" });
    const ev = evaluatePaper(book, () => q(160), at(3).getTime());
    expect(ev.fills[0]).toMatchObject({ kind: "trail", trigger: 165 });
    const applied = applyEngineFills(adopted, ev.fills, at(4));
    expect(applied.outcomes[0].result).toBe("applied");
    expect(applied.state.trades.at(-1)?.exitReason).toBe("trail");
    expect(applyEngineFills(applied.state, ev.fills, at(5)).outcomes[0].result).toBe("already");
  });
});

describe("stored state migration", () => {
  it("leaves old positions untouched and is idempotent", () => {
    const old = open("BUY", { sl: 120, target: 180 });
    const json = JSON.stringify(old);
    const once = parsePaperState(json)!;
    expect(once.positions[0]).toEqual(old.positions[0]);
    expect(once.positions[0]).not.toHaveProperty("trail");
    expect(parsePaperState(JSON.stringify(once))).toEqual(once);
  });

  it("keeps valid exit settings and ratchet, drops malformed ones", () => {
    const s = run(open("BUY", { trail: { unit: "pts", amount: 10 }, beAfter: 5 }), [170]).s;
    const raw = JSON.parse(JSON.stringify(s));
    expect(parsePaperState(JSON.stringify(raw))!.positions[0]).toMatchObject({ trail: { unit: "pts", amount: 10 }, beAfter: 5, peak: 170, trailStop: 160, trailKind: "trail" });
    raw.positions[0].trail = { unit: "pts", amount: -3 };
    raw.positions[0].trailStop = "x";
    const parsed = parsePaperState(JSON.stringify(raw))!.positions[0];
    expect(parsed).not.toHaveProperty("trail");
    expect(parsed).not.toHaveProperty("trailStop");
  });
});
