/**
 * Hand-offs to the Strategy builder: the editable ?legs= link (the same basket format the option
 * chain and margin calculator use) and a pin in the builder's compare panel.
 */
import type { Leg } from "@/lib/options";
import { encodeLegsParam, toBuilderLegs } from "@/lib/strategy/state";
import { addPin, loadPins, makePin, savePins, type ComparePin } from "@/lib/strategyLab/compare";

export const STRATEGY_BUILDER_PATH = "/strategy-builder";

/**
 * "/strategy-builder?legs=…&from=ideas&name=…": opens the legs as an editable strategy, entry prices
 * included. `from` and `name` let the builder say where the legs came from ("Loaded 2 legs from Ideas:
 * Bear put spread") instead of calling them the user's basket.
 */
export function builderUrl(legs: Leg[], name?: string): string {
  const label = name?.trim() ? `&name=${encodeURIComponent(name.trim().slice(0, 80))}` : "";
  return `${STRATEGY_BUILDER_PATH}?legs=${encodeLegsParam(legs)}&from=ideas${label}`;
}

/** Pin an idea to the builder's compare panel (up to three; the oldest drops off). Returns the new pins. */
export function pinIdeaToCompare(o: { name: string; symbol: string; legs: Leg[]; at?: number }): ComparePin[] {
  const next = addPin(loadPins(), makePin({ name: o.name, symbol: o.symbol, origin: "ideas", legs: toBuilderLegs(o.legs), at: o.at }));
  savePins(next);
  return next;
}
