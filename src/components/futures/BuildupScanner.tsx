import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { ScrollRegion } from "@/components/ScrollRegion";
import { Button } from "@/components/ui/button";
import { Chip, Picker } from "@/components/analytics/Controls";
import { usePhone } from "@/components/analytics/usePhone";
import { BuildupBadge, EmptyState, Signed } from "@/components/screener/ScreenerUi";
import { BUILDUP_LABEL } from "@/lib/options";
import {
  buildupCounts,
  filterByBuildup,
  sortScan,
  type BuildupFilter,
  type ScanRow,
  type ScanSortKey,
  type SortDir,
} from "@/lib/futures/scan";
import { cn } from "@/lib/utils";
import { fmtOi, fmtPrice } from "./format";
import { touchHitArea } from "@/components/ui/touch-target";

const FILTERS: Array<{ value: BuildupFilter; label: string }> = [
  { value: "ALL", label: "All" },
  { value: "LONG_BUILDUP", label: BUILDUP_LABEL.LONG_BUILDUP },
  { value: "SHORT_BUILDUP", label: BUILDUP_LABEL.SHORT_BUILDUP },
  { value: "SHORT_COVERING", label: BUILDUP_LABEL.SHORT_COVERING },
  { value: "LONG_UNWINDING", label: BUILDUP_LABEL.LONG_UNWINDING },
];

const COLUMNS: Array<{ key: ScanSortKey; label: string; align: "left" | "right"; sort: string }> = [
  { key: "symbol", label: "Symbol", align: "left", sort: "name" },
  { key: "price", label: "Near future", align: "right", sort: "price" },
  { key: "priceChgPct", label: "Price chg", align: "right", sort: "price change" },
  { key: "oi", label: "OI (contracts)", align: "right", sort: "OI" },
  { key: "oiChgPct", label: "OI chg", align: "right", sort: "OI change" },
];

/** Rows before "Show all": matches the height of the two top-mover cards beside it on wide screens. */
const PAGE = 15;
const PHONE_PAGE = 8;

export interface BuildupScannerProps {
  rows: ScanRow[];
  onSelect?: (symbol: string) => void;
}

