/**
 * Where the app is running. The same React UI ships on the web, as Tauri v2 desktop apps (macOS,
 * Windows) and as native mobile apps (iOS / iPadOS, Android; Tauri mobile or a Capacitor wrapper).
 *
 * On the plain web every flag is off (`platformOS` is null): browsers get the web layout no matter
 * which OS they run on. Inside a native shell, `applyPlatformAttributes()` marks <html> with
 * `data-shell="desktop" | "mobile"` and `data-os="macos" | "windows" | "ios" | "android"`, which
 * the CSS in src/index.css uses for title-bar drag regions and swappable window materials (e.g.
 * Windows Mica). `data-titlebar="overlay"` marks a window whose web content runs under the title
 * bar, so the toolbar must leave room for the window controls: today only the macOS app
 * (src-tauri/tauri.conf.json, titleBarStyle "Overlay", traffic lights drawn over the page). The
 * Windows app keeps its native title bar until custom caption buttons land, so it gets no overlay.
 */

export type PlatformOS = "macos" | "windows" | "ios" | "android";

/** The parts of `window` / `navigator` the detection reads (injectable for tests). */
export interface PlatformEnv {
  window?: { __TAURI_INTERNALS__?: unknown; __TAURI__?: unknown; Capacitor?: { isNativePlatform?: () => boolean } };
  navigator?: {
    userAgentData?: { platform?: string };
    platform?: string;
    userAgent?: string;
    maxTouchPoints?: number;
  };
}

function defaultEnv(): PlatformEnv {
  return {
    window: typeof window === "undefined" ? undefined : (window as unknown as PlatformEnv["window"]),
    navigator: typeof navigator === "undefined" ? undefined : (navigator as unknown as PlatformEnv["navigator"]),
  };
}

/** True inside a native wrapper (Tauri desktop or mobile, Capacitor). False in a browser. */
export function detectNativeShell(env: PlatformEnv = defaultEnv()): boolean {
  const w = env.window;
  if (!w) return false;
  if (w.__TAURI_INTERNALS__ !== undefined || w.__TAURI__ !== undefined) return true;
  return typeof w.Capacitor?.isNativePlatform === "function" && w.Capacitor.isNativePlatform() === true;
}

/** The host OS from userAgentData / platform / userAgent, regardless of shell. */
export function detectOS(env: PlatformEnv = defaultEnv()): PlatformOS | null {
  const nav = env.navigator;
  if (!nav) return null;
  const hint = `${nav.userAgentData?.platform ?? ""} ${nav.platform ?? ""} ${nav.userAgent ?? ""}`.toLowerCase();
  if (/android/.test(hint)) return "android";
  if (/iphone|ipad|ipod|\bios\b/.test(hint)) return "ios";
  // iPadOS 13+ reports itself as a Mac; a touch screen gives it away.
  if (/mac/.test(hint)) return (nav.maxTouchPoints ?? 0) > 1 ? "ios" : "macos";
  if (/win/.test(hint)) return "windows";
  return null;
}

/** OS of the native shell, or null on the plain web. */
export function detectPlatformOS(env: PlatformEnv = defaultEnv()): PlatformOS | null {
  return detectNativeShell(env) ? detectOS(env) : null;
}

/** True only in the macOS / Windows desktop app. */
export function detectDesktopShell(env: PlatformEnv = defaultEnv()): boolean {
  const os = detectPlatformOS(env);
  return os === "macos" || os === "windows";
}

export const platformOS: PlatformOS | null = detectPlatformOS();
export const isDesktopShell: boolean = platformOS === "macos" || platformOS === "windows";
export const isMobileShell: boolean = platformOS === "ios" || platformOS === "android";

/**
 * True when the native window draws its controls over the web content (no native title bar), so
 * the toolbar must reserve room for them. Only the macOS desktop app does this today; when the
 * Windows app switches to custom caption buttons, add "windows" here.
 */
export function hasOverlayTitlebar(os: PlatformOS | null = platformOS): boolean {
  return os === "macos";
}

/**
 * Sets data-shell / data-os (and data-titlebar="overlay" where the window controls sit over the
 * page) on <html> when running inside a native shell; a no-op on the web.
 */
export function applyPlatformAttributes(
  root: HTMLElement | undefined = typeof document === "undefined" ? undefined : document.documentElement,
  os: PlatformOS | null = platformOS,
): void {
  if (!root || !os) return;
  root.dataset.shell = os === "macos" || os === "windows" ? "desktop" : "mobile";
  root.dataset.os = os;
  if (hasOverlayTitlebar(os)) root.dataset.titlebar = "overlay";
  else delete root.dataset.titlebar;
}
