import { Scale } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { NARROW_TABLE } from "./kit";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateIST } from "@/lib/options";
import { PCR_BANDS, pcrSignal, type PCRResult } from "@/lib/oiUtils";
import { cn } from "@/lib/utils";
import MetricHelp from "@/components/learn/MetricHelp";
import { EmptyState, ModuleHeader, StatTile } from "./shared";
import { fmtOI, fmtRatio } from "./format";
import type { ExpiryRow } from "./MaxPainTable";

const GAUGE_MAX = 2;
const pct = (v: number) => `${(Math.min(Math.max(v, 0), GAUGE_MAX) / GAUGE_MAX) * 100}%`;

/** PCR on its 0 to 2 scale. The bands are thin coloured lines, the marker sits on them. */
function PCRGauge({ value }: { value: number }) {
  const bands = [
    { from: 0, to: PCR_BANDS.low, cls: "bg-chart-call", label: "Call heavy" },
    { from: PCR_BANDS.low, to: PCR_BANDS.high, cls: "bg-foreground/30", label: "Balanced" },
    { from: PCR_BANDS.high, to: PCR_BANDS.extreme, cls: "bg-chart-put", label: "Put heavy" },
    { from: PCR_BANDS.extreme, to: GAUGE_MAX, cls: "bg-[hsl(var(--tone-orange-ink))]", label: "Extreme" },
  ];
  return (
    <div>
      <div className="relative h-5" role="meter" aria-valuemin={0} aria-valuemax={GAUGE_MAX} aria-valuenow={Math.min(GAUGE_MAX, value)} aria-valuetext={value.toFixed(2)} aria-label="Put-call ratio on the signal scale">
        {bands.map((b) => (
          <div key={b.label} className={cn("absolute top-[7px] h-1.5 rounded-pill", b.cls)} style={{ left: `calc(${pct(b.from)} + 1px)`, width: `calc(${pct(b.to)} - ${pct(b.from)} - 2px)` }} />
        ))}
        {value > 0 && <div className="absolute top-0 h-5 w-5 -translate-x-1/2 rounded-full border-[5px] border-foreground bg-card shadow-[0_0_0_2.5px_hsl(var(--card))]" style={{ left: `clamp(10px, ${pct(value)}, calc(100% - 10px))` }} />}
      </div>
      <div className="relative mt-1 h-4 font-num text-[12px] leading-4 tabular-nums text-muted-foreground" aria-hidden="true">
        <span className="absolute left-0">0</span>
        {[PCR_BANDS.low, PCR_BANDS.high, PCR_BANDS.extreme].map((v) => (
          <span key={v} className="absolute -translate-x-1/2" style={{ left: pct(v) }}>
            {v}
          </span>
        ))}
        <span className="absolute right-0">{GAUGE_MAX}+</span>
      </div>
    </div>
  );
}

function combine(rows: ExpiryRow[]): PCRResult | null {
  if (rows.length < 2) return null;
  let ceOI = 0, peOI = 0, ceVol = 0, peVol = 0, ceChg = 0, peChg = 0;
  for (const r of rows) {
    ceOI += r.pcr.totalCEOI;
    peOI += r.pcr.totalPEOI;
    ceVol += r.pcr.totalCEVol;
    peVol += r.pcr.totalPEVol;
    ceChg += r.pcr.totalCEOIChg;
    peChg += r.pcr.totalPEOIChg;
  }
  const pcrOI = ceOI > 0 ? Math.round((peOI / ceOI) * 100) / 100 : 0;
  const s = pcrSignal(pcrOI);
  return {
    pcrOI,
    pcrVolume: ceVol > 0 ? Math.round((peVol / ceVol) * 100) / 100 : 0,
    pcrChgOI: ceChg > 0 && peChg > 0 ? Math.round((peChg / ceChg) * 100) / 100 : null,
    pcrPremium: null,
    totalCEOI: ceOI,
    totalPEOI: peOI,
    totalCEVol: ceVol,
    totalPEVol: peVol,
    totalCEOIChg: ceChg,
    totalPEOIChg: peChg,
    signal: s.label,
    signalColor: s.className,
    signalTone: s.tone,
  };
}

/**
 * The PCR family for the selected expiry (OI, volume, change-in-OI and traded-premium PCR) plus the
 * same readings for every listed expiry.
 */
