/** One index: last price, day change and range. Reads the same index query as the Indices section. */
import { useDashIndices } from "@/components/dashboard/useDashboardData";
import { DASH, formatNumberIN, formatSigned } from "@/lib/options";
import { cn } from "@/lib/utils";
import { useReportSample } from "../context";
import type { WidgetProps } from "../types";
import { OpenLink, WidgetEmpty, WidgetSkeleton } from "./util";
import { fin, signedPct, str, toneOf } from "./format";

export default function IndexCardWidget({ settings }: WidgetProps) {
  const symbol = str(settings, "symbol", "NIFTY");
  const idx = useDashIndices();
  useReportSample(idx.isSample);
  if (idx.isLoading) return <WidgetSkeleton lines={2} />;
  const q = idx.data.data.find((i) => i.symbol === symbol);
  if (!q) return <WidgetEmpty text={`No quote for ${symbol} right now`} hint="Index quotes load from NSE during market hours." />;
  const range = fin(q.low) && fin(q.high) && q.high > 0 ? `${formatNumberIN(q.low, 2)} – ${formatNumberIN(q.high, 2)}` : DASH;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <p className="truncate text-body font-medium">{q.name}</p>
        <OpenLink to={`/option-chain?symbol=${encodeURIComponent(symbol)}`}>Chain</OpenLink>
      </div>
      <p className="font-num text-num-hero tabular-nums">{fin(q.ltp) && q.ltp > 0 ? formatNumberIN(q.ltp, 2) : DASH}</p>
      <p className={cn("font-num text-body tabular-nums", toneOf(q.change))}>
        {fin(q.change) ? formatSigned(q.change) : DASH} ({signedPct(q.changePercent)})
      </p>
      <p className="text-body-sm text-muted-foreground">Day range {range}</p>
    </div>
  );
}
