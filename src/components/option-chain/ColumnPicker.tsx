import { Columns3, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { columnDefs, type ColumnGroup } from "./columns";
import { PRESETS, matchPreset, normaliseColumns, presetColumns, type ChainDensity, type ColumnId, type ColumnPrefs, type PresetId } from "./preferences";

export interface ColumnPickerProps {
  prefs: ColumnPrefs;
  onChange: (p: ColumnPrefs) => void;
  /** Row height; the switch is shown when both are given. */
  density?: ChainDensity;
  onDensity?: (d: ChainDensity) => void;
}

const DENSITIES: Array<[ChainDensity, string]> = [
  ["comfortable", "Comfortable"],
  ["compact", "Dense"],
];

const SECTION_LABEL = "mb-1.5 text-[11px] font-semibold uppercase tracking-[0.04em] text-muted-foreground";

const GROUPS: ColumnGroup[] = ["OI & volume", "Price", "Greeks", "Probability", "Liquidity"];

export function ColumnPicker({ prefs, onChange, density, onDensity }: ColumnPickerProps) {
  const toggle = (id: ColumnId, on: boolean) => {
    const next = normaliseColumns(on ? [...prefs.visible, id] : prefs.visible.filter((x) => x !== id));
    if (next.length === 0) return; // keep at least one column
    onChange({ preset: matchPreset(next), visible: next });
  };
  const applyPreset = (p: Exclude<PresetId, "custom">) => onChange({ preset: p, visible: presetColumns(p) });

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" className="h-8 gap-1.5 rounded-pill px-2.5 text-[13px] font-medium text-muted-foreground hover:text-foreground [&_svg]:h-4 [&_svg]:w-4">
          <Columns3 aria-hidden="true" />
          <span className="sr-only">Columns:</span>
          <span className="hidden sm:inline">{prefs.preset === "custom" ? "Custom" : PRESETS[prefs.preset].label}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[300px] p-0">
        <div className="border-b border-border p-3">
          <p className={SECTION_LABEL}>Presets</p>
          <div className="grid grid-cols-2 gap-1" role="radiogroup" aria-label="Column presets">
            {(Object.keys(PRESETS) as Array<Exclude<PresetId, "custom">>).map((p) => {
              const active = prefs.preset === p;
              return (
                <button
                  key={p}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => applyPreset(p)}
                  title={PRESETS[p].description}
                  className={cn(
                    "flex h-8 items-center justify-between gap-1 rounded-pill border px-3 text-left text-[13px] transition-[background-color,border-color] duration-fast focus-visible:shadow-focus focus-visible:outline-none",
                    active ? "border-foreground/80 bg-foreground/[0.05] font-medium text-foreground" : "border-border text-foreground/85 hover:bg-foreground/[0.03]",
                  )}
                >
                  <span className="truncate">{PRESETS[p].label}</span>
                  {active && <Check className="h-3.5 w-3.5 shrink-0 text-primary-ink" />}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-[12px] leading-4 text-muted-foreground">Saved on this device. Columns mirror on the put side.</p>
        </div>
        {density && onDensity && (
          <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-muted-foreground">Row height</p>
            <div role="radiogroup" aria-label="Row height" className="inline-flex h-8 items-center rounded-pill border border-border p-0.5">
              {DENSITIES.map(([d, label]) => (
                <button
                  key={d}
                  type="button"
                  role="radio"
                  aria-checked={density === d}
                  onClick={() => onDensity(d)}
                  className={cn(
                    "h-[26px] rounded-pill px-3 text-[12px] font-medium transition-colors duration-fast focus-visible:shadow-focus focus-visible:outline-none",
                    density === d ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="max-h-[320px] space-y-3 overflow-y-auto p-3">
          {GROUPS.map((g) => (
            <fieldset key={g}>
              <legend className={SECTION_LABEL}>{g}</legend>
              <div className="grid grid-cols-2 gap-x-2 gap-y-1">
                {columnDefs.filter((c) => c.group === g).map((c) => {
                  const checked = prefs.visible.includes(c.id);
                  const inputId = `col-${c.id}`;
                  return (
                    <label key={c.id} htmlFor={inputId} className="flex h-7 cursor-pointer items-center gap-2 rounded-pill px-1.5 text-[13px] hover:bg-foreground/[0.04]" title={c.description}>
                      <Checkbox id={inputId} checked={checked} onCheckedChange={(v) => toggle(c.id, v === true)} />
                      <span className="truncate">{c.label}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
