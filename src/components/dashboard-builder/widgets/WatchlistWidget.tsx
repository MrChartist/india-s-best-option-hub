/** The active watchlist with price and change, from the shared index and F&O stock queries. */
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useDashFno, useDashIndices } from "@/components/dashboard/useDashboardData";
import { WATCHLIST_KEY, activeList, loadWatchlists } from "@/components/dashboard/watchlistModel";
import { DASH, formatNumberIN } from "@/lib/options";
import { cn } from "@/lib/utils";
import { useReportSample } from "../context";
import type { WidgetProps } from "../types";
import { OpenLink, Row, WidgetEmpty, WidgetSkeleton } from "./util";
import { fin, num, signedPct, toneOf } from "./format";

/** The active list, kept in step with the Watchlist page in this and other tabs. */
function useActiveWatchlist() {
  const [state, setState] = useState(() => loadWatchlists());
  useEffect(() => {
    const on = (e: StorageEvent) => {
      if (e.key === null || e.key === WATCHLIST_KEY) setState(loadWatchlists());
    };
    window.addEventListener("storage", on);
    return () => window.removeEventListener("storage", on);
  }, []);
  return activeList(state);
}

export default function WatchlistWidget({ settings }: WidgetProps) {
  const rows = num(settings, "rows", 8);
  const list = useActiveWatchlist();
  const idx = useDashIndices();
  const fno = useDashFno();
  useReportSample(idx.isSample || fno.isSample);
  const quotes = useMemo(() => {
    const m = new Map<string, { ltp: number; changePercent: number }>();
    for (const i of idx.data.data) m.set(i.symbol, i);
    for (const s of fno.data?.allStocks ?? []) m.set(s.symbol, s);
    return m;
  }, [idx.data, fno.data]);

  if (idx.isLoading && fno.isLoading) return <WidgetSkeleton lines={4} />;
  if (list.symbols.length === 0) return <WidgetEmpty text="This watchlist is empty" action={<OpenLink to="/watchlist">Add symbols</OpenLink>} />;
  const shown = list.symbols.slice(0, rows);
  return (
    <div className="space-y-2">
      <ul aria-label={`Watchlist ${list.name}`}>
        {shown.map((sym) => {
          const q = quotes.get(sym);
          return (
            <Row
              key={sym}
              left={
                <Link to={`/option-chain?symbol=${encodeURIComponent(sym)}`} className="rounded-chip font-medium hover:underline focus-visible:shadow-focus focus-visible:outline-none">
                  {sym}
                </Link>
              }
              right={
                <span className="flex items-baseline gap-3">
                  <span>{q && fin(q.ltp) && q.ltp > 0 ? formatNumberIN(q.ltp, 2) : DASH}</span>
                  <span className={cn("w-16 text-body-sm", toneOf(q?.changePercent))}>{signedPct(q?.changePercent)}</span>
                </span>
              }
            />
          );
        })}
      </ul>
      <OpenLink to="/watchlist">{list.symbols.length > shown.length ? `All ${formatNumberIN(list.symbols.length)} symbols` : "Watchlist"}</OpenLink>
    </div>
  );
}
