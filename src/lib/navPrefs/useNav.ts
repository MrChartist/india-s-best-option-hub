/**
 * React access to the navigation part of the shared preferences, already checked against the
 * route list, plus one updater. Components never write `nav` without going through these rules.
 */
import { useMemo } from "react";
import { updatePreferences, usePreferences, type NavPrefs } from "@/lib/preferences";
import { cleanFavourites, cleanHidden, resolveMobileTabs } from "./navModel";

export interface ResolvedNav extends NavPrefs {
  /** The tab bar's pages after validation (2 to 4; the default when nothing valid is stored). */
  tabs: string[];
}

export function useNavPrefs(): ResolvedNav {
  const { nav } = usePreferences();
  return useMemo(
    () => ({
      favourites: cleanFavourites(nav.favourites),
      hidden: cleanHidden(nav.hidden),
      mobileTabs: nav.mobileTabs,
      tabs: resolveMobileTabs(nav.mobileTabs),
    }),
    [nav],
  );
}

/** Apply one of the pure navModel rules to the stored nav record. */
export function updateNav(fn: (nav: NavPrefs) => NavPrefs): void {
  updatePreferences((p) => {
    const clean: NavPrefs = { favourites: cleanFavourites(p.nav.favourites), hidden: cleanHidden(p.nav.hidden), mobileTabs: p.nav.mobileTabs };
    return { ...p, nav: fn(clean) };
  });
}
