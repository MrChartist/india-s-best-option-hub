/** Tabs of the Expiry day page. The value is what `?tab=` holds in a link. */
export const EXPIRY_TABS = [
  { value: "decay", label: "Decay vs theory" },
  { value: "multi", label: "Multi-straddle" },
  { value: "hero", label: "Hero-zero" },
  { value: "oi", label: "OI walls & flow" },
  { value: "compare", label: "NIFTY vs SENSEX" },
  { value: "rules", label: "Rules" },
] as const;

export type ExpiryTab = (typeof EXPIRY_TABS)[number]["value"];
