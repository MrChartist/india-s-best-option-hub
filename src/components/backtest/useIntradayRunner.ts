/**
 * Loads this device's recorded chain snapshots and runs the intraday backtest. Cancelled on unmount.
 * Nothing is fetched and nothing is generated: with no recording the result says so and is empty.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { runIntraday, type IntradayConfig, type IntradayOutput } from "@/lib/backtest";
import { loadIntradaySnapshots } from "@/lib/backtest/intradayData";

export interface IntradayResult {
  output: IntradayOutput;
  symbolsRecorded: string[];
  settings: IntradayConfig;
}

export type IntradayState = { status: "idle" } | { status: "loading"; done: number; total: number } | { status: "running" } | { status: "error"; message: string };

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export function useIntradayRunner() {
  const [state, setState] = useState<IntradayState>({ status: "idle" });
  const [result, setResult] = useState<IntradayResult | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setState({ status: "idle" });
  }, []);

  const run = useCallback(async (settings: IntradayConfig) => {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setState({ status: "loading", done: 0, total: 0 });
    try {
      const load = await loadIntradaySnapshots(settings.symbol, { signal: ac.signal, onProgress: (done, total) => setState({ status: "loading", done, total }) });
      if (ac.signal.aborted) return;
      setState({ status: "running" });
      await tick();
      if (ac.signal.aborted) return;
      const output = runIntraday(settings, load.snapshots);
      setResult({ output, symbolsRecorded: load.symbolsRecorded, settings });
      setState({ status: "idle" });
    } catch (err) {
      if (ac.signal.aborted) return;
      setState({ status: "error", message: err instanceof Error ? err.message : "The intraday backtest could not finish" });
    } finally {
      if (abortRef.current === ac) abortRef.current = null;
    }
  }, []);

  return { state, result, run, cancel };
}
