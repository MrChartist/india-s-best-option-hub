/** PCR and max pain for the nearest expiry, from the same 30 s summary chain as Key market metrics. */
import { useDashChain } from "@/components/dashboard/useDashChain";
import { DASH, formatNumberIN, formatPoints, formatStrike } from "@/lib/options";
import { useReportSample } from "../context";
import type { WidgetProps } from "../types";
import { OpenLink, Stat, WidgetEmpty, WidgetSkeleton } from "./util";
import { str } from "./format";

export default function PcrMaxPainWidget({ settings }: WidgetProps) {
  const symbol = str(settings, "symbol", "NIFTY");
  const q = useDashChain(symbol);
  useReportSample(q.data?.source === "sample");
  if (q.isLoading) return <WidgetSkeleton lines={2} />;
  const d = q.data;
  if (!d || d.chain.length === 0) return <WidgetEmpty text={`No option chain for ${symbol}`} hint="Check the symbol in this widget's settings." />;
  const pcr = d.totalCEOI > 0 ? d.totalPEOI / d.totalCEOI : NaN;
  const mp = d.maxPain > 0 ? d.maxPain : NaN;
  const gap = Number.isFinite(mp) && d.spotPrice > 0 ? mp - d.spotPrice : NaN;
  return (
    <div className="space-y-2">
      <dl className="grid grid-cols-2 gap-3">
        <Stat label={`${symbol} PCR (OI)`} value={Number.isFinite(pcr) ? formatNumberIN(pcr, 2) : DASH} hero />
        <Stat label="Max pain" value={Number.isFinite(mp) ? formatStrike(mp) : DASH} hint={Number.isFinite(gap) ? `${formatPoints(gap)} pts from spot` : undefined} hero />
      </dl>
      <OpenLink to={`/max-pain-pcr?symbol=${encodeURIComponent(symbol)}`}>Max pain and PCR</OpenLink>
    </div>
  );
}
