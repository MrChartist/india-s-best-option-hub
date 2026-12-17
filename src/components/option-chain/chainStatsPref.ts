/** Whether the summary tiles are shown. Collapsed by default so the chain gets the screen. */
export const CHAIN_STATS_KEY = "mc_chain_stats_open_v1";
export function readStatsOpen(): boolean {
  try {
    return window.localStorage.getItem(CHAIN_STATS_KEY) === "1";
  } catch {
    return false;
  }
}
export function writeStatsOpen(open: boolean): void {
  try {
    if (open) window.localStorage.setItem(CHAIN_STATS_KEY, "1");
    else window.localStorage.removeItem(CHAIN_STATS_KEY);
  } catch {
    /* private mode: keep the in-memory choice */
  }
}

