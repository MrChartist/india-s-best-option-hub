/** IV rank and IV percentile for one symbol, from the same hook as the Volatility page. */
import { useIvRank } from "@/components/volatility/useVolatility";
import { DASH, formatNumberIN } from "@/lib/options";
import { useReportSample } from "../context";
import type { WidgetProps } from "../types";
import { OpenLink, Stat, WidgetEmpty, WidgetSkeleton } from "./util";
import { fin, str } from "./format";

export default function IvRankWidget({ settings }: WidgetProps) {
  const symbol = str(settings, "symbol", "NIFTY");
  const r = useIvRank(symbol);
  useReportSample(r.historyIsSample || r.currentIsSample);
  if (r.isLoading) return <WidgetSkeleton lines={2} />;
  const s = r.stats;
  if (s.insufficient || !fin(s.ivRank)) {
    return <WidgetEmpty text={`Not enough IV history for ${symbol} yet`} hint={`${formatNumberIN(s.n)} of 20 days recorded.`} action={<OpenLink to={`/volatility?symbol=${encodeURIComponent(symbol)}`}>Volatility</OpenLink>} />;
  }
  return (
    <div className="space-y-2">
      <dl className="grid grid-cols-2 gap-3">
        <Stat label="IV rank" value={formatNumberIN(s.ivRank, 0)} hero hint={`${r.currentLabel} ${fin(r.current) && r.current > 0 ? formatNumberIN(r.current, 1) : DASH}`} />
        <Stat label="IV percentile" value={fin(s.ivPercentile) ? formatNumberIN(s.ivPercentile, 0) : DASH} hero hint={`1Y range ${formatNumberIN(s.low, 1)} – ${formatNumberIN(s.high, 1)}`} />
      </dl>
      <OpenLink to={`/volatility?symbol=${encodeURIComponent(symbol)}`}>Volatility</OpenLink>
    </div>
  );
}
