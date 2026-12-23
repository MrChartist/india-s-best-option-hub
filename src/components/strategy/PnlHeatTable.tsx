import { useMemo, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import { Download, Grid3x3 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { tokenColor } from "@/lib/chartTheme";
import { expectedMoveSigma, formatCompactIN, formatINR, formatPct, formatStrike, type Leg } from "@/lib/options";
import { daysFromNow, daysToExpiry, heatCellColor, pnlHeatGrid } from "@/lib/strategyLab/heatmap";
import { cn } from "@/lib/utils";
import { Segmented } from "./Segmented";
import { downloadText } from "./exportPng";
import { heatColumns, heatFootnote, toCsv } from "./strategyState";
import { useScrollFocusable } from "@/hooks/useScrollFocusable";

export interface PnlHeatTableProps {
  legs: Leg[];
  symbol: string;
  spot: number;
  now: Date;
  r: number;
  q: number;
  ivShift: number;
  frontExpiry: string;
  /** Years to front expiry. */
  T: number;
  atmIv: number;
  strikes: number[];
  /** |max loss| when finite, else null. */
  maxRisk: number | null;
  margin: number;
}

type RowMode = "sigma" | "strikes";
type Unit = "inr" | "pct";

const SIGMA_STEPS = [2, 1.5, 1, 0.75, 0.5, 0.25, 0, -0.25, -0.5, -0.75, -1, -1.5, -2];

export function PnlHeatTable({ legs, symbol, spot, now, r, q, ivShift, frontExpiry, T, atmIv, strikes, maxRisk, margin }: PnlHeatTableProps) {
  const scrollRef0 = useScrollFocusable();
  const [rowMode, setRowMode] = useState<RowMode>("sigma");
  const [unit, setUnit] = useState<Unit>("inr");

  const columns = useMemo(() => heatColumns(frontExpiry, now, 9), [frontExpiry, now]);
  const footnote = useMemo(() => heatFootnote(columns), [columns]);

  const rows = useMemo(() => {
    if (!(spot > 0)) return [] as Array<{ spot: number; label: string; atSpot: boolean }>;
    if (rowMode === "sigma") {
      const sd = expectedMoveSigma(atmIv, T, { minSigma: 0.01 });
      return SIGMA_STEPS.map((k) => ({
        spot: Math.round(spot * Math.exp(k * sd) * 100) / 100,
        label: k === 0 ? "Spot" : `${k > 0 ? "+" : "−"}${Math.abs(k)}σ`,
        atSpot: k === 0,
      }));
    }
    const sorted = [...strikes].sort((a, b) => b - a);
    if (sorted.length === 0) return [];
    let atmIdx = 0;
    sorted.forEach((k, i) => {
      if (Math.abs(k - spot) < Math.abs(sorted[atmIdx] - spot)) atmIdx = i;
    });
    const start = Math.max(0, atmIdx - 7);
    return sorted.slice(start, atmIdx + 8).map((k, i) => {
      const pct = ((k - spot) / spot) * 100;
      return { spot: k, label: `${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(1)}%`, atSpot: i === atmIdx - start };
    });
  }, [rowMode, spot, atmIv, T, strikes]);

  const grid = useMemo(
    () => pnlHeatGrid({ legs, spots: rows.map((x) => x.spot), dates: columns.map((c) => c.at), now, spot, r, q, ivShift }),
    [legs, rows, columns, ivShift, now, spot, r, q],
  );
  const matrix = grid.values;
  const maxAbs = grid.maxAbs;

  const denom = maxRisk && maxRisk > 0 ? maxRisk : margin > 0 ? margin : null;
  const denomLabel = maxRisk && maxRisk > 0 ? "max risk" : "margin";

  const boxRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ ri: number; ci: number; left: number; top: number } | null>(null);
  // Roving tabindex: one cell is in the tab order; arrow keys move it. Defaults to the spot row, first column.
  const [active, setActive] = useState<{ ri: number; ci: number } | null>(null);
  const spotRow = Math.max(0, rows.findIndex((x) => x.atSpot));
  const nRows = matrix.length;
  const nCols = matrix[0]?.length ?? 0;
  const activeRi = active && active.ri < nRows ? active.ri : spotRow;
  const activeCi = active && active.ci < nCols ? active.ci : 0;

  const cellEl = (ri: number, ci: number) => boxRef.current?.querySelector<HTMLTableCellElement>(`[data-heat-cell="${ri}-${ci}"]`) ?? null;
  const showAt = (ri: number, ci: number, el: HTMLElement | null) => {
    const box = boxRef.current?.getBoundingClientRect();
    if (!box || !el) return;
    const cell = el.getBoundingClientRect();
    setHover({ ri, ci, left: cell.left - box.left + cell.width / 2, top: cell.top - box.top });
  };
  const onCellKey = (ri: number, ci: number) => (e: KeyboardEvent<HTMLTableCellElement>) => {
    let next: { ri: number; ci: number } | null = null;
    if (e.key === "ArrowUp") next = { ri: Math.max(0, ri - 1), ci };
    else if (e.key === "ArrowDown") next = { ri: Math.min(nRows - 1, ri + 1), ci };
    else if (e.key === "ArrowLeft") next = { ri, ci: Math.max(0, ci - 1) };
    else if (e.key === "ArrowRight") next = { ri, ci: Math.min(nCols - 1, ci + 1) };
    else if (e.key === "Home") next = e.ctrlKey ? { ri: 0, ci: 0 } : { ri, ci: 0 };
    else if (e.key === "End") next = e.ctrlKey ? { ri: nRows - 1, ci: nCols - 1 } : { ri, ci: nCols - 1 };
    else if (e.key === "Escape") {
      if (hover) {
        e.preventDefault();
        e.stopPropagation();
        setHover(null);
      }
      return;
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      showAt(ri, ci, e.currentTarget);
      return;
    }
    if (!next) return;
    e.preventDefault();
    setActive(next);
    cellEl(next.ri, next.ci)?.focus();
  };
  const onCellFocus = (ri: number, ci: number) => (e: FocusEvent<HTMLTableCellElement>) => {
    setActive({ ri, ci });
    showAt(ri, ci, e.currentTarget);
  };
  const onBoxBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (!boxRef.current?.contains(e.relatedTarget as Node | null)) setHover(null);
  };
  const onScroll = () => {
    // Keep the tooltip on a focused cell (focus scrolls it into view); drop a mouse-hover one.
    const focused = typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
    const key = focused?.dataset?.heatCell;
    if (key && boxRef.current?.contains(focused)) {
      const [ri, ci] = key.split("-").map(Number);
      showAt(ri, ci, focused);
    } else setHover(null);
  };

  const display = (v: number) => {
    if (!Number.isFinite(v)) return "—";
    if (unit === "pct" && denom) return `${v >= 0 ? "+" : "−"}${Math.abs((v / denom) * 100).toFixed(0)}%`;
    return formatCompactIN(Math.round(v), { decimals: Math.abs(v) >= 1e5 ? 2 : 1 });
  };

  const colLabel = (i: number) => {
    const c = columns[i];
    if (!c) return "";
    if (c.label === "Now") return "Now";
    if (c.label === "At expiry") return "Expiry";
    if (c.label.startsWith("Expiry day ")) return c.label.replace("Expiry day ", "Exp ");
    return c.label.replace(" close", "");
  };

  const cellLabel = (ri: number, ci: number, v: number) => {
    const row = rows[ri];
    const c = columns[ci];
    if (!row || !c) return "";
    const pct = spot > 0 ? formatPct(((row.spot - spot) / spot) * 100, { decimals: 1, signed: true }) : "";
    const pnl = Number.isFinite(v) ? formatINR(v, { decimals: 0 }) : "no value";
    return `${formatStrike(Math.round(row.spot))}${pct ? ` (${pct})` : ""}, ${colLabel(ci)}, T+${daysFromNow(c.at, now)}: P&L ${pnl}`;
  };

  const exportCsv = () => {
    const header = ["Spot", ...columns.map((_, i) => colLabel(i))];
    const body = rows.map((row, ri) => [row.spot, ...(matrix[ri] ?? []).map((v) => (unit === "pct" && denom ? (v / denom) * 100 : v))]);
    downloadText(toCsv(header, body), `${symbol}-pnl-table-${unit === "pct" ? "pct" : "inr"}.csv`);
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            <Grid3x3 className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> P&L heatmap
            <span className="text-body-sm font-normal text-muted-foreground">spot × date{ivShift !== 0 ? `, IV ${ivShift > 0 ? "+" : "−"}${Math.abs(ivShift * 100).toFixed(1)} pts` : ""}</span>
          </CardTitle>
          <div className="flex flex-wrap items-center gap-1.5">
            <Segmented ariaLabel="Rows" value={rowMode} onChange={setRowMode} options={[{ value: "sigma", label: "σ steps" }, { value: "strikes", label: "Strikes" }]} />
            <Segmented
              ariaLabel="Units"
              value={unit}
              onChange={setUnit}
              options={[
                { value: "inr", label: "₹" },
                { value: "pct", label: `% ${denomLabel}`, title: `P&L as a percentage of ${denomLabel}` },
              ]}
            />
            <Button type="button" variant="outline" size="pill" onClick={exportCsv} disabled={matrix.length === 0}>
              <Download /> CSV
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {matrix.length === 0 ? (
          <p className="py-6 text-center text-body text-muted-foreground">Add legs to see P&L across prices and dates.</p>
        ) : (
          <div ref={boxRef} className="relative" onMouseLeave={() => setHover(null)} onBlur={onBoxBlur}>
            <p id="pnl-heat-help" className="sr-only">Use the arrow keys to move between cells. Each cell shows its price, date and P&L.</p>
            <div ref={scrollRef0} className="overflow-x-auto rounded-md border border-separator" onScroll={onScroll}>
              <table className="w-full min-w-[480px] border-collapse text-body-sm">
                <caption className="sr-only">Model P&L by underlying price (rows) and date (columns)</caption>
                <thead>
                  <tr className="bg-surface [&>th]:shadow-[inset_0_calc(-1*var(--hairline))_0_hsl(var(--separator-strong))]">
                    <th scope="col" className="sticky left-0 z-10 w-[1%] bg-surface px-2 py-1.5 text-left text-label text-muted-foreground">
                      {symbol}
                    </th>
                    {columns.map((c, i) => (
                      <th key={c.at.getTime()} scope="col" className={cn("px-1.5 py-1.5 text-right text-label text-muted-foreground", c.label === "At expiry" && "text-foreground")}>
                        {colLabel(i)}
                        <span className="block text-micro font-normal text-muted-foreground">T+{daysFromNow(c.at, now)}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, ri) => (
                    <tr key={`${row.spot}-${ri}`} className={cn("border-t border-separator", row.atSpot && "outline outline-1 -outline-offset-1 outline-primary/45")}>
                      <th scope="row" className={cn("sticky left-0 z-10 w-[1%] whitespace-nowrap bg-card px-2 py-1 text-left font-num font-medium", row.atSpot && "bg-wash-brand")}>
                        {formatStrike(Math.round(row.spot))}
                        <span className="ml-1 text-micro font-normal text-muted-foreground">{row.label}</span>
                      </th>
                      {(matrix[ri] ?? []).map((v, ci) => (
                        <td
                          key={ci}
                          data-heat-cell={`${ri}-${ci}`}
                          tabIndex={ri === activeRi && ci === activeCi ? 0 : -1}
                          aria-label={cellLabel(ri, ci, v)}
                          aria-describedby={ri === activeRi && ci === activeCi ? "pnl-heat-help" : undefined}
                          className={cn(
                            "cursor-default px-1.5 py-1 text-right font-num focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary",
                            hover?.ri === ri && hover?.ci === ci && "outline outline-1 -outline-offset-1 outline-foreground/50",
                          )}
                          style={{ backgroundColor: heatCellColor(v, maxAbs) }}
                          onMouseEnter={(e) => showAt(ri, ci, e.currentTarget)}
                          onClick={(e) => showAt(ri, ci, e.currentTarget)}
                          onFocus={onCellFocus(ri, ci)}
                          onKeyDown={onCellKey(ri, ci)}
                        >
                          {display(v)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {hover && matrix[hover.ri] && columns[hover.ci] && (
              <HeatTooltip
                left={hover.left}
                top={hover.top}
                spot={rows[hover.ri].spot}
                spotPct={spot > 0 ? ((rows[hover.ri].spot - spot) / spot) * 100 : NaN}
                when={colLabel(hover.ci)}
                tPlus={daysFromNow(columns[hover.ci].at, now)}
                dte={daysToExpiry(columns[hover.ci].at, frontExpiry)}
                value={matrix[hover.ri][hover.ci]}
                pctOf={denom ? { pct: (matrix[hover.ri][hover.ci] / denom) * 100, label: denomLabel } : null}
              />
            )}
          </div>
        )}
        {matrix.length > 0 && <HeatLegend min={grid.min} max={grid.max} />}
        <div className="mt-2 space-y-1 text-body-sm text-muted-foreground">
          <p>
            Model values (Black-76, current IV{ivShift !== 0 ? " with your shift" : ""}). {footnote.columns} {rowMode === "sigma" ? "σ = ATM IV × √time to expiry." : ""}
          </p>
          {footnote.gapNote && <p>{footnote.gapNote}</p>}
        </div>
      </CardContent>
    </Card>
  );
}

function HeatTooltip(p: { left: number; top: number; spot: number; spotPct: number; when: string; tPlus: number; dte: number; value: number; pctOf: { pct: number; label: string } | null }) {
  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute z-20 min-w-[11rem] -translate-x-1/2 -translate-y-full rounded-md border border-separator bg-popover px-2.5 py-2 text-body-sm text-popover-foreground shadow-float"
      style={{ left: p.left, top: p.top - 6 }}
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-num font-[550]">{formatStrike(Math.round(p.spot))}</span>
        <span className="font-num text-micro text-muted-foreground">{formatPct(p.spotPct, { decimals: 1, signed: true })}</span>
      </div>
      <div className="text-muted-foreground">
        {p.when} · T+{p.tPlus} · {p.dte} day{p.dte === 1 ? "" : "s"} to expiry
      </div>
      <div className={cn("mt-1 font-num text-body font-semibold", p.value >= 0 ? "text-bullish" : "text-bearish")}>{formatINR(p.value, { decimals: 0 })}</div>
      {p.pctOf && Number.isFinite(p.pctOf.pct) && (
        <div className="font-num text-muted-foreground">
          {formatPct(p.pctOf.pct, { decimals: 0, signed: true })} of {p.pctOf.label}
        </div>
      )}
    </div>
  );
}

/** Loss-to-gain scale in the meaning tokens (swapped in the colour-blind palette). */
function HeatLegend({ min, max }: { min: number; max: number }) {
  const bg = `linear-gradient(to right, ${tokenColor("bearish", 0.6)}, ${tokenColor("bearish", 0.06)} 50%, ${tokenColor("bullish", 0.06)} 50%, ${tokenColor("bullish", 0.6)})`;
  return (
    <div className="mt-2 flex items-center gap-2 text-micro text-muted-foreground" aria-hidden="true">
      <span className="font-num">{Number.isFinite(min) && min < 0 ? formatCompactIN(min, { decimals: 1 }) : "Loss"}</span>
      <span className="h-2 flex-1 rounded-full sm:max-w-[16rem]" style={{ background: bg }} />
      <span className="font-num">{Number.isFinite(max) && max > 0 ? formatCompactIN(max, { decimals: 1 }) : "Gain"}</span>
    </div>
  );
}
