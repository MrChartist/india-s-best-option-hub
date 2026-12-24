import { SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { DEFAULT_WATCH_VIEW, WATCH_COLUMNS, WATCH_COLUMN_LABELS, toggleWatchColumn, type WatchDensity, type WatchView } from "./prefs";

const SECTION_LABEL = "mb-1.5 text-[11px] font-semibold uppercase tracking-[0.04em] text-muted-foreground";
const DENSITIES: Array<[WatchDensity, string]> = [
  ["comfortable", "Comfortable"],
  ["compact", "Dense"],
];

/** "View" menu: optional table columns and row height, saved on this device with the sort. */
export function ViewMenu({ view, onChange }: { view: WatchView; onChange: (v: WatchView) => void }) {
  const isDefault = JSON.stringify(view) === JSON.stringify(DEFAULT_WATCH_VIEW);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" className="h-9 shrink-0 gap-1.5 rounded-pill px-3 text-muted-foreground hover:text-foreground [@media(pointer:coarse)]:h-11">
          <SlidersHorizontal className="!size-4" aria-hidden="true" />
          <span className="max-sm:sr-only">View</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="menu-sheet w-[300px] p-3" aria-label="Watchlist view">
        <fieldset className="hidden md:block">
          <legend className={SECTION_LABEL}>Columns</legend>
          {WATCH_COLUMNS.map((c) => (
            <label key={c} htmlFor={`wl-col-${c}`} className="flex h-9 cursor-pointer items-center justify-between gap-2 rounded-pill px-1 text-[13px]">
              <span>{WATCH_COLUMN_LABELS[c]}</span>
              <Switch id={`wl-col-${c}`} checked={view.columns.includes(c)} onCheckedChange={(on) => onChange(toggleWatchColumn(view, c, on))} />
            </label>
          ))}
        </fieldset>
        <div className="mt-2 flex items-center justify-between gap-2 md:border-t md:border-border md:pt-3">
          <p className="whitespace-nowrap text-[11px] font-semibold uppercase tracking-[0.04em] text-muted-foreground">Row height</p>
          <div role="radiogroup" aria-label="Row height" className="inline-flex items-center rounded-pill border border-border p-0.5">
            {DENSITIES.map(([d, label]) => (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={view.density === d}
                onClick={() => onChange({ ...view, density: d })}
                className={cn(
                  "h-[26px] rounded-pill px-3 text-[12px] font-medium transition-colors duration-fast focus-visible:shadow-focus focus-visible:outline-none [@media(pointer:coarse)]:h-10",
                  view.density === d ? "bg-primary text-primary-foreground shadow-segment" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-3 flex items-center justify-between gap-2">
          <p className="text-[12px] leading-4 text-muted-foreground">Saved on this device, with your sort.</p>
          <Button variant="ghost" size="sm" disabled={isDefault} onClick={() => onChange(DEFAULT_WATCH_VIEW)} className="shrink-0 rounded-pill">
            Reset
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
