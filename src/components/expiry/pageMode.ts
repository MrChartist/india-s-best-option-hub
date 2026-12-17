import { createContext } from "react";
import type { SessionMode } from "./useExpirySession";

/**
 * The page header's session mode. A section badge (`ModeBadge section`) with the same mode renders
 * nothing: one source tag per page, and a section keeps its own tag only when its source differs
 * (docs/DESIGN.md, "Honesty about data").
 */
export const PageModeContext = createContext<SessionMode | null>(null);
