// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formatNumberIN, getNumberGrouping, setNumberGrouping } from "@/lib/options/format";
import {
  DEFAULT_PREFERENCES,
  __resetPreferencesCache,
  sanitizePreferences,
  updatePreferences,
  type Preferences,
} from "@/lib/preferences";
import { APPLIED_ATTRIBUTES, applyPreferences, startApplyingPreferences } from "../apply";
import { resetPrefsSection, setAppearance, setDefaults, setToolbar } from "../actions";

const root = () => document.documentElement;

beforeEach(() => {
  localStorage.clear();
  __resetPreferencesCache();
  for (const a of APPLIED_ATTRIBUTES) root().removeAttribute(a);
  root().style.removeProperty("--text-scale");
});
afterEach(() => {
  setNumberGrouping("indian");
  localStorage.clear();
});

describe("sanitize (appearance fields)", () => {
  it("keeps valid choices and repairs invalid ones", () => {
    const p = sanitizePreferences({
      appearance: { accent: "violet", density: "compact", textScale: 1.2, corners: "square", motion: "full", numberGrouping: "plain", showPoints: false },
    });
    expect(p.appearance).toEqual({
      accent: "violet",
      density: "compact",
      textScale: 1.2,
      corners: "square",
      motion: "full",
      numberGrouping: "plain",
      showPoints: false,
    });
    const bad = sanitizePreferences({ appearance: { accent: "#ff0000", textScale: 2, corners: 3, numberGrouping: "roman" } });
    expect(bad.appearance).toEqual(DEFAULT_PREFERENCES.appearance);
  });
});

describe("applyPreferences", () => {
  it("sets data attributes, the text scale and the number grouping on <html>", () => {
    const prefs: Preferences = {
      ...DEFAULT_PREFERENCES,
      appearance: { ...DEFAULT_PREFERENCES.appearance, accent: "teal", density: "compact", textScale: 1.1, corners: "soft", motion: "reduced", numberGrouping: "international", showPoints: false },
    };
    applyPreferences(prefs);
    expect(root().getAttribute("data-accent")).toBe("teal");
    expect(root().getAttribute("data-density")).toBe("compact");
    expect(root().getAttribute("data-corners")).toBe("soft");
    expect(root().getAttribute("data-motion")).toBe("reduced");
    expect(root().getAttribute("data-show-points")).toBe("false");
    expect(root().style.getPropertyValue("--text-scale")).toBe("1.1");
    expect(getNumberGrouping()).toBe("international");
    expect(formatNumberIN(123456)).toBe("123,456");
  });

  it("sanitises what it is given and leaves other attributes alone", () => {
    root().setAttribute("data-palette", "cvd");
    applyPreferences({ appearance: { accent: "neon", textScale: 9 } } as unknown as Preferences);
    expect(root().getAttribute("data-accent")).toBe("orange");
    expect(root().style.getPropertyValue("--text-scale")).toBe("1");
    expect(root().getAttribute("data-palette")).toBe("cvd");
    root().removeAttribute("data-palette");
  });

  it("works without a document root (pure callers) and still sets the grouping", () => {
    applyPreferences({ ...DEFAULT_PREFERENCES, appearance: { ...DEFAULT_PREFERENCES.appearance, numberGrouping: "plain" } }, null);
    expect(getNumberGrouping()).toBe("plain");
  });

  it("follows every change once started, and the section writers update the record", () => {
    const stop = startApplyingPreferences();
    expect(root().getAttribute("data-accent")).toBe("orange");
    setAppearance({ accent: "blue", corners: "square" });
    expect(root().getAttribute("data-accent")).toBe("blue");
    expect(root().getAttribute("data-corners")).toBe("square");
    updatePreferences((p) => ({ ...p, appearance: { ...p.appearance, textScale: 0.9 } }));
    expect(root().style.getPropertyValue("--text-scale")).toBe("0.9");
    setDefaults({ symbol: "banknifty" });
    setToolbar({ clock: false });
    const stored = JSON.parse(localStorage.getItem("mc_prefs_v1") ?? "{}");
    expect(stored.defaults.symbol).toBe("BANKNIFTY");
    expect(stored.toolbar.clock).toBe(false);
    resetPrefsSection("appearance");
    expect(root().getAttribute("data-accent")).toBe("orange");
    expect(JSON.parse(localStorage.getItem("mc_prefs_v1") ?? "{}").toolbar.clock).toBe(false);
    stop();
    setAppearance({ accent: "violet" });
    expect(root().getAttribute("data-accent")).toBe("orange");
  });
});
