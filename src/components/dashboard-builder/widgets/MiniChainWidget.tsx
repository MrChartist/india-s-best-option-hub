/**
 * Option chain strikes around ATM for a chosen symbol and expiry. Shares the Option Chain page's
 * query (same key), so opening both does not fetch twice. Columns grow with the widget's width.
 */
import { useMemo } from "react";
import { ScrollRegion } from "@/components/ScrollRegion";
import { useLiveOptionChain } from "@/hooks/useMarketData";
import { strikesAroundAtm } from "@/lib/dashboards";
import { DASH, formatCompactIN, formatDateIST, formatNumberIN, formatStrike } from "@/lib/options";
import { cn } from "@/lib/utils";
import { useReportSample } from "../context";
import type { WidgetProps } from "../types";
import { OpenLink, WidgetEmpty, WidgetSkeleton } from "./util";
import { fin, num, str, toneOf } from "./format";

const price = (v: number | undefined) => (fin(v) && v > 0 ? formatNumberIN(v, 2) : DASH);
const oi = (v: number | undefined) => (fin(v) ? formatCompactIN(v) : DASH);
const chg = (v: number | undefined) => (fin(v) ? `${v > 0 ? "+" : v < 0 ? "\u2212" : ""}${formatCompactIN(Math.abs(v))}` : DASH);

export default function MiniChainWidget({ settings, size }: WidgetProps) {
  const symbol = str(settings, "symbol", "NIFTY");
  const expiry = str(settings, "expiry") || undefined;
  const each = num(settings, "strikes", 5);
  const { data, isLoading } = useLiveOptionChain(symbol, expiry);
  useReportSample(data?.source === "sample");
  const { rows, atm } = useMemo(() => (data ? strikesAroundAtm(data.chain, data.spotPrice, each) : { rows: [], atm: NaN }), [data, each]);
  const showOi = size !== "M";
  const showChg = size === "Wide" || size === "Full";

  if (isLoading) return <WidgetSkeleton lines={5} />;
  if (!data || rows.length === 0) return <WidgetEmpty text={`No option chain for ${symbol}`} hint="Check the symbol and expiry in this widget's settings." />;

  const head = "px-2 py-1.5 text-right font-medium";
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-body-sm text-muted-foreground">
        <span>
          Spot <span className="font-num tabular-nums text-foreground">{price(data.spotPrice)}</span>
          {data.expiry ? ` · ${formatDateIST(data.expiry)}` : ""}
        </span>
        <OpenLink to={`/option-chain?symbol=${encodeURIComponent(symbol)}${data.expiry ? `&expiry=${data.expiry}` : ""}`}>Full chain</OpenLink>
      </div>
      <ScrollRegion label={`${symbol} strikes around ATM`}>
        <table className="w-full text-body">
          <caption className="sr-only">{`${symbol} option chain, ${each} strikes each side of the money`}</caption>
          <thead>
            <tr className="text-label text-muted-foreground [&>th]:hairline-b">
              {showChg ? <th scope="col" className={head}>CE OI chg</th> : null}
              {showOi ? <th scope="col" className={head}>CE OI</th> : null}
              <th scope="col" className={head}>CE LTP</th>
              <th scope="col" className="px-2 py-1.5 text-center font-medium">Strike</th>
              <th scope="col" className={cn(head, "text-left")}>PE LTP</th>
              {showOi ? <th scope="col" className={cn(head, "text-left")}>PE OI</th> : null}
              {showChg ? <th scope="col" className={cn(head, "text-left")}>PE OI chg</th> : null}
            </tr>
          </thead>
          <tbody className="font-num tabular-nums">
            {rows.map((r) => {
              const isAtm = r.strikePrice === atm;
              return (
                <tr key={r.strikePrice} className={cn("[&>td]:py-1.5", isAtm && "bg-wash-brand")} aria-current={isAtm ? "true" : undefined}>
                  {showChg ? <td className={cn("px-2 text-right", toneOf(r.ce?.oiChange))}>{chg(r.ce?.oiChange)}</td> : null}
                  {showOi ? <td className="px-2 text-right">{oi(r.ce?.oi)}</td> : null}
                  <td className="px-2 text-right">{price(r.ce?.ltp)}</td>
                  <th scope="row" className="px-2 text-center font-medium">
                    {formatStrike(r.strikePrice)}
                    {isAtm ? <span className="sr-only"> (at the money)</span> : null}
                  </th>
                  <td className="px-2 text-left">{price(r.pe?.ltp)}</td>
                  {showOi ? <td className="px-2 text-left">{oi(r.pe?.oi)}</td> : null}
                  {showChg ? <td className={cn("px-2 text-left", toneOf(r.pe?.oiChange))}>{chg(r.pe?.oiChange)}</td> : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </ScrollRegion>
    </div>
  );
}
