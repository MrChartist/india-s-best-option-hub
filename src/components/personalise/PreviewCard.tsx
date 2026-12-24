/**
 * Live preview of the appearance settings: a price line, chips, a table row and buttons, drawn with
 * the real components and tokens so it changes exactly as the rest of the terminal will.
 * The figures are fixed examples (labelled as such), never market data.
 */
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatCompactIN, formatNumberIN, formatPct, formatSigned, formatStrike, setNumberGrouping } from "@/lib/options/format";
import type { Preferences } from "@/lib/preferences";
import { cn } from "@/lib/utils";

const EXAMPLE = {
  value: 24512.35,
  change: 125.4,
  changePct: 0.51,
  turnover: 123456789.5,
  rows: [{ strike: 24500, ltp: 182.6, oi: 1234567, chgPct: -3.42 }],
};

export function PreviewCard({ prefs, className }: { prefs: Preferences; className?: string }) {
  const a = prefs.appearance;
  // Format with the grouping being previewed (applyPreferences sets the same value app-wide).
  setNumberGrouping(a.numberGrouping);
  const up = EXAMPLE.change > 0;
  return (
    // contain:inline-size keeps the example table's natural width from widening the page's grid
    // column on a 320 px phone: the card takes the width it is given and the content fits inside.
    <section aria-label="Preview" className={cn("min-w-0 max-w-full overflow-hidden rounded-card border border-border bg-card [contain:inline-size]", className)} data-testid="personalise-preview">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 px-4 pt-3">
        <h2 className="text-headline text-foreground">Preview</h2>
        <span className="text-label text-muted-foreground">Example values</span>
      </div>

      {/* Price line */}
      <div className="px-4 pb-3 pt-2">
        <p className="text-label text-muted-foreground">NIFTY 50</p>
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-num text-num-lg tabular-nums text-foreground">{formatNumberIN(EXAMPLE.value, 2)}</span>
          <span className={cn("font-num text-body tabular-nums", up ? "text-bullish" : "text-bearish")}>
            {a.showPoints ? <span data-preview-points="">{formatSigned(EXAMPLE.change)} </span> : null}
            {a.showPoints ? `(${formatPct(EXAMPLE.changePct)})` : formatPct(EXAMPLE.changePct, { signed: true })}
          </span>
        </p>
        <p className="mt-0.5 text-body-sm font-regular text-muted-foreground">
          Turnover <span className="font-num tabular-nums text-foreground">₹{formatNumberIN(EXAMPLE.turnover, 0)}</span>
          {" · "}
          <span className="font-num tabular-nums">{formatCompactIN(EXAMPLE.turnover, { symbol: true })}</span>
        </p>
      </div>

      {/* Chips */}
      <div className="flex flex-wrap gap-2 px-4 pb-3 pointer-events-none" aria-hidden="true">
        <Chip selected tabIndex={-1}>
          Weekly
        </Chip>
        <Chip tabIndex={-1}>Monthly</Chip>
        <Chip tone="ink" selected tabIndex={-1}>
          26 Dec
        </Chip>
      </div>

      {/* Table row */}
      <div className="border-y border-border">
        {/* Slimmer gutters than a full-width table so every column fits the 320 px side panel, even at
            120% text. Personalise › Density still changes the row height and padding. */}
        <Table aria-label="Example option chain row" className="[&_:is(td,th)]:px-2.5 [&_:is(td,th):first-child]:pl-4 [&_:is(td,th):last-child]:pr-4">
          <TableHeader>
            <TableRow>
              <TableHead>Strike</TableHead>
              <TableHead className="text-right">LTP · Chg %</TableHead>
              <TableHead className="text-right">OI</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {EXAMPLE.rows.map((r) => (
              <TableRow key={r.strike}>
                <TableCell className="font-[550]">{formatStrike(r.strike)}</TableCell>
                {/* Two-line cell, as in the option chain: price, with its change underneath. */}
                <TableCell className="text-right">
                  <span className="block whitespace-nowrap">{formatNumberIN(r.ltp, 2)}</span>
                  <span className={cn("block whitespace-nowrap text-body-sm", r.chgPct < 0 ? "text-bearish" : "text-bullish")}>{formatPct(r.chgPct, { signed: true })}</span>
                </TableCell>
                <TableCell className="whitespace-nowrap text-right">{formatNumberIN(r.oi, 0)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {/* Buttons */}
      <div className="flex flex-wrap items-center gap-2 p-4 pointer-events-none" aria-hidden="true">
        <Button tabIndex={-1}>Save layout</Button>
        <Button variant="secondary" tabIndex={-1}>
          Cancel
        </Button>
      </div>
    </section>
  );
}
