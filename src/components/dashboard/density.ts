import { createContext, useContext } from "react";
import type { Density } from "./dashboardModel";

/** Dashboard density, provided by src/pages/Index.tsx. */
export const DensityContext = createContext<Density>("comfortable");

export function useDensity(): Density {
  return useContext(DensityContext);
}

/** Class sets that change with density. `compact` stays as the power-user mode. */
export const DENSITY = {
  compact: { gap: "gap-2", stack: "space-y-2", pad: "p-3", padX: "px-3", headPad: "px-3 pt-2.5 pb-2", cell: "py-1", section: "pt-3 pb-1.5" },
  // Default terminal rhythm: 16px card gaps, 16px card padding, 16px (+ the 12px row gap) above a section title.
  comfortable: { gap: "gap-4", stack: "space-y-4", pad: "p-4", padX: "px-4", headPad: "px-4 pt-3.5 pb-2.5", cell: "py-2.5", section: "pt-4 pb-2.5" },
} as const;

export function useDensityClasses() {
  return DENSITY[useDensity()];
}
