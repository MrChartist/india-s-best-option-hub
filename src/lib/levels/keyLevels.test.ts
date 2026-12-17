import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_KEY_LEVEL_TOGGLES,
  KEY_LEVELS_STORAGE_KEY,
  buildKeyLevels,
  expectedMoveToExpiry,
  levelDecimals,
  readKeyLevelToggles,
  sampleSession,
  visibleKeyLevels,
  writeKeyLevelToggles,
} from "./keyLevels";
import { floorPivots } from "./pivots";

describe("buildKeyLevels", () => {
  it("combines pivots, option levels and the expected move, highest first", () => {
    const levels = buildKeyLevels({
      spot: 24500,
      pivots: floorPivots({ high: 24620, low: 24410, close: 24580 }),
      callWall: 25000,
      putWall: 24000,
      maxPain: 24500,
      gammaFlip: 24380.5,
      absGamma: 24500,
      expectedMove: { upper: 24900, lower: 24100 },
    });
    expect(levels.map((l) => l.id)).toContain("R3");
    expect(levels.length).toBe(1 + 7 + 2 + 1 + 2 + 2);
    for (let i = 1; i < levels.length; i++) expect(levels[i - 1].price).toBeGreaterThanOrEqual(levels[i].price);
    const byId = Object.fromEntries(levels.map((l) => [l.id, l]));
    expect(byId.spot.tone).toBe("ink");
    expect(byId.R1.tone).toBe("bear");
    expect(byId.S1.tone).toBe("bull");
    expect(byId.callWall.tone).toBe("bear");
    expect(byId.putWall.tone).toBe("bull");
    expect(byId.maxPain.tone).toBe("muted");
  });

  it("omits what cannot be computed", () => {
    const levels = buildKeyLevels({ spot: 100, pivots: null, callWall: 0, putWall: NaN, maxPain: undefined, gammaFlip: null, expectedMove: { upper: 90, lower: 110 } });
    expect(levels.map((l) => l.id)).toEqual(["spot"]);
    expect(buildKeyLevels({})).toEqual([]);
  });

  it("filters by toggles but always keeps spot", () => {
    const levels = buildKeyLevels({ spot: 100, callWall: 110, maxPain: 95, pivots: floorPivots({ high: 105, low: 95, close: 100 }) });
    const off = visibleKeyLevels(levels, { ...DEFAULT_KEY_LEVEL_TOGGLES, pivots: false, walls: false });
    expect(off.map((l) => l.id).sort()).toEqual(["maxPain", "spot"]);
  });
});

describe("expectedMoveToExpiry", () => {
  it("is symmetric in log space around the anchor", () => {
    const now = new Date("2026-10-15T10:00:00+05:30");
    const em = expectedMoveToExpiry(24500, 0.14, "2026-10-20", now)!;
    expect(em.upper).toBeGreaterThan(24500);
    expect(em.lower).toBeLessThan(24500);
    expect(Math.log(em.upper / 24500)).toBeCloseTo(-Math.log(em.lower / 24500), 9);
  });
  it("returns null for unusable input or a past expiry", () => {
    const now = new Date("2026-10-15T10:00:00+05:30");
    expect(expectedMoveToExpiry(0, 0.14, "2026-10-20", now)).toBeNull();
    expect(expectedMoveToExpiry(24500, 0, "2026-10-20", now)).toBeNull();
    expect(expectedMoveToExpiry(24500, 0.14, "2026-10-01", now)).toBeNull();
    expect(expectedMoveToExpiry(24500, 0.14, "", now)).toBeNull();
  });
});

describe("sampleSession", () => {
  it("brackets the spot and is a valid session", () => {
    const s = sampleSession(24500, 0.14)!;
    expect(s.low).toBeLessThan(24500);
    expect(s.high).toBeGreaterThan(24500);
    expect(floorPivots(s)).not.toBeNull();
    expect(sampleSession(0, 0.14)).toBeNull();
  });
});

describe("toggle persistence", () => {
  beforeEach(() => localStorage.clear());

  it("defaults to everything on and round-trips", () => {
    expect(readKeyLevelToggles()).toEqual(DEFAULT_KEY_LEVEL_TOGGLES);
    writeKeyLevelToggles({ ...DEFAULT_KEY_LEVEL_TOGGLES, gamma: false });
    expect(readKeyLevelToggles().gamma).toBe(false);
    expect(readKeyLevelToggles().pivots).toBe(true);
  });

  it("ignores corrupt or partial values", () => {
    localStorage.setItem(KEY_LEVELS_STORAGE_KEY, "{not json");
    expect(readKeyLevelToggles()).toEqual(DEFAULT_KEY_LEVEL_TOGGLES);
    localStorage.setItem(KEY_LEVELS_STORAGE_KEY, JSON.stringify({ walls: false, pivots: "no" }));
    expect(readKeyLevelToggles()).toEqual({ ...DEFAULT_KEY_LEVEL_TOGGLES, walls: false });
  });
});

it("levelDecimals", () => {
  expect(levelDecimals(24500.3)).toBe(0);
  expect(levelDecimals(512.35)).toBe(2);
});
