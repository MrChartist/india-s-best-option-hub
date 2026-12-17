// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { applyPlatformAttributes, detectDesktopShell, detectNativeShell, detectOS, detectPlatformOS, hasOverlayTitlebar } from "@/lib/platform";

const tauri = { __TAURI_INTERNALS__: {} };

describe("platform detection", () => {
  it("reports nothing on the plain web, whatever the OS", () => {
    const env = { window: {}, navigator: { platform: "MacIntel", userAgent: "Mozilla/5.0 (Macintosh)" } };
    expect(detectNativeShell(env)).toBe(false);
    expect(detectPlatformOS(env)).toBeNull();
    expect(detectDesktopShell(env)).toBe(false);
  });

  it("detects the Tauri desktop shell on macOS and Windows", () => {
    expect(detectPlatformOS({ window: tauri, navigator: { userAgentData: { platform: "macOS" } } })).toBe("macos");
    expect(detectPlatformOS({ window: tauri, navigator: { platform: "Win32" } })).toBe("windows");
    expect(detectDesktopShell({ window: tauri, navigator: { platform: "Win32" } })).toBe(true);
  });

  it("detects mobile shells, including iPadOS posing as a Mac", () => {
    const cap = { Capacitor: { isNativePlatform: () => true } };
    expect(detectPlatformOS({ window: cap, navigator: { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)" } })).toBe("ios");
    expect(detectPlatformOS({ window: tauri, navigator: { platform: "MacIntel", maxTouchPoints: 5 } })).toBe("ios");
    expect(detectPlatformOS({ window: tauri, navigator: { userAgent: "Mozilla/5.0 (Linux; Android 15)" } })).toBe("android");
    expect(detectDesktopShell({ window: cap, navigator: { userAgent: "iPhone" } })).toBe(false);
  });

  it("returns null for an unknown OS", () => {
    expect(detectOS({ navigator: { platform: "Linux x86_64", userAgent: "X11" } })).toBeNull();
  });

  it("marks <html> only inside a native shell", () => {
    const root = document.createElement("html");
    applyPlatformAttributes(root, null);
    expect(root.dataset.shell).toBeUndefined();
    applyPlatformAttributes(root, "windows");
    expect(root.dataset.shell).toBe("desktop");
    expect(root.dataset.os).toBe("windows");
    applyPlatformAttributes(root, "ios");
    expect(root.dataset.shell).toBe("mobile");
    expect(root.dataset.os).toBe("ios");
  });

  it("marks an overlay title bar only for the macOS desktop app", () => {
    expect(hasOverlayTitlebar("macos")).toBe(true);
    expect(hasOverlayTitlebar("windows")).toBe(false);
    expect(hasOverlayTitlebar("ios")).toBe(false);
    expect(hasOverlayTitlebar(null)).toBe(false);

    const root = document.createElement("html");
    applyPlatformAttributes(root, null);
    expect(root.dataset.titlebar).toBeUndefined();
    applyPlatformAttributes(root, "macos");
    expect(root.dataset.titlebar).toBe("overlay");
    // Windows keeps its native title bar (and caption buttons) for now: no reserved space.
    applyPlatformAttributes(root, "windows");
    expect(root.dataset.titlebar).toBeUndefined();
    applyPlatformAttributes(root, "ios");
    expect(root.dataset.titlebar).toBeUndefined();
  });
});
