/** Call wall, put wall and gamma flip for the nearest expiry, with the GEX page's stored convention. */
import { useMemo } from "react";
import { useGexConvention } from "@/components/gex/useGexConvention";
import { useLiveOptionChain } from "@/hooks/useMarketData";
import { buildGexView, inferOiUnit } from "@/lib/gexData";
import { DASH, formatPoints, formatStrike } from "@/lib/options";
import { useReportSample } from "../context";
import type { WidgetProps } from "../types";
import { OpenLink, Stat, WidgetEmpty, WidgetSkeleton } from "./util";
import { fin, str } from "./format";

const level = (v: number | null | undefined) => (fin(v) && v > 0 ? formatStrike(v) : DASH);

export default function GexWallsWidget({ settings }: WidgetProps) {
  const symbol = str(settings, "symbol", "NIFTY");
  const { data, isLoading } = useLiveOptionChain(symbol);
  const [convention] = useGexConvention();
  useReportSample(data?.source === "sample");
  const view = useMemo(() => {
    if (!data || data.chain.length === 0 || !(data.spotPrice > 0)) return null;
    return buildGexView([{ expiry: data.expiry, chain: data.chain, lotSize: data.lotSize }], data.spotPrice, { convention, oiUnit: inferOiUnit(data.chain, data.lotSize) });
  }, [data, convention]);
  if (isLoading) return <WidgetSkeleton lines={3} />;
  if (!view || !data) return <WidgetEmpty text={`No gamma levels for ${symbol}`} hint="They need an option chain with OI." />;
  const flip = view.levels.flip ?? view.dealerFlip;
  const from = (v: number) => (fin(v) && v > 0 ? `${formatPoints(v - data.spotPrice)} from spot` : undefined);
  return (
    <div className="space-y-2">
      <dl className="grid grid-cols-3 gap-3">
        <Stat label="Call wall" value={level(view.levels.callWall)} hint={from(view.levels.callWall)} />
        <Stat label="Put wall" value={level(view.levels.putWall)} hint={from(view.levels.putWall)} />
        <Stat label="Flip" value={level(flip)} hint={fin(flip) ? from(flip) : "No flip in range"} />
      </dl>
      <OpenLink to={`/gex?symbol=${encodeURIComponent(symbol)}`}>Gamma exposure</OpenLink>
    </div>
  );
}
