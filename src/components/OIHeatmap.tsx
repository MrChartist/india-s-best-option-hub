import { Fragment, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Flame } from "lucide-react";
import { type OptionData } from "@/lib/mockData";
import { tokenColor } from "@/lib/chartTheme";
import { findATMStrike } from "@/lib/options";
import { significantStrikes, maxLegOI, SIGNIFICANT_OI_FRACTION, windowAround } from "@/lib/oiUtils";
import { EmptyState, ModuleHeader } from "@/components/oi/shared";
import { fmtOI, fmtOIChange, fmtStrike } from "@/components/oi/format";
import { cn } from "@/lib/utils";
import { touchHitArea } from "@/components/ui/touch-target";

interface OIHeatmapProps {
  chain: OptionData[];
  spotPrice: number;
  /** Kept for API compatibility; the ATM strike is found from the chain. */
  stepSize?: number;
  /** Strike to outline (deep link). */
  highlightStrike?: number;
}

/** Strikes shown each side of ATM before "Show all". */
const HEATMAP_PER_SIDE = 12;

/** One shaded cell: OI next to the strike, today's change beside it. */
function Cell({ side, oi, chg, fill }: { side: "call" | "put"; oi: number; chg: number; fill: string }) {
  return (
    <div className={cn("flex h-8 min-w-0 items-center justify-between gap-2 rounded-[6px] px-2 font-num tabular-nums", side === "put" && "flex-row-reverse")} style={{ backgroundColor: fill }}>
      <span className="truncate text-[11px] text-foreground/85">{fmtOIChange(chg)}</span>
      <span className="text-[13px] font-semibold">{fmtOI(oi)}</span>
    </div>
  );
}

/**
 * Call and put OI per strike as two colour ramps: calls in the call (resistance) colour,
 * puts in the put (support) colour. Strikes under 5% of the largest leg OI are hidden, and the map
 * is capped at ATM ± 12 strikes until "Show all" is pressed. The colour scale always uses the
 * largest OI in the full chain so cells do not change shade when the cap is lifted.
 */
export function OIHeatmap({ chain, spotPrice, highlightStrike }: OIHeatmapProps) {
  const [showAll, setShowAll] = useState(false);
  const heatmapData = useMemo(() => {
    const filtered = significantStrikes(chain, SIGNIFICANT_OI_FRACTION);
    const maxOI = Math.max(maxLegOI(filtered), 1);
    const atm = filtered.length > 0 ? findATMStrike(filtered, spotPrice) : NaN;
    return filtered.map((o) => ({
      strike: o.strikePrice,
      ceIntensity: o.ce.oi / maxOI,
      peIntensity: o.pe.oi / maxOI,
      ceOI: o.ce.oi,
      peOI: o.pe.oi,
      ceOIChg: o.ce.oiChange,
      peOIChg: o.pe.oiChange,
      isATM: o.strikePrice === atm,
    }));
  }, [chain, spotPrice]);

  const atmRow = heatmapData.find((d) => d.isATM);
  const visible = useMemo(() => {
    if (showAll || !atmRow) return heatmapData;
    const win = windowAround(heatmapData, atmRow.strike, HEATMAP_PER_SIDE);
    // Keep a deep-linked strike visible even outside the window.
    if (highlightStrike && !win.some((d) => d.strike === highlightStrike)) {
      const extra = heatmapData.find((d) => d.strike === highlightStrike);
      if (extra) return [...win, extra].sort((a, b) => a.strike - b.strike);
    }
    return win;
  }, [heatmapData, showAll, atmRow, highlightStrike]);
  const hidden = heatmapData.length - visible.length;

  // Capped at 50%: past that the figures on the bright dark-mode green drop under 4.5:1.
  const fill = (intensity: number, token: "chart-call" | "chart-put") => tokenColor(token, 0.08 + Math.max(0, Math.min(1, intensity)) * 0.42);

  return (
    <Card className="overflow-hidden">
      <ModuleHeader
        icon={<Flame className="text-[hsl(var(--tone-orange-ink))]" />}
        title="OI heatmap"
        hint={`Stronger colour means more open interest; the small figure is today's change. ${showAll ? "All strikes" : `ATM ± ${HEATMAP_PER_SIDE} strikes`} holding at least 5% of the largest OI.`}
        right={
          heatmapData.length > HEATMAP_PER_SIDE * 2 + 1 ? (
            <Button variant="outline" size="pill" className="text-body-sm [@media(pointer:coarse)]:h-11" aria-pressed={showAll} onClick={() => setShowAll((v) => !v)}>
              {showAll ? `Show ATM ± ${HEATMAP_PER_SIDE}` : `Show all (${heatmapData.length})`}
            </Button>
          ) : undefined
        }
      />
      <CardContent className="px-3 pb-4 pt-2 sm:px-4">
        {heatmapData.length === 0 ? (
          <EmptyState icon={<Flame className="h-5 w-5" />} title="No open interest to map" />
        ) : (
          <>
            <div className="grid grid-cols-[1fr_76px_1fr] gap-0.5">
              <div className="pb-1.5 text-right text-[12px] font-semibold text-chart-call">Call OI</div>
              <div className="pb-1.5 text-center text-[12px] font-semibold text-muted-foreground">Strike</div>
              <div className="pb-1.5 text-[12px] font-semibold text-chart-put">Put OI</div>

              {visible.map((d) => (
                <Fragment key={d.strike}>
                  <Cell side="call" oi={d.ceOI} chg={d.ceOIChg} fill={fill(d.ceIntensity, "chart-call")} />
                  <div
                    className={cn(
                      "flex h-8 items-center justify-center rounded-[6px] font-num text-[13px] font-semibold tabular-nums",
                      d.isATM && "bg-primary text-primary-foreground",
                      highlightStrike === d.strike && "ring-2 ring-inset ring-primary",
                    )}
                  >
                    {fmtStrike(d.strike)}
                  </div>
                  <Cell side="put" oi={d.peOI} chg={d.peOIChg} fill={fill(d.peIntensity, "chart-put")} />
                </Fragment>
              ))}
            </div>
            {!showAll && hidden > 0 && (
              <p className="mt-2 text-body-sm text-muted-foreground">
                {hidden} far strike{hidden === 1 ? "" : "s"} hidden.{" "}
                <button type="button" className={cn("rounded-chip font-semibold text-primary-ink underline-offset-4 hover:underline focus-visible:shadow-ember focus-visible:outline-none", touchHitArea)} onClick={() => setShowAll(true)}>
                  Show all
                </button>
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
