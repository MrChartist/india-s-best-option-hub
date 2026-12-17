/**
 * Small, typed writers for the Personalise page. Each goes through updatePreferences, so the record
 * is validated, persisted and broadcast (applyPreferences follows every change).
 */
import {
  DEFAULT_PREFERENCES,
  updatePreferences,
  type AppearancePrefs,
  type DefaultsPrefs,
  type Preferences,
  type ToolbarPrefs,
} from "@/lib/preferences";

export function setAppearance(patch: Partial<AppearancePrefs>): Preferences {
  return updatePreferences((p) => ({ ...p, appearance: { ...p.appearance, ...patch } }));
}

export function setDefaults(patch: Partial<DefaultsPrefs>): Preferences {
  return updatePreferences((p) => ({ ...p, defaults: { ...p.defaults, ...patch } }));
}

export function setToolbar(patch: Partial<ToolbarPrefs>): Preferences {
  return updatePreferences((p) => ({ ...p, toolbar: { ...p.toolbar, ...patch } }));
}

/** Sections of the preferences record the page can reset on their own. */
export type PrefsSection = "appearance" | "defaults" | "toolbar" | "nav";

/** Put one section back to its defaults, leaving the others alone. */
export function resetPrefsSection(section: PrefsSection): Preferences {
  return updatePreferences((p) => ({ ...p, [section]: structuredCloneSafe(DEFAULT_PREFERENCES[section]) }));
}

function structuredCloneSafe<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}
