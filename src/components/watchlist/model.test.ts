import { describe, expect, it } from "vitest";
import { changeLine, toneText } from "./model";

describe("watchlist row model", () => {
  it("writes the change as signed points with a typographic minus and an unsigned percent", () => {
    expect(changeLine({ change: -254.85, changePercent: -1.04 })).toBe("−254.85 (1.04%)");
    expect(changeLine({ change: 12.5, changePercent: 0.87 })).toBe("+12.50 (0.87%)");
  });

  it("colours only gains and losses", () => {
    expect(toneText(1)).toBe("text-bullish");
    expect(toneText(-1)).toBe("text-bearish");
    expect(toneText(0)).toBe("text-muted-foreground");
  });
});
