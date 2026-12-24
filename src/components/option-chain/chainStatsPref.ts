/** Whether the headline panel shows its track and numbers. Open unless the user hid them. */
export const CHAIN_STATS_KEY = "mc_chain_stats_open_v2";
export function readStatsOpen(): boolean {
  try {
    return window.localStorage.getItem(CHAIN_STATS_KEY) !== "0";
  } catch {
    return true;
  }
}
export function writeStatsOpen(open: boolean): void {
  try {
    if (open) window.localStorage.removeItem(CHAIN_STATS_KEY);
    else window.localStorage.setItem(CHAIN_STATS_KEY, "0");
  } catch {
    /* private mode: keep the in-memory choice */
  }
}
