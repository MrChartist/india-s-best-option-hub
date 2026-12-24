import { ScrollRegion } from "@/components/ScrollRegion";
import { Signed } from "@/components/screener/ScreenerUi";
import { formatDateIST, formatNumberIN } from "@/lib/options";
import { carryRows } from "@/lib/futures/carry";
import type { FuturesView } from "@/lib/futures/model";
import { fmtPrice } from "./format";

/** Basis, carry and annualised cost of carry for each series on the trade date. */
export function BasisCarry({ view }: { view: FuturesView }) {
  const rows = carryRows(view.date, view.underlying, view.series);
  return (
    <div className="space-y-3">
      <ScrollRegion label="Basis and cost of carry table">
        <table className="w-full min-w-[520px] border-collapse text-body max-sm:!min-w-0 max-sm:text-[13px] max-sm:[&_td]:!px-1 max-sm:[&_th]:!px-1 max-sm:[&_:is(td,th):first-child]:!pl-0 max-sm:[&_:is(td,th):last-child]:!pr-0">
          <caption className="sr-only">Basis and cost of carry by series, {formatDateIST(view.date)}</caption>
          <thead>
            <tr className="border-b border-separator-strong text-label text-muted-foreground">
              <th scope="col" className="h-8 py-1 pr-2 text-left font-medium">
                Series
              </th>
              <th scope="col" className="px-2 py-1 text-right font-medium max-sm:hidden">
                Future
              </th>
              <th scope="col" className="px-2 py-1 text-right font-medium">
                Basis
              </th>
              <th scope="col" className="px-2 py-1 text-right font-medium">
                Carry
              </th>
              <th scope="col" className="px-2 py-1 text-right font-medium">
                Days
              </th>
              <th scope="col" className="py-1 pl-2 text-right font-medium">
                Carry p.a.
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.expiry} className="border-b border-border last:border-0">
                <th scope="row" className="py-2 pr-2 text-left font-medium">
                  {r.label}
                  <span className="block text-[13px] leading-5 font-normal text-muted-foreground">{formatDateIST(r.expiry)}</span>
                </th>
                <td className="px-2 py-2 text-right font-num tabular-nums max-sm:hidden">{fmtPrice(r.fut)}</td>
                <td className="px-2 py-2 text-right">
                  <Signed value={r.basis} suffix="" />
                </td>
                <td className="px-2 py-2 text-right">
                  <Signed value={r.carryPct} decimals={2} />
                </td>
                <td className="px-2 py-2 text-right font-num tabular-nums">
                  {r.days === null ? "—" : formatNumberIN(r.days)}
                </td>
                <td className="py-2 pl-2 text-right">
                  <Signed value={r.annualisedPct} decimals={2} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollRegion>
      <p className="text-[13px] leading-5 text-muted-foreground">
        Spot <span className="font-num tabular-nums text-foreground">{fmtPrice(view.underlying)}</span> on{" "}
        {formatDateIST(view.date)}. Basis = future − spot; carry = basis ÷ spot; carry p.a. = carry × 365 ÷ IST
        calendar days to expiry (shown as — on expiry day).
      </p>
    </div>
  );
}
