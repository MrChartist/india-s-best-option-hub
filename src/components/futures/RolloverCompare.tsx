import { Signed } from "@/components/screener/ScreenerUi";
import { formatDateIST } from "@/lib/options";
import { rolloverRead, tdteLabel, type Comparable, type RolloverComparison } from "@/lib/futures/model";
import { cn } from "@/lib/utils";

function Meter({ value, marker, label }: { value: number | null; marker: number | null; label: string }) {
  const w = value === null ? 0 : Math.max(0, Math.min(100, value));
  return (
    <div className="relative h-3 w-full rounded-pill bg-foreground/10" role="img" aria-label={label}>
      <div className="h-full rounded-pill bg-primary" style={{ width: `${w}%` }} />
      {marker !== null ? (
        <span
          aria-hidden="true"
          className="absolute -inset-y-1 w-[3px] rounded-pill bg-foreground shadow-[0_0_0_2px_hsl(var(--card))]"
          style={{ left: `calc(${Math.max(0, Math.min(100, marker))}% - 1px)` }}
        />
      ) : null}
    </div>
  );
}

export interface RolloverCompareProps {
  cmp: RolloverComparison;
  comparables: Comparable[];
  tradingDte: number | null;
}

/** Rollover % and roll cost now against the average of the last three expiries at the same point in the cycle. */
export function RolloverCompare({ cmp, comparables, tradingDte }: RolloverCompareProps) {
  const point = tradingDte === null ? "" : tdteLabel(tradingDte);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-[14px] border border-border p-3">
          <p className="text-[12px] font-medium text-[hsl(var(--tone-purple-ink))]">Rollover now</p>
          <p className="font-num text-[24px] font-semibold leading-8 tracking-[-0.02em] tabular-nums">
            {cmp.current === null ? "—" : `${cmp.current.toFixed(1)}%`}
          </p>
          <p className="text-[13px] leading-5 text-muted-foreground">
            {cmp.average === null ? "3-expiry avg —" : `3-expiry avg ${cmp.average.toFixed(1)}%`}
            {cmp.diff !== null ? (
              <>
                {" · "}
                <span className="whitespace-nowrap"><Signed value={cmp.diff} decimals={1} suffix=" pts" /></span>
              </>
            ) : null}
          </p>
        </div>
        <div className="rounded-[14px] border border-border p-3">
          <p className="text-[12px] font-medium text-[hsl(var(--tone-orange-ink))]">Roll cost p.a.</p>
          <p className="text-[24px] font-semibold leading-8 tracking-[-0.02em]">
            <Signed value={cmp.rollCostAnn} decimals={2} />
          </p>
          <p className="text-[13px] leading-5 text-muted-foreground">
            {cmp.rollCostAvgAnn === null ? "3-expiry avg —" : `3-expiry avg ${cmp.rollCostAvgAnn.toFixed(2)}%`}
            {cmp.rollCostDiff !== null ? (
              <>
                {" · "}
                <span className="whitespace-nowrap"><Signed value={cmp.rollCostDiff} decimals={2} suffix=" pts" /></span>
              </>
            ) : null}
          </p>
        </div>
      </div>
      <Meter
        value={cmp.current}
        marker={cmp.average}
        label={`Rollover ${cmp.current === null ? "unavailable" : `${cmp.current.toFixed(1)} percent`}${cmp.average === null ? "" : `, three-expiry average ${cmp.average.toFixed(1)} percent`}`}
      />
      <p className="text-[13px] leading-5 text-muted-foreground">
        <span className="mr-1 inline-block h-2 w-3 rounded-capsule bg-primary align-middle" aria-hidden="true" /> now
        <span className="mx-1 ml-3 inline-block h-3 w-0.5 bg-foreground align-middle" aria-hidden="true" /> 3-expiry
        average
      </p>
      <p className="text-[14px] leading-5">{rolloverRead(cmp)}</p>
      {comparables.length ? (
        <p className={cn("text-[13px] leading-5 text-muted-foreground")}>
          Compared at {point || "the same point"} of each cycle:{" "}
          {comparables.map((c) => `${formatDateIST(c.date)} (${formatDateIST(c.expiry)} expiry)`).join(" · ")}.
        </p>
      ) : null}
    </div>
  );
}
