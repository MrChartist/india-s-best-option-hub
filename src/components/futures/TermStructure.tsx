import type { ReactNode } from "react";
import { toneInk } from "@/components/analytics/Hero";
import type { Tone } from "@/components/ui/icon-tile";
import { BuildupBadge, HelpTip, Signed } from "@/components/screener/ScreenerUi";
import { dteLabel, formatDateIST, formatNumberIN } from "@/lib/options";
import type { FuturesView, SeriesView } from "@/lib/futures/model";
import { fmtOi, fmtPrice } from "./format";

const TONES: Tone[] = ["blue", "orange", "purple"];

/** Near, next and far months side by side: price, basis, carry, OI and buildup, plus near-month fair value. */
export function TermStructure({ view }: { view: FuturesView }) {
  const fair = view.fair;
  const rows: Array<{ name: string; cell: (s: SeriesView) => ReactNode }> = [
    { name: "Basis", cell: (s) => <Signed value={s.basis} suffix="" /> },
    { name: "Carry p.a.", cell: (s) => <Signed value={s.carryPct} decimals={1} /> },
    { name: "OI", cell: (s) => <span className="font-num tabular-nums">{fmtOi(s.oi)}</span> },
    { name: "OI change", cell: (s) => <Signed value={s.oiChgPct} decimals={1} /> },
    { name: "Days left", cell: (s) => <span className="font-num tabular-nums">{formatNumberIN(s.dte)}</span> },
    { name: "Buildup", cell: (s) => (s.buildup ? <BuildupBadge buildup={s.buildup} short /> : <span className="text-muted-foreground">—</span>) },
  ];
  return (
    <div className="space-y-3">
      <table className="w-full table-fixed border-collapse text-[14px] max-sm:text-[13px] [&_td]:!pr-0 [&_th]:!pr-0 [&_:is(td,th):first-child]:!pl-0">
        <caption className="sr-only">Near, next and far month futures</caption>
        <thead>
          <tr>
            <th scope="col" className="w-[66px] text-left sm:w-[110px]">
              <span className="sr-only">Measure</span>
            </th>
            {view.series.map((s, i) => (
              <th key={s.expiry} scope="col" className="pb-2 pl-1 text-right font-normal">
                <span className="block text-[13px] font-semibold leading-5" style={{ color: toneInk(TONES[i] ?? "slate") }}>
                  {s.label}
                </span>
                <span className="block text-[12px] leading-4 text-muted-foreground">{formatDateIST(s.expiry).replace(/ \d{4}$/, "")}</span>
                <span className="mt-1 block font-num text-[clamp(12px,3.5vw,16px)] font-semibold leading-6 text-foreground tracking-[-0.02em] tabular-nums sm:text-[20px] sm:leading-7">{fmtPrice(s.price)}</span>
                <span className="block text-[12px] leading-4">
                  <Signed value={s.priceChgPct} />
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name} className="border-t border-border">
              <th scope="row" className="whitespace-nowrap !py-2 text-left text-[13px] font-medium text-muted-foreground">
                {r.name}
              </th>
              {view.series.map((s) => (
                <td key={s.expiry} className="!py-2 pl-1 text-right font-medium">
                  {r.cell(s)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {view.series.length < 3 ? (
        <p className="text-[13px] leading-5 text-muted-foreground">Only {view.series.length} series traded on this day.</p>
      ) : null}

      {fair ? (
        <div className="grid grid-cols-2 gap-2 rounded-[14px] border border-border p-3 text-[14px] font-semibold sm:grid-cols-4">
          <div>
            <p className="flex items-center gap-1 text-[12px] font-medium text-muted-foreground">
              Fair value
              <HelpTip
                text="Spot × e^((r − q) × t), with r from your market settings and q from the dividend table. Same maths as the Futures basis calculator."
                label="About fair value"
              />
            </p>
            <p className="font-num tabular-nums">{fmtPrice(fair.fair)}</p>
          </div>
          <div>
            <p className="text-[12px] font-medium text-muted-foreground">Near vs fair</p>
            <Signed value={fair.mispricing} suffix="" />
          </div>
          <div>
            <p className="text-[12px] font-medium text-muted-foreground">Implied dividend</p>
            <Signed value={fair.impliedDivYieldPct} />
          </div>
          <div>
            <p className="text-[12px] font-medium text-muted-foreground">Carry (cont.)</p>
            <Signed value={fair.continuousCarryPct} />
          </div>
        </div>
      ) : null}
      {view.series[0] ? (
        <p className="text-[13px] leading-5 text-muted-foreground">
          Near month expires {formatDateIST(view.series[0].expiry)} ({dteLabel(view.series[0].expiry)}).
        </p>
      ) : null}
    </div>
  );
}
