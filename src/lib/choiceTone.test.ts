import { describe, expect, it } from "vitest";
import { choiceInk, choiceOn } from "./choiceTone";

describe("choiceTone", () => {
  it("gives each trade choice its own colour and anything else the accent", () => {
    const on = ["BUY", "SELL", "CE", "PE", "FUT", "mid"].map(choiceOn);
    expect(new Set(on).size).toBe(6);
    expect(choiceOn("mid")).toContain("bg-primary");
    expect(choiceInk("BUY")).toBe("choice-buy-ink");
    expect(choiceInk("mid")).toBeUndefined();
  });
});
