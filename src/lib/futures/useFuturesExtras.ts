/** React hooks for the Futures page's scanner, lot sizes and intraday chart. */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { proxyGet } from "@/lib/api/proxyClient";
import { fetchHistorical } from "@/hooks/useChartData";
import { getLotSize, previousTradingDay } from "@/lib/options";
import { parseBhavRows } from "@/lib/screener/metrics";
import type { FuturesMode, SymbolSnapshot } from "./api";
import { parseLotSizes } from "./contract";
import { buildFuturesView } from "./model";
import { sampleIntraday, sampleScanAsync } from "./sampleExtras";
import { scanFromBhav, scanRowFromView, type ScanRow } from "./scan";
import type { IntradayCandle } from "./vwap";

/** NSE's current lot sizes (fo_mktlots.csv). Empty map when the proxy is unreachable. */
export function useLotSizes(enabled: boolean) {
  return useQuery({
    queryKey: ["futures", "lot-sizes"],
    queryFn: async ({ signal }) => parseLotSizes((await proxyGet<unknown>("/api/x/lot-sizes", undefined, { signal })).data),
    enabled,
    staleTime: 6 * 3600_000,
    gcTime: 12 * 3600_000,
    refetchOnWindowFocus: false,
    retry: 0,
  });
}

export type ScanCoverage = "market" | "overview" | "sample";

export interface ScanResult {
  rows: ScanRow[];
  coverage: ScanCoverage;
  date: string | null;
}

/** Whole-market rows keep OI in quantity until lot sizes are known; convert to contracts here. */
export function toContracts(rows: readonly ScanRow[], lotOf: (symbol: string, expiry: string) => number | undefined): ScanRow[] {
  return rows.map((r) => {
    const lot = lotOf(r.symbol, r.expiry);
    const ok = typeof lot === "number" && Number.isFinite(lot) && lot > 0;
    return {
      ...r,
      oi: ok && r.oi !== null ? Math.round(r.oi / lot) : null,
      chgOi: ok && r.chgOi !== null ? Math.round(r.chgOi / lot) : null,
    };
  });
}

/** Rows from the overview's saved snapshots (stocks only), when the whole-market file is unavailable. */
export function scanFromSnapshots(snapshots: readonly SymbolSnapshot[], stocks: ReadonlySet<string>): ScanRow[] {
  const out: ScanRow[] = [];
  for (const s of snapshots) {
    if (!stocks.has(s.symbol) || !s.latest) continue;
    const row = scanRowFromView(buildFuturesView(s.latest, s.prev));
    if (row) out.push(row);
  }
  return out;
}

/**
 * Build-up scan across F&O stocks. Live: the whole-market NSE F&O bhavcopy for the overview's
 * trade date and the session before, filtered to the near monthly expiry. Falls back to the
 * overview's stocks when the file cannot be fetched; sample mode uses the sample generator.
 */
export function useFuturesScan(opts: {
  mode: FuturesMode | null;
  date: string | null;
  expiry: string | null;
  snapshots: readonly SymbolSnapshot[];
  stocks: ReadonlySet<string>;
  lots: Map<string, number> | undefined;
}) {
  const { mode, date, expiry, snapshots, stocks, lots } = opts;
  const q = useQuery({
    queryKey: ["futures", "scan", mode, date, expiry],
    enabled: mode !== null && !!date,
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
    refetchOnWindowFocus: false,
    retry: 0,
    queryFn: async ({ signal }): Promise<ScanResult> => {
      if (mode === "sample") return { rows: await sampleScanAsync(date!), coverage: "sample", date };
      const prevDate = previousTradingDay(date!);
      const get = (d: string) =>
        proxyGet<unknown>("/api/x/bhavcopy-fo", { date: d, expiry: expiry ?? undefined }, { signal, timeoutMs: 60000 });
      const [now, before] = await Promise.all([get(date!), get(prevDate)]);
      const latestRows = parseBhavRows(now.data);
      if (latestRows && latestRows.some((r) => r.type === "FUT")) {
        // Keep quantity here (lot 1); converted to contracts below once lot sizes are known.
        const rows = scanFromBhav(latestRows, parseBhavRows(before.data), date!, prevDate, () => 1);
        if (rows.length > 0) return { rows, coverage: "market", date };
      }
      return { rows: scanFromSnapshots(snapshots, stocks), coverage: "overview", date };
    },
  });
  const data = useMemo((): ScanResult | undefined => {
    if (!q.data || q.data.coverage !== "market") return q.data;
    const lotOf = (symbol: string, exp: string) => getLotSize(symbol, exp) ?? lots?.get(symbol);
    return { ...q.data, rows: toContracts(q.data.rows, lotOf) };
  }, [q.data, lots]);
  return { data, isLoading: q.isLoading, isError: q.isError };
}

export type IntradaySource = "underlying" | "sample" | "none";

/**
 * Intraday candles for the chart. Exchange futures candles are not in the data layer, so live
 * mode charts the underlying's 15-minute candles (Dhan or Yahoo through the proxy); sample mode
 * generates one labelled sample session that closes at the near future's price.
 */
export function useIntraday(symbol: string, mode: FuturesMode | null, sampleDate: string | null, sampleClose: number | null) {
  return useQuery({
    queryKey: ["futures", "intraday", symbol, mode, sampleDate, sampleClose],
    enabled: mode !== null,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: 0,
    queryFn: async (): Promise<{ candles: IntradayCandle[]; source: IntradaySource }> => {
      if (mode === "sample") {
        const c = sampleDate && sampleClose ? sampleIntraday(symbol, sampleDate, sampleClose) : [];
        return { candles: c, source: c.length ? "sample" : "none" };
      }
      const candles = await fetchHistorical(symbol, "1W");
      return { candles, source: candles.length ? "underlying" : "none" };
    },
  });
}
