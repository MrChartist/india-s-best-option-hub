import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { ScrollRegion } from "@/components/ScrollRegion";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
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

const COLUMNS: Array<{ key: ScanSortKey; label: string; align: "left" | "right" }> = [
  { key: "symbol", label: "Symbol", align: "left" },
  { key: "price", label: "Near future", align: "right" },
  { key: "priceChgPct", label: "Price chg", align: "right" },
  { key: "oi", label: "OI (contracts)", align: "right" },
  { key: "oiChgPct", label: "OI chg", align: "right" },
];

/** Rows before "Show all": matches the height of the two top-mover cards beside it on wide screens. */
const PAGE = 15;

export interface BuildupScannerProps {
  rows: ScanRow[];
  onSelect?: (symbol: string) => void;
}

/** Long / short build-up, short covering and long unwinding across F&O stocks, filterable and sortable. */
export function BuildupScanner({ rows, onSelect }: BuildupScannerProps) {
  const [filter, setFilter] = useState<BuildupFilter>("ALL");
  const [sort, setSort] = useState<{ key: ScanSortKey; dir: SortDir }>({ key: "oiChgPct", dir: "desc" });
  const [showAll, setShowAll] = useState(false);
  const counts = useMemo(() => buildupCounts(rows), [rows]);
  const shown = useMemo(() => sortScan(filterByBuildup(rows, filter), sort.key, sort.dir), [rows, filter, sort]);
  const visible = showAll ? shown : shown.slice(0, PAGE);

  const toggleSort = (key: ScanSortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "symbol" ? "asc" : "desc" }));

  return (
    <div className="space-y-3">
      <div className="px-4 pt-3">
        <ToggleGroup
          type="single"
          size="sm"
          value={filter}
          onValueChange={(v) => {
            if (!v) return;
            setFilter(v as BuildupFilter);
            setShowAll(false);
          }}
          aria-label="Filter by build-up"
          className="flex flex-wrap justify-start gap-1.5"
        >
          {FILTERS.map((f) => (
            <ToggleGroupItem key={f.value} value={f.value} className="gap-1.5">
              {f.label}
              <span className="font-num font-normal tabular-nums">
                {f.value === "ALL" ? rows.length : counts[f.value]}
              </span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      {shown.length === 0 ? (
        <EmptyState title="No stocks in this group" body="Pick another build-up, or wait for the next end-of-day file." />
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
                      className={cn("h-8 px-2 py-1 font-medium", c.align === "left" ? "pl-4 text-left" : "text-right")}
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
                <th scope="col" className="h-8 py-1 pl-2 pr-4 text-right font-medium">
                  Build-up
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr key={r.symbol} className="hairline-b last:border-0 hover:bg-muted/40 [@media(pointer:coarse)]:[&>*]:py-3">
                  <th scope="row" className="py-2 pl-4 pr-2 text-left font-medium">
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
                  <td className="py-2 pl-2 pr-4 text-right">
                    {r.buildup ? <BuildupBadge buildup={r.buildup} short /> : <span className="text-muted-foreground">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
      )}
      {shown.length > PAGE ? (
        <div className="px-4 pb-3">
          <Button variant="ghost" size="sm" onClick={() => setShowAll((v) => !v)} aria-expanded={showAll}>
            {showAll ? "Show fewer" : `Show all ${shown.length}`}
          </Button>
        </div>
      ) : (
        <div className="pb-1" />
      )}
    </div>
  );
}
