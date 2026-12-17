import { describe, expect, it } from "vitest";
import { encodeBase64Url, encodeShare, toBuilderLegs } from "@/lib/strategy/state";
import { CMP_MAX_LENGTH, decodeComparePins, encodeComparePins, makePin, pinLegs, type ComparePin } from "../compare";

const lot = () => 65;
const AT = Date.UTC(2026, 9, 19, 5, 0);
const leg = (strike: number, type: "CE" | "PE", side: "BUY" | "SELL", premium: number) => ({ symbol: "NIFTY", type, side, strike, expiry: "2026-10-27", lots: 1, lotSize: 65, premium, iv: 0.13 });

const pins: ComparePin[] = [
  makePin({ name: "Bear call", symbol: "NIFTY", origin: "current", legs: toBuilderLegs([leg(25_500, "CE", "SELL", 61.25), leg(25_700, "CE", "BUY", 22.4)]), at: AT }),
  makePin({ name: "Iron condor", symbol: "NIFTY", origin: "ideas", legs: toBuilderLegs([leg(25_500, "CE", "SELL", 60), leg(24_500, "PE", "SELL", 55)]), at: AT + 60_000 }),
  makePin({ name: "Long straddle", symbol: "NIFTY", origin: "template", legs: toBuilderLegs([leg(25_000, "CE", "BUY", 180), leg(25_000, "PE", "BUY", 175)]), at: AT + 120_000 }),
];
const raw = (o: unknown) => encodeBase64Url(JSON.stringify(o));

describe("&cmp= compare pins", () => {
  it("round-trips names, origins, legs, entry prices and price times", () => {
    const back = decodeComparePins(encodeComparePins(pins), lot, AT + 3_600_000)!;
    expect(back).toHaveLength(3);
    back.forEach((p, i) => {
      expect(p.name).toBe(pins[i].name);
      expect(p.origin).toBe(pins[i].origin);
      expect(p.symbol).toBe("NIFTY");
      expect(p.pinnedAt).toBe(pins[i].pinnedAt);
      expect(p.key).toBe(pins[i].key);
      expect(p.id).not.toBe(pins[i].id);
      const a = pinLegs(p, lot).map(({ id: _id, ...l }) => l);
      const b = pinLegs(pins[i], lot).map(({ id: _id, ...l }) => l);
      expect(a).toEqual(b);
    });
  });

  it("carries at most three pins (the newest)", () => {
    const four = [...pins, makePin({ name: "Extra", symbol: "NIFTY", origin: "saved", legs: toBuilderLegs([leg(25_100, "CE", "BUY", 90)]), at: AT })];
    expect(decodeComparePins(encodeComparePins(four), lot)!.map((p) => p.name)).toEqual(["Iron condor", "Long straddle", "Extra"]);
  });

  it("rejects malformed input as a whole and never throws", () => {
    const good = pins[0].share;
    const bad: unknown[] = [
      null,
      "",
      "%%%not-base64",
      encodeBase64Url("not json"),
      raw([]),
      raw({ v: 2, p: [["A", "current", good]] }),
      raw({ v: 1, p: [] }),
      raw({ v: 1, p: [["A", "current", good], ["B", "current", good], ["C", "current", good], ["D", "current", good]] }),
      raw({ v: 1, p: [["A", "somewhere", good]] }),
      raw({ v: 1, p: [[42, "current", good]] }),
      raw({ v: 1, p: [["x".repeat(81), "current", good]] }),
      raw({ v: 1, p: [["A", "current"]] }),
      raw({ v: 1, p: [["A", "current", "garbage"]] }),
      raw({ v: 1, p: [["A", "current", encodeShare({ symbol: "NIFTY", legs: [] })]] }),
      raw({ v: 1, p: [["Fine", "current", good], ["Broken", "current", "garbage"]] }),
      "A".repeat(CMP_MAX_LENGTH + 1),
    ];
    for (const b of bad) expect(decodeComparePins(b as string, lot)).toBeNull();
    // Fuzz: random strings and truncations of a good payload.
    const enc = encodeComparePins(pins);
    for (let i = 1; i < enc.length; i += 7) expect(() => decodeComparePins(enc.slice(0, i), lot)).not.toThrow();
    for (let i = 0; i < 200; i++) {
      const s = Array.from({ length: 1 + (i % 40) }, (_, k) => String.fromCharCode(33 + ((i * 31 + k * 17) % 90))).join("");
      expect(() => decodeComparePins(s, lot)).not.toThrow();
    }
  });

  it("does not take a price time from the future", () => {
    const back = decodeComparePins(encodeComparePins(pins), lot, AT - 1)!;
    expect(back.every((p) => p.pinnedAt === AT - 1)).toBe(true);
  });
});
