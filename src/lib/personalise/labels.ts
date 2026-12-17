/** Sentence-case labels shared by the Personalise page (kept out of component files for fast refresh). */
import type { AccentId, RefreshSec, ToolbarPrefs } from "@/lib/preferences";

export const ACCENT_LABELS: Record<AccentId, string> = {
  orange: "Orange",
  blue: "Blue",
  teal: "Teal",
  violet: "Violet",
  graphite: "Graphite",
};

export function refreshLabel(sec: RefreshSec): string {
  if (sec === 0) return "Automatic";
  return sec < 60 ? `Every ${sec} s` : "Every minute";
}

export const TOOLBAR_WIDGETS: { key: keyof ToolbarPrefs; label: string; description: string }[] = [
  { key: "clock", label: "Clock and expiry countdown", description: "IST time and days to the next NIFTY expiry." },
  { key: "marketStatus", label: "Market status", description: "Open, pre-open or closed." },
  { key: "sourcePill", label: "Data source", description: "Live, delayed or sample." },
  { key: "refresh", label: "Refresh button", description: "The R key still refreshes when it is hidden." },
  { key: "alerts", label: "Alerts button", description: "The Alerts page stays in the sidebar and on ⌘K." },
];
