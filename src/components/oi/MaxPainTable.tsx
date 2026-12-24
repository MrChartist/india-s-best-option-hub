import type { ReactNode } from "react";
import { Table2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { NARROW_TABLE } from "./kit";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import MetricHelp from "@/components/learn/MetricHelp";
import { dteLabel, formatDateIST, formatNumberIN } from "@/lib/options";
import type { ExpirySummary } from "@/lib/oiUtils";
import { cn } from "@/lib/utils";
import { emMethodTag } from "./emMethod";
import { fmtStrike } from "./format";
import { EmptyState, ModuleHeader } from "./shared";

export interface ExpiryRow extends ExpirySummary {
  sample: boolean;
}

const signed = (v: number, body: string) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${body}`;
const cell = "px-1.5 py-2 text-right sm:px-4";
const small = "block text-[12px] font-normal leading-4 text-muted-foreground";

/** How near max pain is, in expected moves, in words as well as a number. */
function emTone(m: number | null): string {
  if (m === null) return "text-muted-foreground";
  if (m <= 0.5) return "text-bullish";
  if (m <= 1) return "text-warning";
  return "text-muted-foreground";
}

/**
 * Max pain across expiries with the distance from spot in points, percent and multiples of the
 * expected move. Within 0.5× EM, max pain is a realistic settlement magnet; beyond 1× it rarely is.
 */
export function MaxPainTable({ rows, spot, selected, onSelect, loading, right, note }: { rows: ExpiryRow[]; spot: number; selected: string; onSelect: (expiry: string) => void; loading?: boolean; right?: ReactNode; note?: ReactNode }) {
  // The app toolbar already says "Sample data" when everything is sample; flag only a mix.
  const mixed = rows.some((r) => r.sample) && rows.some((r) => !r.sample);
  return (
    <Card className="overflow-hidden">
      <ModuleHeader
        icon={<Table2 className="text-[hsl(var(--tone-orange-ink))]" />}
        title="Max pain across expiries"
        hint="Distance is max pain minus spot, so a plus means max pain sits above spot. Move is the 1σ expected move to that expiry; × is the distance divided by it. IV 1σ comes from ATM implied volatility, Straddle ×0.85 is used where IV was missing. Tap a row to chart that expiry."
        note={note}
        right={
          <>
            {mixed ? <Badge variant="warning">Includes sample data</Badge> : null}
            {right}
          </>
        }
      />
      {rows.length === 0 ? (
        <EmptyState icon={<Table2 className="h-5 w-5" />} title={loading ? "Loading expiries…" : "No expiry chains available"} />
      ) : (
        <Table className={cn("table-fixed", NARROW_TABLE)}>
          <TableHeader>
            <TableRow>
              <TableHead className="w-[31%] pr-1">Expiry</TableHead>
              <TableHead className={cell}>
                <MetricHelp metric="maxPain">Max pain</MetricHelp>
              </TableHead>
              <TableHead className={cell}>From spot</TableHead>
              <TableHead className={cell}>
                <MetricHelp metric="em">Move</MetricHelp>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => {
              const active = r.expiry === selected;
              return (
                <TableRow key={r.expiry} onClick={() => onSelect(r.expiry)} className="cursor-pointer" data-state={active ? "selected" : undefined} aria-selected={active}>
                  <TableCell className="py-0 pr-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelect(r.expiry);
                      }}
                      className={cn("block min-h-[52px] w-full rounded-chip text-left font-semibold hover:text-primary-ink focus-visible:shadow-focus focus-visible:outline-none", active && "text-primary-ink")}
                      aria-label={`Show ${formatDateIST(r.expiry)} expiry${r.sample ? " (sample data)" : ""}`}
                    >
                      <span className="block leading-5">
                        {formatDateIST(r.expiry).replace(/ \d{4}$/, "")}
                        <span className="max-[359px]:hidden">{formatDateIST(r.expiry).match(/ \d{4}$/)?.[0]}</span>
                      </span>
                      <span className={small}>
                        {dteLabel(r.expiry)}
                        {mixed && r.sample ? <span className="text-warning"> · Sample</span> : null}
                      </span>
                    </button>
                  </TableCell>
                  <TableCell className={cell}>
                    <span className="block text-[15px] font-semibold leading-5">{fmtStrike(r.maxPain)}</span>
                    <span className={small}>PCR {r.pcr.pcrOI > 0 ? r.pcr.pcrOI.toFixed(2) : "—"}</span>
                  </TableCell>
                  <TableCell className={cell}>
                    <span className="block text-[15px] font-semibold leading-5">{r.distance === null ? "—" : signed(r.distance, formatNumberIN(Math.abs(r.distance), 0))}</span>
                    <span className={small}>{r.distancePct === null ? "—" : signed(r.distancePct, `${Math.abs(r.distancePct).toFixed(2)}%`)}</span>
                  </TableCell>
                  <TableCell className={cell} title={r.emSource === "iv" ? "1σ move from ATM implied volatility" : r.emSource ? "0.85 × ATM straddle (IV missing)" : undefined}>
                    <span className="block text-[15px] font-semibold leading-5">
                      {r.expectedMove === null ? "—" : `±${formatNumberIN(r.expectedMove, 0)}`}
                      {r.emSource ? <span className="sr-only"> {emMethodTag(r.emSource)}</span> : null}
                    </span>
                    <span className={cn(small, "font-medium", emTone(r.emMultiple))}>{r.emMultiple === null ? "—" : `${r.emMultiple.toFixed(2)}×`}
                      {r.emMultiple === null ? null : <span className="max-[359px]:hidden"> away</span>}</span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      <p className="px-4 py-2.5 text-body-sm text-muted-foreground">
        Spot {spot > 0 ? formatNumberIN(spot, 2) : "—"}. Under 0.5× away, max pain is well inside the move options price in; over 1× it is outside.
      </p>
    </Card>
  );
}
