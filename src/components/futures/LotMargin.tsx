import { ScrollRegion } from "@/components/ScrollRegion";
import { HelpTip } from "@/components/screener/ScreenerUi";
import { formatDateIST, formatINR, formatNumberIN, formatPct } from "@/lib/options";
import { contractDetails } from "@/lib/futures/contract";
import type { FuturesView } from "@/lib/futures/model";
import { fmtPrice } from "./format";

/** Lot size, contract value and an approximate initial margin per series. */
export function LotMargin({ view, fallbackLot }: { view: FuturesView; fallbackLot?: number | null }) {
  const rows = contractDetails(view.symbol, view.series, fallbackLot);
  const pct = rows[0]?.marginPct;
  return (
    <div className="space-y-3">
      <ScrollRegion label="Lot size and margin table">
        <table className="w-full min-w-[480px] border-collapse text-body max-sm:!min-w-0 max-sm:text-[13px] max-sm:[&_td]:!px-1 max-sm:[&_th]:!px-1 max-sm:[&_:is(td,th):first-child]:!pl-0 max-sm:[&_:is(td,th):last-child]:!pr-0">
          <caption className="sr-only">Lot size, contract value and approximate margin by series</caption>
          <thead>
            <tr className="border-b border-separator-strong text-label text-muted-foreground">
              <th scope="col" className="h-8 py-1 pr-2 text-left font-medium">
                Series
              </th>
              <th scope="col" className="px-2 py-1 text-right font-medium">
                Lot
              </th>
              <th scope="col" className="px-2 py-1 text-right font-medium">
                Price
              </th>
              <th scope="col" className="px-2 py-1 text-right font-medium">
                <span className="max-sm:hidden">Contract value</span>
                <span className="sm:hidden">Value</span>
              </th>
              <th scope="col" className="py-1 pl-2 text-right font-medium">
                <span className="inline-flex items-center gap-1">
                  Margin <span className="max-sm:hidden">(approx.)</span>
                  <HelpTip
                    label="About the margin estimate"
                    text="Not the exchange SPAN figure. Price scan range plus exposure margin as the app's margin estimator assumes: 8% of contract value for indices, 15.5% for stocks. Check your broker for the real number."
                  />
                </span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.expiry} className="border-b border-border last:border-0">
                <th scope="row" className="py-2 pr-2 text-left font-medium">
                  {r.label}
                  <span className="block whitespace-nowrap text-[13px] leading-5 font-normal text-muted-foreground">{formatDateIST(r.expiry)}</span>
                </th>
                <td className="px-2 py-2 text-right font-num tabular-nums">
                  {r.lotSize === null ? "—" : formatNumberIN(r.lotSize)}
                </td>
                <td className="px-2 py-2 text-right font-num tabular-nums">{fmtPrice(r.price)}</td>
                <td className="px-2 py-2 text-right font-num tabular-nums">
                  {r.contractValue === null ? "—" : formatINR(r.contractValue, { decimals: 0 })}
                </td>
                <td className="py-2 pl-2 text-right font-num tabular-nums">
                  {r.approxMargin === null ? "—" : formatINR(r.approxMargin, { decimals: 0 })}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollRegion>
      <p className="text-[13px] leading-5 text-muted-foreground">
        Contract value = price × lot size. Margin is approx.{" "}
        {pct !== undefined ? formatPct(pct, { decimals: 1 }) : "—"} of contract value, not the exchange&apos;s SPAN
        file.
      </p>
    </div>
  );
}
