import { createContext } from "react";

/**
 * True when the page header already says "Sample data". Intraday charts then drop their own
 * "Sample session" tag: one source tag per page (docs/DESIGN.md, "Honesty about data"). On a live
 * page a sample session still gets its tag, because its source differs from the page's.
 */
export const PageSampleContext = createContext(false);
