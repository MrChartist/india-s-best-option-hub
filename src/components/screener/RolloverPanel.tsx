import { useMemo, useState } from "react";
import { Repeat } from "lucide-react";
import { Hero, HeroStat, HeroStats } from "@/components/analytics/Hero";
import { SectionCard } from "@/components/analytics/SectionCard";
import { usePhone } from "@/components/analytics/usePhone";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { dteLabel, formatDateIST, formatNumberIN, getExpiries } from "@/lib/options";
import type { ScreenerRow } from "@/lib/screener/metrics";
import { DerivedBadge, EmptyState, Signed } from "./ScreenerUi";
import { CappedList, StockRow } from "./StockRows";

type SortBy = "rollover" | "carry" | "basis";

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function RolloverPanel({ rows, isSample }: { rows: ScreenerRow[]; isSample: boolean }) {
  const [sortBy, setSortBy] = useState<SortBy>("rollover");
  const monthly = useMemo(() => getExpiries("RELIANCE", new Date(), 3).find((e) => e.type === "monthly"), []);

  const withFut = useMemo(() => rows.filter((r) => r.rolloverPct !== null || r.carryPct !== null), [rows]);
  const sorted = useMemo(() => {
    const key = sortBy === "rollover" ? "rolloverPct" : sortBy === "carry" ? "carryPct" : "basisPct";
    return [...withFut].sort((a, b) => (b[key] ?? -Infinity) - (a[key] ?? -Infinity)).slice(0, 40);
  }, [withFut, sortBy]);

  const carryMed = median(withFut.map((r) => r.carryPct).filter((x): x is number => x !== null));
  const rollMed = median(withFut.map((r) => r.rolloverPct).filter((x): x is number => x !== null));
  const discount = withFut.filter((r) => r.basis !== null && r.basis < 0).length;
  const rolloverWeek = monthly ? monthly.dte <= 7 : false;

  const phone = usePhone();
  const pick = (
    <ToggleGroup type="single" value={sortBy} onValueChange={(v) => v && setSortBy(v as SortBy)} aria-label="Sort rollover table" size="sm" className="max-sm:w-full max-sm:[&>button]:flex-1">
      <ToggleGroupItem value="rollover">Rollover</ToggleGroupItem>
      <ToggleGroupItem value="carry">Carry</ToggleGroupItem>
      <ToggleGroupItem value="basis">Basis</ToggleGroupItem>
    </ToggleGroup>
  );
  return (
    <div className="space-y-3 sm:space-y-4">
      <Hero
        name="Rollover"
        label={<>Rolled to the next month {isSample ? null : <DerivedBadge title="EOD · derived" />}</>}
        value={rollMed === null ? "—" : `${rollMed.toFixed(0)}%`}
        aside={<span className="font-medium text-muted-foreground">typical stock, {withFut.length} checked</span>}
      >
        <p className="mt-2 text-[15px] leading-[21px]">
          {monthly ? (
            <>
              Stock futures expire on <span className="font-semibold">{formatDateIST(monthly.date)}</span>,{" "}
              <span className={rolloverWeek ? "font-semibold text-warning" : "font-semibold"}>{dteLabel(monthly.date)} left</span>. A high rollover means traders are keeping their positions.
            </>
          ) : (
            "A high rollover means traders are keeping their positions."
          )}
        </p>
        <HeroStats className="grid-cols-2 min-[360px]:grid-cols-2">
          <HeroStat tone="teal" label="Typical carry a year" value={<Signed value={carryMed} decimals={1} />} hint="How far the near future sits above spot, as a yearly rate. The middle value across all stocks." />
          <HeroStat tone="orange" label="Futures below spot" value={`${discount} ${discount === 1 ? "stock" : "stocks"}`} hint="Often a coming dividend or heavy short selling." />
        </HeroStats>
      </Hero>

      <SectionCard
        title={`Top 40 by ${sortBy}`}
        icon={Repeat}
        tone="blue"
        more="From the NSE F&O end-of-day file. Rollover is the share of futures open interest already in the next and far months. Basis is the near future minus spot. Carry is basis as a yearly rate."
        actions={phone ? undefined : pick}
        controls={phone ? pick : undefined}
        bodyClassName="px-0 pb-0 sm:px-0 sm:pb-0"
      >
      {sorted.length === 0 ? (
        <EmptyState
          title="Futures data is still loading"
          body="The scanner fetches each symbol's bhavcopy rows in turn, at most one request every 3 seconds. Rows appear here as they arrive."
        />
      ) : phone ? (
        <CappedList items={sorted} cap={12} label={`Stocks by ${sortBy}`}>
          {(r) => (
            <StockRow
              key={r.symbol}
              symbol={r.symbol}
              sub={
                sortBy === "rollover" ? (
                  <>
                    Carry <Signed value={r.carryPct} decimals={1} /> a year
                  </>
                ) : (
                  `Rolled ${r.rolloverPct === null ? "—" : `${r.rolloverPct.toFixed(0)}%`}`
                )
              }
              value={sortBy === "rollover" ? (r.rolloverPct === null ? "—" : `${r.rolloverPct.toFixed(0)}%`) : sortBy === "carry" ? <Signed value={r.carryPct} decimals={1} /> : <Signed value={r.basisPct} />}
              valueSub={sortBy === "basis" ? <Signed value={r.basis} suffix=" pts" /> : undefined}
              below={
                sortBy === "rollover" ? (
                  <span className="mr-7 mt-2 block h-1.5 overflow-hidden rounded-full bg-foreground/10" aria-hidden="true">
                    <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(0, Math.min(100, r.rolloverPct ?? 0))}%` }} />
                  </span>
                ) : null
              }
            />
          )}
        </CappedList>
      ) : (
        <div className="relative overflow-x-auto">
          <table className="w-full text-[14px]">
            <caption className="sr-only">Futures rollover, basis and carry</caption>
            <thead>
              <tr className="text-label text-muted-foreground [&>th]:shadow-[inset_0_calc(-1*var(--hairline))_0_hsl(var(--separator-strong))]">
                <th scope="col" className="px-4 py-2 text-left">
                  Symbol
                </th>
                <th
                  scope="col"
                  className="px-2 py-2 text-right"
                  aria-sort={sortBy === "rollover" ? "descending" : "none"}
                >
                  Rollover
                </th>
                <th scope="col" className="px-2 py-2 text-right" aria-sort={sortBy === "basis" ? "descending" : "none"}>
                  Basis ₹
                </th>
                <th scope="col" className="px-2 py-2 text-right">
                  Basis %
                </th>
                <th scope="col" className="px-2 py-2 text-right" aria-sort={sortBy === "carry" ? "descending" : "none"}>
                  Carry p.a.
                </th>
                <th scope="col" className="px-4 py-2 text-right">
                  Days
                </th>
              </tr>
            </thead>
            <tbody className="zebra-rows">
              {sorted.map((r) => (
                <tr key={r.symbol}>
                  <th scope="row" className="px-4 py-1.5 text-left font-semibold">
                    {r.symbol}
                  </th>
                  <td className="px-2 text-right">
                    <div className="flex items-center justify-end gap-2">
                      <div
                        className="h-1.5 w-16 overflow-hidden rounded-capsule bg-foreground/10"
                        aria-hidden="true"
                      >
                        <div
                          className="h-full rounded-capsule bg-primary"
                          style={{ width: `${Math.max(0, Math.min(100, r.rolloverPct ?? 0))}%` }}
                        />
                      </div>
                      <span className="font-num tabular-nums">
                        {r.rolloverPct === null ? "—" : `${r.rolloverPct.toFixed(0)}%`}
                      </span>
                    </div>
                  </td>
                  <td className="px-2 text-right">
                    <Signed value={r.basis} suffix="" />
                  </td>
                  <td className="px-2 text-right">
                    <Signed value={r.basisPct} decimals={2} />
                  </td>
                  <td className="px-2 text-right">
                    <Signed value={r.carryPct} decimals={1} />
                  </td>
                  <td className="px-4 text-right font-num tabular-nums">
                    {r.futDte === null ? "—" : formatNumberIN(r.futDte)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      </SectionCard>
    </div>
  );
}
