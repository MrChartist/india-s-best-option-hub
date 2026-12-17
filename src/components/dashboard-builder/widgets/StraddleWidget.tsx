/** Today's ATM straddle premium and the range it implies, from the live chain query. */
import { useMemo } from "react";
import { useLiveOptionChain } from "@/hooks/useMarketData";
import { DASH, atmStraddle, formatDateIST, formatNumberIN, formatPct, formatStrike } from "@/lib/options";
import { useReportSample } from "../context";
import type { WidgetProps } from "../types";
import { OpenLink, Stat, WidgetEmpty, WidgetSkeleton } from "./util";
import { fin, str } from "./format";

export default function StraddleWidget({ settings }: WidgetProps) {
  const symbol = str(settings, "symbol", "NIFTY");
  const expiry = str(settings, "expiry") || undefined;
  const { data, isLoading } = useLiveOptionChain(symbol, expiry);
  useReportSample(data?.source === "sample");
  const s = useMemo(() => (data && data.chain.length > 0 && data.spotPrice > 0 ? atmStraddle(data.chain, data.spotPrice) : null), [data]);
  if (isLoading) return <WidgetSkeleton lines={2} />;
  if (!s || !data || !fin(s.straddle)) return <WidgetEmpty text={`No ATM straddle for ${symbol}`} hint="It needs call and put prices at the money." />;
  return (
    <div className="space-y-2">
      <dl className="grid grid-cols-2 gap-3">
        <Stat label={`${formatStrike(s.strike)} straddle`} value={formatNumberIN(s.straddle, 2)} hero hint={fin(s.straddlePct) ? `${formatPct(s.straddlePct)} of spot` : undefined} />
        <Stat label="Implied range" value={`${formatStrike(s.lower)} – ${formatStrike(s.upper)}`} hint={data.expiry ? `Expiry ${formatDateIST(data.expiry)}` : DASH} />
      </dl>
      <OpenLink to={`/straddles?symbol=${encodeURIComponent(symbol)}`}>Straddles</OpenLink>
    </div>
  );
}
