/** F&O stocks with the largest OI added or shed today, from the shared F&O stocks query. */
import { useMemo } from "react";
import { Link } from "react-router-dom";
import { useDashFno } from "@/components/dashboard/useDashboardData";
import { topByOiChange } from "@/lib/dashboards";
import { formatCompactIN } from "@/lib/options";
import { cn } from "@/lib/utils";
import { useReportSample } from "../context";
import type { WidgetProps } from "../types";
import { Row, WidgetEmpty, WidgetSkeleton } from "./util";
import { num, signedPct, str, toneOf } from "./format";

export default function OiMoversWidget({ settings }: WidgetProps) {
  const side = str(settings, "side", "added") === "shed" ? "shed" : "added";
  const rows = num(settings, "rows", 5);
  const q = useDashFno();
  useReportSample(q.isSample);
  const list = useMemo(() => topByOiChange(q.data?.allStocks ?? [], side, rows), [q.data, side, rows]);
  if (q.isLoading) return <WidgetSkeleton lines={rows > 4 ? 4 : rows} />;
  if (list.length === 0) return <WidgetEmpty text={side === "added" ? "No OI additions yet" : "No OI shed yet"} hint="OI change loads from NSE during market hours." />;
  return (
    <ul aria-label={side === "added" ? "Largest OI additions" : "Largest OI reductions"}>
      {list.map((s) => (
        <Row
          key={s.symbol}
          left={
            <Link to={`/option-chain?symbol=${encodeURIComponent(s.symbol)}`} className="rounded-chip font-medium hover:underline focus-visible:shadow-focus focus-visible:outline-none">
              {s.symbol}
            </Link>
          }
          right={
            <span className="flex items-baseline gap-3">
              <span className={cn("text-body-sm", toneOf(s.changePercent))}>{signedPct(s.changePercent)}</span>
              <span className={toneOf(s.oiChange)}>
                {s.oiChange! > 0 ? "+" : "\u2212"}
                {formatCompactIN(Math.abs(s.oiChange!))}
              </span>
            </span>
          }
        />
      ))}
    </ul>
  );
}