export function PCRSuite({ rows, selected, onSelect }: { rows: ExpiryRow[]; selected: string; onSelect: (expiry: string) => void }) {
  const current = rows.find((r) => r.expiry === selected) ?? rows[0];
  const all = combine(rows);
  if (!current) {
    return (
      <Card>
        <EmptyState icon={<Scale className="h-5 w-5" />} title="No chain to compute PCR" />
      </Card>
    );
  }
  const p = current.pcr;
  // Tint sample rows only when live and sample expiries are mixed; otherwise the page header says it.
  const mixed = rows.some((r) => r.sample) && rows.some((r) => !r.sample);
  const sig = pcrSignal(p.pcrOI);
  const tableRows: Array<{ key: string; label: string; pcr: PCRResult; expiry?: string; sample?: boolean }> = [
    ...rows.map((r) => ({ key: r.expiry, label: formatDateIST(r.expiry), pcr: r.pcr, expiry: r.expiry, sample: r.sample })),
    ...(all ? [{ key: "all", label: "All listed", pcr: all }] : []),
  ];

  const num = "px-1 py-2.5 text-right sm:px-4";
  return (
    <Card className="overflow-hidden">
      <ModuleHeader
        icon={<Scale className="text-[hsl(var(--tone-purple-ink))]" />}
        title="Put-call ratio suite"
        hint={`Below ${PCR_BANDS.low} is call heavy, ${PCR_BANDS.low} to ${PCR_BANDS.high} balanced, above ${PCR_BANDS.high} put heavy, above ${PCR_BANDS.extreme} extreme (often read as contrarian). OI PCR sets the reading; the others show where today's activity is. Premium PCR uses LTP × volume.`}
        right={<span className="text-body-sm text-muted-foreground">{formatDateIST(current.expiry)}</span>}
      />
      <CardContent className="space-y-3 px-4 pb-3 pt-1">
        <div>
          <div className="flex items-end justify-between gap-2">
            <p className={cn("font-num text-[34px] font-semibold leading-10 tracking-[-0.03em] tabular-nums", sig.className)}>{fmtRatio(p.pcrOI)}</p>
            <p className={cn("pb-1 text-[13px] font-semibold", sig.className)}>{sig.label}</p>
          </div>
          <div className="mt-2">
            <PCRGauge value={p.pcrOI} />
          </div>
          <p className="mt-1.5 text-body-sm text-muted-foreground">{sig.description}</p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <StatTile label="Volume PCR" value={fmtRatio(p.pcrVolume)} sub={`Put ${fmtOI(p.totalPEVol)} · Call ${fmtOI(p.totalCEVol)}`} />
          <StatTile
            label={<MetricHelp metric="pcrChg">OI change PCR</MetricHelp>}
            value={fmtRatio(p.pcrChgOI)}
            sub={p.pcrChgOI === null ? "Needs OI added both sides" : `Put +${fmtOI(p.totalPEOIChg)} · Call +${fmtOI(p.totalCEOIChg)}`}
          />
          <StatTile label="Premium PCR" value={fmtRatio(p.pcrPremium)} sub={p.pcrPremium === null ? "Not sent by this source" : "Traded premium, puts ÷ calls"} />
          <StatTile label="Put / call OI" value={<span className="max-[359px]:text-[14px]">{`${fmtOI(p.totalPEOI)} / ${fmtOI(p.totalCEOI)}`}</span>} sub="Open interest" />
        </div>
      </CardContent>
      <Table className={cn("table-fixed", NARROW_TABLE)}>
        <TableHeader>
          <TableRow>
            <TableHead className="w-[32%] pr-1">Expiry</TableHead>
            <TableHead className={num}>OI</TableHead>
            <TableHead className={num}>Volume</TableHead>
            <TableHead className={num}>OI chg</TableHead>
            <TableHead className={cn(num, "pr-3")}>Premium</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {tableRows.map((r) => {
            const s = pcrSignal(r.pcr.pcrOI);
            const active = r.expiry === current.expiry;
            return (
              <TableRow key={r.key} data-state={active ? "selected" : undefined} className={cn(!r.expiry && "font-semibold")}>
                <TableCell className="py-0 pr-1">
                  {r.expiry ? (
                    <button
                      type="button"
                      onClick={() => onSelect(r.expiry as string)}
                      className={cn("block min-h-[52px] w-full rounded-chip text-left font-semibold hover:text-primary-ink focus-visible:shadow-focus focus-visible:outline-none", active && "text-primary-ink")}
                      aria-label={`Show ${r.label} expiry${r.sample ? " (sample data)" : ""}`}
                    >
                      <span className="block leading-5">
                        {r.label.replace(/ \d{4}$/, "")}
                        <span className="max-[359px]:hidden">{r.label.match(/ \d{4}$/)?.[0]}</span>
                      </span>
                      <span className={cn("block text-[12px] font-medium leading-4", s.className)}>
                        {s.label.split(" · ")[0]}
                        {mixed && r.sample ? <span className="text-warning"> · Sample</span> : null}
                      </span>
                    </button>
                  ) : (
                    <span className="flex min-h-[52px] flex-col justify-center">
                      <span className="leading-5">{r.label}</span>
                      <span className={cn("text-[12px] font-medium leading-4", s.className)}>{s.label.split(" · ")[0]}</span>
                    </span>
                  )}
                </TableCell>
                <TableCell className={cn(num, "text-[15px] font-semibold", s.className)}>{fmtRatio(r.pcr.pcrOI)}</TableCell>
                <TableCell className={num}>{fmtRatio(r.pcr.pcrVolume)}</TableCell>
                <TableCell className={num}>{fmtRatio(r.pcr.pcrChgOI)}</TableCell>
                <TableCell className={cn(num, "pr-3")}>{fmtRatio(r.pcr.pcrPremium)}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}
