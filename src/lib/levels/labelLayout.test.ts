import { describe, expect, it } from "vitest";
import { CAPSULE_H, CAPSULE_MIN_PITCH, CAPSULE_PITCH, layoutLabels, placeLabels } from "./labelLayout";

const ys = (m: Map<string, number>, ids: string[]) => ids.map((id) => m.get(id)!);

describe("layoutLabels", () => {
  it("leaves well-spaced labels where they are", () => {
    const m = layoutLabels([{ id: "a", y: 10 }, { id: "b", y: 50 }, { id: "c", y: 90 }], { pitch: 20 });
    expect(ys(m, ["a", "b", "c"])).toEqual([10, 50, 90]);
  });

  it("spreads two colliding labels symmetrically around their mean", () => {
    const m = layoutLabels([{ id: "a", y: 100 }, { id: "b", y: 104 }], { pitch: 20 });
    expect(ys(m, ["a", "b"])).toEqual([92, 112]);
  });

  it("keeps a minimum pitch and the input order for a dense cluster", () => {
    const slots = [{ id: "r1", y: 200 }, { id: "cw", y: 201 }, { id: "em", y: 203 }, { id: "far", y: 400 }];
    const m = layoutLabels(slots, { pitch: 18 });
    const placed = ys(m, ["r1", "cw", "em"]);
    expect(placed[1] - placed[0]).toBeCloseTo(18);
    expect(placed[2] - placed[1]).toBeCloseTo(18);
    expect(m.get("far")).toBe(400);
  });

  it("cascades: a merged block that grows into its neighbour merges again", () => {
    const m = layoutLabels([{ id: "a", y: 0 }, { id: "b", y: 30 }, { id: "c", y: 32 }], { pitch: 20 });
    const [a, b, c] = ys(m, ["a", "b", "c"]);
    expect(b - a).toBeGreaterThanOrEqual(20 - 1e-9);
    expect(c - b).toBeGreaterThanOrEqual(20 - 1e-9);
  });

  it("keeps labels inside the bounds", () => {
    const m = layoutLabels([{ id: "a", y: 2 }, { id: "b", y: 3 }, { id: "z", y: 299 }], { pitch: 18, min: 9, max: 291 });
    expect(m.get("a")).toBe(9);
    expect(m.get("b")).toBe(27);
    expect(m.get("z")).toBe(291);
  });

  it("pins an over-tall stack to the top", () => {
    const m = layoutLabels([0, 1, 2, 3].map((i) => ({ id: `l${i}`, y: 10 })), { pitch: 20, min: 0, max: 40 });
    expect(ys(m, ["l0", "l1", "l2", "l3"])).toEqual([0, 20, 40, 60]);
  });

  it("drops non-finite positions", () => {
    const m = layoutLabels([{ id: "a", y: NaN }, { id: "b", y: 5 }], { pitch: 10 });
    expect(m.has("a")).toBe(false);
    expect(m.get("b")).toBe(5);
  });
});

describe("placeLabels", () => {
  it("keeps capsules a pitch apart and inside the pane", () => {
    const items = [
      { level: { id: "R1" }, lineY: 4 },
      { level: { id: "cw" }, lineY: 6 },
      { level: { id: "spot" }, lineY: 150 },
    ];
    const placed = placeLabels(items, 200);
    const byId = Object.fromEntries(placed.map((p) => [p.level.id, p]));
    expect(byId.R1.y).toBe(CAPSULE_H / 2 + 1);
    expect(byId.cw.y - byId.R1.y).toBe(CAPSULE_PITCH);
    expect(byId.spot.y).toBe(150);
    expect(byId.cw.lineY).toBe(6);
  });
});

it("placeLabels tightens the pitch when the pane is short, but not below the minimum", () => {
  const items = Array.from({ length: 10 }, (_, i) => ({ level: { id: `l${i}` }, lineY: 50 + i }));
  const ys = placeLabels(items, 180).map((p) => p.y).sort((a, b) => a - b);
  const gaps = ys.slice(1).map((y, i) => y - ys[i]);
  for (const g of gaps) expect(g).toBeGreaterThanOrEqual(CAPSULE_MIN_PITCH - 1e-9);
  expect(gaps[0]).toBeLessThan(CAPSULE_PITCH);
  expect(ys[ys.length - 1]).toBeLessThanOrEqual(180 - CAPSULE_H / 2 - 1 + 1e-9);
});
