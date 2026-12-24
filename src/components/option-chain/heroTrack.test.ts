import { describe, expect, it } from "vitest";
import { trackScale } from "./heroTrack";

describe("trackScale", () => {
  it("keeps every level on the track, in order", () => {
    const at = trackScale([24000, 24800, 24250, 24350, NaN]);
    expect(at(24000)).toBeCloseTo(3);
    expect(at(24800)).toBeCloseTo(97);
    expect(at(24250)).toBeLessThan(at(24350));
    expect(at(30000)).toBeCloseTo(97);
  });
  it("centres a single level and ignores missing ones", () => {
    expect(trackScale([24250, NaN, 0])(24250)).toBe(50);
  });
});
