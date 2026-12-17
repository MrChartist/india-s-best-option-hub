import { useSyncExternalStore } from "react";
import { isLiveTradingEnabled, subscribeLiveTrading } from "@/lib/brokerConfig";

/** The Live Trading switch, kept current when it is toggled on another page or in another tab. */
export function useLiveTradingEnabled(): boolean {
  return useSyncExternalStore(subscribeLiveTrading, isLiveTradingEnabled, () => false);
}
