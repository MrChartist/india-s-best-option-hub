import type { Tone } from "@/components/ui/icon-tile";
import type { RouteGroup } from "@/lib/routes";

/**
 * One colour per menu group, used wherever a page is named by its icon (left menu, phone tab bar,
 * dashboard shortcuts), so a group can be found by colour. Never used for gain or loss.
 */
export const GROUP_TONE: Record<RouteGroup, Tone> = {
  Markets: "blue",
  "Chain & OI": "indigo",
  Volatility: "purple",
  Positioning: "teal",
  Strategy: "orange",
  Trade: "green",
  Portfolio: "pink",
  Learn: "blue",
  Settings: "slate",
};
