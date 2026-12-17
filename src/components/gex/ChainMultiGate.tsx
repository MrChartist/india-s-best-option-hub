import { useEffect } from "react";
import { useChainMulti } from "@/hooks/useMarketData";
import { IDLE_CHAIN_MULTI, type ChainMultiState } from "./chainMultiState";

/**
 * Mounts the multi-expiry chain query only while it is rendered and reports its state upward.
 *
 * The all-expiries fetch costs the proxy one Dhan option-chain request per expiry on a queue that
 * allows one request every 3 s, so GEX renders this gate only in "All expiries" mode: in "nearest"
 * mode there is no observer and nothing polls. Switching back reads React Query's cache at once.
 */
export function ChainMultiGate({ symbol, onChange }: { symbol: string; onChange: (s: ChainMultiState) => void }) {
  const q = useChainMulti(symbol, "all");
  const { data, isLoading, isError, isFetching, refetch } = q;
  useEffect(() => {
    onChange({ data, isLoading, isError, isFetching, refetch });
  }, [data, isLoading, isError, isFetching, refetch, onChange]);
  useEffect(() => () => onChange(IDLE_CHAIN_MULTI), [onChange]);
  return null;
}
