// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_PREFERENCES,
  PREFS_STORAGE_KEY,
  __resetPreferencesCache,
  getPreferences,
  resetPreferences,
  sanitizePreferences,
  subscribePreferences,
  updatePreferences,
} from "./preferences";

beforeEach(() => {
  localStorage.clear();
  __resetPreferencesCache();
});
afterEach(() => localStorage.clear());

describe("preferences", () => {
  it("defaults when nothing is stored or the record is corrupt", () => {
    expect(getPreferences()).toEqual(DEFAULT_PREFERENCES);
    localStorage.setItem(PREFS_STORAGE_KEY, "{not json");
    __resetPreferencesCache();
    expect(getPreferences()).toEqual(DEFAULT_PREFERENCES);
  });

  it("moves the old default accent to blue once, and keeps orange when it was chosen since", () => {
    expect(sanitizePreferences({ version: 1, appearance: { accent: "orange" } }).appearance.accent).toBe("blue");
    expect(sanitizePreferences({ version: 1, appearance: { accent: "teal" } }).appearance.accent).toBe("teal");
    expect(sanitizePreferences({ version: 2, appearance: { accent: "orange" } }).appearance.accent).toBe("orange");
  });

  it("repairs bad fields and keeps good ones", () => {
    const p = sanitizePreferences({
      appearance: { accent: "pink", density: "compact", textScale: 3 },
      defaults: { symbol: " banknifty ", landingPath: "javascript:alert(1)", refreshSec: 7 },
      nav: { favourites: ["/futures", "/futures", "bad", "/option-chain"], mobileTabs: ["/"] },
      toolbar: { clock: false, alerts: "yes" },
    });
    expect(p.appearance.accent).toBe("blue");
    expect(p.appearance.density).toBe("compact");
    expect(p.appearance.textScale).toBe(1);
    expect(p.defaults.symbol).toBe("BANKNIFTY");
    expect(p.defaults.landingPath).toBe("/");
    expect(p.defaults.refreshSec).toBe(0);
    expect(p.nav.favourites).toEqual(["/futures", "/option-chain"]);
    expect(p.nav.mobileTabs).toEqual([]);
    expect(p.toolbar.clock).toBe(false);
    expect(p.toolbar.alerts).toBe(true);
  });

  it("persists updates, notifies subscribers and resets", () => {
    let calls = 0;
    const off = subscribePreferences(() => calls++);
    updatePreferences((p) => ({ ...p, appearance: { ...p.appearance, density: "compact" } }));
    expect(JSON.parse(localStorage.getItem(PREFS_STORAGE_KEY)!).appearance.density).toBe("compact");
    expect(calls).toBe(1);
    resetPreferences();
    expect(getPreferences().appearance.density).toBe("comfortable");
    off();
  });
});
