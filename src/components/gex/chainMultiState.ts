import type { ChainMultiHookData } from "@/hooks/useMarketData";

/** The parts of the multi-expiry query the GEX page reads (reported by ChainMultiGate). */
export interface ChainMultiState {
  data: ChainMultiHookData | undefined;
  isLoading: boolean;
  isError: boolean;
  isFetching: boolean;
  refetch: () => unknown;
}

const noop = () => undefined;

/** State while no multi-expiry query is mounted (the page is in "nearest" mode). */
export const IDLE_CHAIN_MULTI: ChainMultiState = { data: undefined, isLoading: false, isError: false, isFetching: false, refetch: noop };
