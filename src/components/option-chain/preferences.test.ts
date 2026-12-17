import { beforeEach, describe, expect, it } from "vitest";
import {
  COLUMNS_KEY,
  DENSITY_KEY,
  MOBILE_COLUMNS_KEY,
  MOBILE_DEFAULT_PRESET,
  PICKER_PRESETS,
  PRESETS,
  VIEW_MODE_KEY,
  applyCustom,
  applyPreset,
  matchPreset,
  moveColumn,
  orderedColumns,
  presetColumns,
  readColumnPrefs,
  readDensity,
  readPhoneMetric,
  readViewMode,
  resetOrder,
  toggleColumn,
  writeColumnPrefs,
  writeDensity,
  writePhoneMetric,
  writeViewMode,
  type ColumnPrefs,
} from "./preferences";
import { visibleColumns } from "./columns";

describe("phone column preferences", () => {
  beforeEach(() => localStorage.clear());

  it("defaults phones to the compact preset: LTP and OI, no Buildup or OI bar", () => {
    const p = readColumnPrefs(MOBILE_COLUMNS_KEY, MOBILE_DEFAULT_PRESET);
    expect(p.preset).toBe("compact");
    expect(p.visible).toEqual(["oi", "ltp"]);
    expect(p.visible).not.toContain("buildup");
    expect(p.visible).not.toContain("oiBar");
    expect(matchPreset(["ltp", "oi"])).toBe("compact");
  });

  it("stores phone and desktop choices separately", () => {
    writeColumnPrefs({ preset: "greeks", visible: presetColumns("greeks") }, MOBILE_COLUMNS_KEY);
    expect(readColumnPrefs(MOBILE_COLUMNS_KEY, MOBILE_DEFAULT_PRESET).preset).toBe("greeks");
    expect(readColumnPrefs().preset).toBe("full"); // desktop default, untouched by the phone choice
    expect(localStorage.getItem(COLUMNS_KEY)).toBeNull();
  });

  it("folds the LTP change % into the LTP cell (no separate column)", () => {
    expect(PRESETS.oiFocus.columns).not.toContain("ltpChg" as never);
    localStorage.setItem(COLUMNS_KEY, JSON.stringify({ visible: ["ltpChg", "ltp", "iv"] }));
    expect(readColumnPrefs().visible).toEqual(["iv", "ltp"]);
  });
});

describe("row density and phone metric", () => {
  beforeEach(() => localStorage.clear());

  it("follows the app setting by default and remembers an explicit override", () => {
    expect(readDensity()).toBe("auto");
    writeDensity("compact");
    expect(localStorage.getItem(DENSITY_KEY)).toBe("compact");
    expect(readDensity()).toBe("compact");
    writeDensity("comfortable");
    expect(readDensity()).toBe("comfortable");
    writeDensity("auto");
    expect(localStorage.getItem(DENSITY_KEY)).toBeNull();
    expect(readDensity()).toBe("auto");
    localStorage.setItem(DENSITY_KEY, "bogus");
    expect(readDensity()).toBe("auto");
  });

  it("defaults phones to price and remembers OI", () => {
    expect(readPhoneMetric()).toBe("ltp");
    writePhoneMetric("oi");
    expect(readPhoneMetric()).toBe("oi");
  });
});

describe("column presets and custom order", () => {
  beforeEach(() => localStorage.clear());

  it("offers Essential, Greeks, OI focus and Full in the picker", () => {
    expect(PICKER_PRESETS.map((p) => PRESETS[p].label)).toEqual(["Essential", "Greeks", "OI focus", "Full"]);
    expect(matchPreset(presetColumns("essential"))).toBe("essential");
    expect(matchPreset(presetColumns("oiFocus"))).toBe("oiFocus");
  });

  it("reads an old Classic column set as OI focus", () => {
    localStorage.setItem(COLUMNS_KEY, JSON.stringify({ preset: "sensibull", visible: ["buildup", "oiChg", "oi", "oiBar", "iv", "ltp"] }));
    expect(readColumnPrefs().preset).toBe("oiFocus");
  });

  it("persists a custom order and draws columns in it", () => {
    let p = applyPreset("essential");
    p = moveColumn(p, "ltp", -1); // LTP before IV
    expect(p.preset).toBe("custom");
    expect(orderedColumns(p)).toEqual(["oiChg", "oi", "ltp", "iv"]);
    writeColumnPrefs(p);
    const back = readColumnPrefs();
    expect(back.preset).toBe("custom");
    expect(orderedColumns(back)).toEqual(["oiChg", "oi", "ltp", "iv"]);
    expect(visibleColumns(back.visible, back.order).map((c) => c.id)).toEqual(["oiChg", "oi", "ltp", "iv"]);
  });

  it("toggles columns, keeps one, and keeps the order", () => {
    let p = moveColumn(applyPreset("essential"), "oiChg", 1); // oi, oiChg, iv, ltp
    p = toggleColumn(p, "delta", true);
    expect(orderedColumns(p)).toEqual(["delta", "oi", "oiChg", "iv", "ltp"]);
    const one: ColumnPrefs = { preset: "custom", visible: ["ltp"] };
    expect(toggleColumn(one, "ltp", false)).toBe(one);
  });

  it("remembers the custom set while a preset is used, and brings it back", () => {
    const custom = toggleColumn(applyPreset("full"), "delta", true);
    const greeks = applyPreset("greeks", custom);
    expect(greeks.preset).toBe("greeks");
    writeColumnPrefs(greeks);
    const restored = applyCustom(readColumnPrefs());
    expect(restored.preset).toBe("custom");
    expect(restored.visible).toContain("delta");
  });

  it("resets the order back to the preset", () => {
    const moved = moveColumn(applyPreset("greeks"), "ltp", -1);
    expect(moved.preset).toBe("custom");
    expect(resetOrder(moved).preset).toBe("greeks");
  });

  it("ignores junk in a stored order", () => {
    localStorage.setItem(COLUMNS_KEY, JSON.stringify({ visible: ["iv", "ltp"], order: ["ltp", "nope", "ltp", 7] }));
    expect(orderedColumns(readColumnPrefs())).toEqual(["ltp", "iv"]);
  });
});

describe("view mode", () => {
  beforeEach(() => localStorage.clear());
  it("defaults to the table and remembers by strike", () => {
    expect(readViewMode()).toBe("expiration");
    writeViewMode("strike");
    expect(readViewMode()).toBe("strike");
    localStorage.setItem(VIEW_MODE_KEY, "bogus");
    expect(readViewMode()).toBe("expiration");
  });
});
