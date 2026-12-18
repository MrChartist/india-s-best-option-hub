import { useCallback, useSyncExternalStore } from "react";

/**
 * Open/closed state for a secondary section (stat strips, "How this works" notes) that the user can
 * show or hide, remembered on this device.
 *
 * Every section has its own id. Ids are validated (lower-case words joined by hyphens, at most 48
 * characters) so a typo or a computed id cannot write arbitrary keys into localStorage; an invalid
 * id still works, in memory only, and warns in development. The stored value is "1" (open) or "0"
 * (closed), under `mc_ui_open_<id>_v1`. Nothing is stored until the user flips the toggle, so a
 * section follows its default until then.
 *
 * All hooks that use the same id stay in step: within this tab through a small listener set, and
 * across tabs through the `storage` event.
 */

const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_ID = 48;
const PREFIX = "mc_ui_open_";
const SUFFIX = "_v1";

export function isValidToggleId(id: string): boolean {
  return typeof id === "string" && id.length > 0 && id.length <= MAX_ID && ID_RE.test(id);
}

/** The localStorage key for a section id, or null when the id is not valid. */
export function rememberedToggleKey(id: string): string | null {
  return isValidToggleId(id) ? `${PREFIX}${id}${SUFFIX}` : null;
}

const memory = new Map<string, boolean>();
const listeners = new Set<() => void>();
const warned = new Set<string>();

function notify() {
  for (const l of listeners) l();
}

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** The remembered choice for `id`: true, false, or null when the user has not chosen yet. */
export function readRememberedToggle(id: string): boolean | null {
  const key = rememberedToggleKey(id);
  const store = key ? storage() : null;
  if (key && store) {
    try {
      const v = store.getItem(key);
      // Storage is the source of truth when it works; anything but "1" / "0" means "not chosen".
      return v === "1" ? true : v === "0" ? false : null;
    } catch {
      /* storage blocked: fall through to memory */
    }
  }
  return memory.has(id) ? (memory.get(id) as boolean) : null;
}

export function writeRememberedToggle(id: string, open: boolean): void {
  memory.set(id, open);
  const key = rememberedToggleKey(id);
  if (!key) {
    if (import.meta.env?.DEV && !warned.has(id)) {
      warned.add(id);
      console.warn(`useRememberedToggle: "${id}" is not a valid section id; the choice is kept in memory only.`);
    }
  } else {
    try {
      storage()?.setItem(key, open ? "1" : "0");
    } catch {
      /* private mode or quota: the in-memory choice still holds for this tab */
    }
  }
  notify();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key.startsWith(PREFIX)) cb();
  };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

/**
 * `[open, setOpen, toggle]` for the section `id`. `defaultOpen` applies until the user chooses.
 * Default to collapsed where the page's main content is a table, chart or builder.
 */
export function useRememberedToggle(
  id: string,
  defaultOpen = false,
): [open: boolean, setOpen: (open: boolean) => void, toggle: () => void] {
  const get = useCallback(() => readRememberedToggle(id) ?? defaultOpen, [id, defaultOpen]);
  const open = useSyncExternalStore(subscribe, get, () => defaultOpen);
  const setOpen = useCallback((next: boolean) => writeRememberedToggle(id, next), [id]);
  const toggle = useCallback(() => writeRememberedToggle(id, !(readRememberedToggle(id) ?? defaultOpen)), [id, defaultOpen]);
  return [open, setOpen, toggle];
}

/** Test helper: forget the in-memory fallbacks. */
export function __resetRememberedToggles(): void {
  memory.clear();
  warned.clear();
}