/** Long / short build-up, short covering and long unwinding across F&O stocks, filterable and sortable. */
export function BuildupScanner({ rows, onSelect }: BuildupScannerProps) {
  const phone = usePhone();
  const [filter, setFilter] = useState<BuildupFilter>("ALL");
  const [sort, setSort] = useState<{ key: ScanSortKey; dir: SortDir }>({ key: "oiChgPct", dir: "desc" });
  const [showAll, setShowAll] = useState(false);
  const page = phone ? PHONE_PAGE : PAGE;
  const counts = useMemo(() => buildupCounts(rows), [rows]);
  const shown = useMemo(() => sortScan(filterByBuildup(rows, filter), sort.key, sort.dir), [rows, filter, sort]);
  const visible = showAll ? shown : shown.slice(0, page);

  const pickFilter = (v: string) => {
    setFilter(v as BuildupFilter);
    setShowAll(false);
  };
  const toggleSort = (key: ScanSortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "symbol" ? "asc" : "desc" }));

  return (
    <div className="space-y-3">
      {phone ? (
        <div className="grid grid-cols-2 gap-2 px-3.5">
          <Picker label="Filter by build-up" value={filter} onChange={pickFilter} options={FILTERS.map((f) => ({ value: f.value, label: `${f.label} (${f.value === "ALL" ? rows.length : counts[f.value]})` }))} />
          <Picker label="Sort by" value={sort.key} onChange={(v) => setSort({ key: v as ScanSortKey, dir: v === "symbol" ? "asc" : "desc" })} options={COLUMNS.map((c) => ({ value: c.key, label: `By ${c.sort}` }))} />
        </div>
      ) : (
        <div role="radiogroup" aria-label="Filter by build-up" className="flex flex-wrap gap-2 px-5">
          {FILTERS.map((f) => (
            <Chip key={f.value} on={f.value === filter} role="radio" aria-checked={f.value === filter} onClick={() => pickFilter(f.value)}>
              {f.label} <span className="font-num font-semibold tabular-nums">{f.value === "ALL" ? rows.length : counts[f.value]}</span>
            </Chip>
          ))}
        </div>
      )}

      {shown.length === 0 ? (
        <EmptyState title="No stocks in this group" body="Pick another build-up, or wait for the next end-of-day file." />
      ) : phone ? (
        <ul className="divide-y divide-border border-t border-border" aria-label="Near-month stock futures by build-up">
          {visible.map((r) => (
            <li key={r.symbol}>
              <button type="button" onClick={() => onSelect?.(r.symbol)} className="flex min-h-11 w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left focus-visible:shadow-focus focus-visible:outline-none">
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{r.symbol}</span>
                  <span className="block truncate text-[13px] leading-5 text-muted-foreground">
                    {r.buildup ? <span className={r.buildup === "LONG_BUILDUP" || r.buildup === "SHORT_COVERING" ? "font-semibold text-bullish" : "font-semibold text-bearish"}>{BUILDUP_LABEL[r.buildup]}</span> : "No clear build-up"}
                  </span>
                </span>
                <span className="shrink-0 text-right text-[13px] leading-5">
                  <span className="block">
                    <span className="mr-1.5 font-num text-[15px] font-semibold tabular-nums">{fmtPrice(r.price)}</span>
                    <Signed value={r.priceChgPct} />
                  </span>
                  <span className="block text-muted-foreground">
                    OI <span className="font-num tabular-nums">{fmtOi(r.oi)}</span> <Signed value={r.oiChgPct} />
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <ScrollRegion label="Build-up scanner table">
          <table className="w-full min-w-[560px] border-collapse text-body">
            <caption className="sr-only">
              Near-month stock futures by build-up. Select a symbol to open its futures.
            </caption>
            <thead>
              <tr className="border-b border-separator-strong text-label text-muted-foreground">
                {COLUMNS.map((c) => {
                  const active = sort.key === c.key;
                  const Icon = active ? (sort.dir === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
                  return (
                    <th
                      key={c.key}
                      scope="col"
                      aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
                      className={cn("h-8 px-2 py-1 font-medium", c.align === "left" ? "pl-5 text-left" : "text-right")}
                    >
                      <button
                        type="button"
                        onClick={() => toggleSort(c.key)}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-chip hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none [@media(pointer:coarse)]:h-10",
                          active && "text-foreground",
                        )}
                      >
                        {c.label}
                        <Icon className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </th>
                  );
                })}
                <th scope="col" className="h-8 py-1 pl-2 pr-5 text-right font-medium">
                  Build-up
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr key={r.symbol} className="border-b border-border last:border-0 hover:bg-foreground/[0.03] [@media(pointer:coarse)]:[&>*]:py-3">
                  <th scope="row" className="py-2 pl-5 pr-2 text-left font-medium">
                    {onSelect ? (
                      <button
                        type="button"
                        onClick={() => onSelect(r.symbol)}
                        className={cn("rounded-chip text-left hover:text-primary-ink focus-visible:shadow-focus focus-visible:outline-none", touchHitArea)}
                      >
                        {r.symbol}
                      </button>
                    ) : (
                      r.symbol
                    )}
                  </th>
                  <td className="px-2 py-2 text-right font-num tabular-nums">{fmtPrice(r.price)}</td>
                  <td className="px-2 py-2 text-right">
                    <Signed value={r.priceChgPct} />
                  </td>
                  <td className="px-2 py-2 text-right font-num tabular-nums">{fmtOi(r.oi)}</td>
                  <td className="px-2 py-2 text-right">
                    <Signed value={r.oiChgPct} />
                  </td>
                  <td className="py-2 pl-2 pr-5 text-right">
                    {r.buildup ? <BuildupBadge buildup={r.buildup} short /> : <span className="text-muted-foreground">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
      )}
      {shown.length > page ? (
        <div className="border-t border-border px-3.5 py-2.5 sm:px-5">
          <Button variant="outline" size="sm" className="w-full rounded-pill [@media(pointer:coarse)]:h-11" onClick={() => setShowAll((v) => !v)} aria-expanded={showAll}>
            {showAll ? "Show fewer" : `Show all ${shown.length}`}
          </Button>
        </div>
      ) : (
        <div className="pb-1" />
      )}
    </div>
  );
}
