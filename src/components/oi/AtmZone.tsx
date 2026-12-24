/** The strikes nearest spot, calls on the left and puts on the right, with the zone's totals in the last row. */
import { useMemo } from "react";
import { Link } from "react-router-dom";
import { Crosshair } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { OptionData } from "@/lib/mockData";
import { contractPath } from "@/lib/history/contractSeries";
import { formatPct, formatSigned } from "@/lib/options";
import { getATMZoneAnalysis, pcrSignal } from "@/lib/oiUtils";
import { cn } from "@/lib/utils";
import { fmtOI, fmtOIChange, fmtRatio, fmtStrike } from "./format";
import { ModuleHeader, Segmented } from "./shared";

const ZONE_SIZES = [2, 5] as const;
const pct = (v: number | null) => (v === null ? "" : ` (${formatPct(v, { decimals: 1, signed: true })})`);

function Leg({ side, oi, chg, chgPct, max, href, strike }: { side: "CE" | "PE"; oi: number; chg: number | null; chgPct: number | null; max: number; href?: string; strike: number }) {
  const call = side === "CE";
  const body = (
    <>
      <span className={cn("absolute inset-y-1.5 rounded-[6px]", call ? "right-0 bg-chart-call/25" : "left-0 bg-chart-put/25")} style={{ width: `${Math.max(1, (oi / max) * 100)}%` }} aria-hidden="true" />
      <span className="relative block font-num text-[15px] font-semibold leading-5 tabular-nums">{fmtOI(oi)}</span>
      <span className="relative block font-num text-[12px] leading-4 tabular-nums text-muted-foreground">
        {fmtOIChange(chg)}
        <span className="max-[359px]:hidden">{pct(chgPct)}</span>
      </span>
    </>
  );
  const cls = cn("relative block px-2.5 py-2", call ? "text-right" : "text-left");
  if (!href) return <span className={cls}>{body}</span>;
  return (
    <Link to={href} aria-label={`${fmtStrike(strike)} ${side}: OI ${fmtOI(oi)}, ${fmtOIChange(chg)} today. Open the contract page`} className={cn(cls, "rounded-[8px] transition-colors duration-fast hover:bg-foreground/[0.04] focus-visible:shadow-focus focus-visible:outline-none")}>
      {body}
    </Link>
  );
}

export function AtmZone({
  symbol,
  expiry,
  chain,
  spot,
  perSide,
  onPerSide,
  highlight,
}: {
  symbol: string;
  expiry: string;
  chain: OptionData[];
  spot: number;
  perSide: number;
  onPerSide: (n: number) => void;
  highlight?: number;
}) {
  const zone = useMemo(() => getATMZoneAnalysis(chain, spot, undefined, perSide), [chain, spot, perSide]);
  const max = Math.max(1, ...zone.strikeData.flatMap((s) => [s.ceOI, s.peOI]));
  const href = (strike: number, type: "CE" | "PE") => (expiry ? contractPath(symbol, expiry, strike, type) : undefined);
  return (
    <Card className="overflow-hidden">
      <ModuleHeader
        icon={<Crosshair className="text-[hsl(var(--tone-blue-ink))]" />}
        title="ATM zone"
        hint={`The ATM strike and ${zone.perSide} strikes each side. The small figures are today's OI change. PCR change compares the zone now with the previous close (OI minus today's change). Tap a figure to open that contract.`}
        right={<Segmented<number> label="Strikes each side of ATM" value={perSide} onChange={onPerSide} options={ZONE_SIZES.map((n) => ({ value: n, label: `± ${n}` }))} />}
      />
      <div className="px-1.5 pb-1.5">
        <Table className="table-fixed">
          <TableHeader>
            <TableRow>
              <TableHead className="h-9 px-2.5 text-right text-chart-call">Call OI</TableHead>
              <TableHead className="h-9 w-[104px] px-1 text-center">Strike</TableHead>
              <TableHead className="h-9 px-2.5 text-left text-chart-put">Put OI</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {zone.strikeData.map((s) => (
              <TableRow key={s.strike} className={cn(highlight === s.strike && "outline outline-2 -outline-offset-2 outline-primary")}>
                <TableCell className="p-0">
                  <Leg side="CE" oi={s.ceOI} chg={s.ceOIChg} chgPct={s.ceOIChgPct} max={max} strike={s.strike} href={href(s.strike, "CE")} />
                </TableCell>
                <TableCell className="px-1 py-2 text-center">
                  <span className={cn("inline-block rounded-pill px-2 font-num text-[15px] font-semibold leading-6 tabular-nums", s.isATM && "bg-primary text-primary-foreground")}>
                    {fmtStrike(s.strike)}
                    {s.isATM ? <span className="sr-only"> (ATM)</span> : null}
                  </span>
                  <span className="block text-[12px] leading-4 tabular-nums text-muted-foreground">PCR {fmtRatio(s.pcr)}</span>
                </TableCell>
                <TableCell className="p-0">
                  <Leg side="PE" oi={s.peOI} chg={s.peOIChg} chgPct={s.peOIChgPct} max={max} strike={s.strike} href={href(s.strike, "PE")} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell className="px-2.5 py-2 text-right">
                <span className="block font-semibold leading-5">{fmtOI(zone.totalCEOI)}</span>
                <span className="block text-[12px] leading-4 text-muted-foreground">
                  {fmtOIChange(zone.totalCEOIChg)}
                  <span className="max-[359px]:hidden">{pct(zone.ceOIChgPercent)}</span>
                </span>
              </TableCell>
              <TableCell className="px-1 py-2 text-center">
                <span className={cn("block font-semibold leading-5", pcrSignal(zone.pcr).className)}>PCR {fmtRatio(zone.pcr)}</span>
                <span className="block text-[12px] leading-4 text-muted-foreground" title={zone.prevPcr !== null && zone.prevPcr > 0 ? `Previous close ${zone.prevPcr.toFixed(2)}` : undefined}>
                  {zone.pcrChange === null ? "Change —" : `${formatSigned(zone.pcrChange, 2)} today`}
                </span>
              </TableCell>
              <TableCell className="px-2.5 py-2 text-left">
                <span className="block font-semibold leading-5">{fmtOI(zone.totalPEOI)}</span>
                <span className="block text-[12px] leading-4 text-muted-foreground">
                  {fmtOIChange(zone.totalPEOIChg)}
                  <span className="max-[359px]:hidden">{pct(zone.peOIChgPercent)}</span>
                </span>
              </TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </div>
    </Card>
  );
}
