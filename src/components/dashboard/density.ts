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
  // Calm default: 16px card gaps, 20px card padding, 40px between sections.
  comfortable: { gap: "gap-4", stack: "space-y-4", pad: "p-5", padX: "px-5", headPad: "px-5 pt-4 pb-3", cell: "py-3", section: "pt-10 pb-4" },
} as const;

export function useDensityClasses() {
  return DENSITY[useDensity()];
}
