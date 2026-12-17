/**
 * Plain-language copy for "live data is not connected" messages, shared by the banner, the
 * dashboard, Watchlist, Paper trading and Broker settings. User-facing text never names terminal
 * commands or environment variables (docs/DESIGN.md, "No developer text in the UI"); the setup
 * guide linked here has the details.
 */
import { BRAND } from "@/lib/brand/links";

/** The README's setup steps (Quick start). Opens outside the app. */
export const SETUP_GUIDE_URL = `${BRAND.repo}#quick-start`;

/** One sentence for "the proxy is not answering". */
export const PROXY_OFFLINE_HINT =
  "Run the Option Hub proxy on this computer (see Setup), or use the desktop app, which runs it for you.";
