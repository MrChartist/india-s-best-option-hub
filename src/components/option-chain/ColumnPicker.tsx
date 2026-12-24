import { Check, ChevronDown, ChevronUp, Columns3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { columnDefs, type ColumnGroup } from "./columns";
import {
  PHONE_PICKER_PRESETS,
  PICKER_PRESETS,
  PRESETS,
  STRIKE_INLINE_COLUMNS,
  applyCustom,
  applyPreset,
  isDefaultOrder,
  moveColumn,
  orderedColumns,
  resetOrder,
  toggleColumn,
  type ChainDensity,
  type ColumnId,
  type ColumnPrefs,
  type NamedPresetId,
} from "./preferences";

export interface ColumnPickerProps {
  prefs: ColumnPrefs;
  onChange: (p: ColumnPrefs) => void;
  /** Row height; the switch is shown when both are given. */
  density?: ChainDensity;
  onDensity?: (d: ChainDensity) => void;
  /** Phones: a bottom sheet with 44px switch rows instead of the popover. */
  asSheet?: boolean;
}

const DENSITIES: Array<[ChainDensity, string, string]> = [
  ["auto", "Follow app setting", "Use the density chosen in Personalise"],
  ["comfortable", "Comfortable", "52 px two-line rows"],
  ["compact", "Dense", "32 px rows"],
];

const SECTION_LABEL = "mb-1.5 text-[11px] font-semibold uppercase tracking-[0.04em] text-muted-foreground";
const GROUPS: ColumnGroup[] = ["OI & volume", "Price", "Greeks", "Probability", "Liquidity"];
const DEF_BY_ID = new Map(columnDefs.map((c) => [c.id, c] as const));

const presetLabel = (p: ColumnPrefs) => (p.preset === "custom" ? "Custom" : PRESETS[p.preset].label);

/**
 * The body shared by the desktop popover and the phone sheet: presets (Essential, Greeks, OI focus,
 * Full and a remembered Custom set), row height, the shown columns in order with move buttons, and
 * switches for every other column. Everything is saved on this device by the page.
 */
function ColumnsPanel({ prefs, onChange, density, onDensity, touch }: ColumnPickerProps & { touch: boolean }) {
  const presets = touch ? PHONE_PICKER_PRESETS : PICKER_PRESETS;
  const shown = orderedColumns(prefs);
  const movable = shown.filter((id) => !STRIKE_INLINE_COLUMNS.has(id));
  const rowH = touch ? "min-h-11" : "h-8";
  const iconBtn = cn(
    "inline-flex shrink-0 items-center justify-center rounded-pill text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none disabled:pointer-events-none disabled:opacity-30",
    touch ? "h-11 w-11" : "h-7 w-7",
  );
  const chip = (active: boolean) =>
    cn(
      "flex items-center justify-between gap-1 rounded-pill border px-3 text-left text-[13px] transition-[background-color,border-color] duration-fast focus-visible:shadow-focus focus-visible:outline-none disabled:opacity-40",
      touch ? "h-11" : "h-8",
      active ? "border-foreground/80 bg-foreground/[0.05] font-medium text-foreground" : "border-border text-foreground/85 hover:bg-foreground/[0.03]",
    );

  return (
    <>
      <div className="border-b border-border p-3">
        <p className={SECTION_LABEL}>Presets</p>
        <div className="grid grid-cols-2 gap-1" role="radiogroup" aria-label="Column presets">
          {presets.map((p: NamedPresetId) => {
            const active = prefs.preset === p;
            return (
              <button key={p} type="button" role="radio" aria-checked={active} onClick={() => onChange(applyPreset(p, prefs))} title={PRESETS[p].description} className={chip(active)}>
                <span className="truncate">{PRESETS[p].label}</span>
                {active && <Check className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />}
              </button>
            );
          })}
          <button
            type="button"
            role="radio"
            aria-checked={prefs.preset === "custom"}
            disabled={prefs.preset !== "custom" && !prefs.custom}
            onClick={() => onChange(applyCustom(prefs))}
            title={prefs.custom ? "Your own columns and order" : "Turn a column on or off, or move one, to make a custom set"}
            className={chip(prefs.preset === "custom")}
          >
            <span className="truncate">Custom</span>
            {prefs.preset === "custom" && <Check className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />}
          </button>
        </div>
      </div>

      {density && onDensity && (
        <div className="border-b border-border px-3 py-2.5">
          <p id="chain-row-height" className={SECTION_LABEL}>
            Row height
          </p>
          <div role="radiogroup" aria-labelledby="chain-row-height" className="flex w-full items-center rounded-pill border border-border p-0.5">
            {DENSITIES.map(([d, label, hint]) => (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={density === d}
                onClick={() => onDensity(d)}
                title={hint}
                className={cn(
                  "min-w-0 flex-auto whitespace-nowrap rounded-pill px-2.5 text-[12px] font-medium transition-colors duration-fast focus-visible:shadow-focus focus-visible:outline-none",
                  touch ? "h-10" : "h-[26px]",
                  density === d ? "bg-primary text-primary-foreground shadow-segment" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className={cn("space-y-3 overflow-y-auto p-3", !touch && "max-h-[360px]")}>
        <section aria-labelledby="cols-shown">
          <div className="flex items-center justify-between">
            <p id="cols-shown" className={SECTION_LABEL}>
              Shown · calls left to right
            </p>
            {!isDefaultOrder(prefs.order) && (
              <button type="button" onClick={() => onChange(resetOrder(prefs))} className="mb-1.5 rounded-pill px-1.5 text-[12px] text-muted-foreground hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none">
                Reset order
              </button>
            )}
          </div>
          <ol className="space-y-0.5" aria-labelledby="cols-shown">
            {shown.map((id) => {
              const c = DEF_BY_ID.get(id);
              if (!c) return null;
              const inline = STRIKE_INLINE_COLUMNS.has(id);
              const at = movable.indexOf(id);
              return (
                <li key={id} className={cn("flex items-center gap-1 rounded-pill pl-2 pr-0.5", rowH)} title={c.description}>
                  <Switch
                    id={`col-${id}`}
                    checked
                    disabled={shown.length <= 1}
                    onCheckedChange={(v) => onChange(toggleColumn(prefs, id as ColumnId, v))}
                    aria-label={`Show ${c.label}`}
                  />
                  <label htmlFor={`col-${id}`} className="ml-1.5 min-w-0 flex-1 cursor-pointer truncate text-[13px]">
                    {c.label}
                    {inline && <span className="ml-1 text-[12px] text-muted-foreground">· under strike</span>}
                  </label>
                  {!inline && (
                    <>
                      <button type="button" className={iconBtn} disabled={at <= 0} onClick={() => onChange(moveColumn(prefs, id, -1))} aria-label={`Move ${c.label} left`}>
                        <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button type="button" className={iconBtn} disabled={at < 0 || at >= movable.length - 1} onClick={() => onChange(moveColumn(prefs, id, 1))} aria-label={`Move ${c.label} right`}>
                        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ol>
        </section>

        {GROUPS.map((g) => {
          const hidden = columnDefs.filter((c) => c.group === g && !prefs.visible.includes(c.id));
          if (hidden.length === 0) return null;
          return (
            <fieldset key={g}>
              <legend className={SECTION_LABEL}>{g}</legend>
              <div className={cn("grid gap-x-2 gap-y-0.5", touch ? "grid-cols-1" : "grid-cols-2")}>
                {hidden.map((c) => (
                  <label key={c.id} htmlFor={`col-${c.id}`} className={cn("flex cursor-pointer items-center gap-2 rounded-pill px-1.5 text-[13px] hover:bg-foreground/[0.04]", rowH)} title={c.description}>
                    <Switch id={`col-${c.id}`} checked={false} onCheckedChange={(v) => onChange(toggleColumn(prefs, c.id, v))} aria-label={`Show ${c.label}`} />
                    <span className="truncate">{c.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          );
        })}
        <p className="text-[12px] leading-4 text-muted-foreground">Saved on this device. The put side mirrors the call side.</p>
      </div>
    </>
  );
}

/** "Customise columns": a compact popover in the chain toolbar, or a bottom sheet on phones. */
export function ColumnPicker(props: ColumnPickerProps) {
  const trigger = (
    <Button
      variant="ghost"
      aria-label={`${presetLabel(props.prefs)} columns: customise`}
      title="Customise columns"
      className="h-8 gap-1.5 rounded-pill px-2.5 text-[13px] font-medium text-muted-foreground hover:text-foreground [&_svg]:h-4 [&_svg]:w-4"
    >
      <Columns3 aria-hidden="true" />
      <span className="hidden sm:inline">{presetLabel(props.prefs)}</span>
    </Button>
  );

  if (props.asSheet) {
    return (
      <Sheet>
        <SheetTrigger asChild>{trigger}</SheetTrigger>
        <SheetContent side="bottom" className="flex max-h-[88dvh] flex-col gap-0 overflow-hidden rounded-t-[22px] p-0 pb-[env(safe-area-inset-bottom)]">
          <SheetHeader className="px-4 pb-2 pt-5 text-left">
            <SheetTitle>Customise columns</SheetTitle>
            <SheetDescription>Pick a preset, or turn columns on and put them in order.</SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <ColumnsPanel {...props} touch />
          </div>
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Popover>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="end" className="menu-sheet w-[320px] p-0" aria-label="Customise columns">
        <ColumnsPanel {...props} touch={false} />
      </PopoverContent>
    </Popover>
  );
}
