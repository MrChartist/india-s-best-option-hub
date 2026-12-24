import { RotateCcw } from "lucide-react";
import { Chip, OptionsSheet, Picker, SheetField } from "@/components/analytics/Controls";
import type { SelectOption } from "@/components/ui/option-select";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatDateIST } from "@/lib/options";
import { DEFAULT_TAPE_FILTERS, MIN_PREMIUM_STEPS, activeFilterCount, type TapeFilters } from "@/lib/flow";
import type { ReactNode } from "react";

interface FlowFiltersProps {
  value: TapeFilters;
  onChange: (next: TapeFilters) => void;
  symbols: string[];
  expiries: string[];
}

/** One-of-few filters: short labels for the sheet, and the "any" wording used in the desktop row. */
const FEW: Array<{ key: "type" | "side" | "moneyness" | "tag"; label: string; any: string; options: SelectOption[] }> = [
  { key: "type", label: "Type", any: "Calls and puts", options: [{ value: "CE", label: "Calls" }, { value: "PE", label: "Puts" }] },
  { key: "side", label: "Side", any: "Any side", options: [{ value: "ASK", label: "Ask" }, { value: "BID", label: "Bid" }, { value: "MID", label: "Mid" }] },
  { key: "moneyness", label: "Moneyness", any: "Any moneyness", options: [{ value: "ITM", label: "ITM" }, { value: "ATM", label: "ATM" }, { value: "OTM", label: "OTM" }] },
  { key: "tag", label: "Open interest", any: "Any OI change", options: [{ value: "OPENING", label: "Opening" }, { value: "CLOSING", label: "Closing" }] },
];

function choices(symbols: string[], expiries: string[]) {
  return {
    symbols: [{ value: "ALL", label: "All underlyings" }, ...symbols.map((s) => ({ value: s, label: s }))],
    premium: MIN_PREMIUM_STEPS.map((s) => ({ value: String(s.value), label: s.value === 0 ? "Any premium" : s.label })),
    expiries: [{ value: "ALL", label: "All expiries" }, ...expiries.map((e) => ({ value: e, label: formatDateIST(e) }))],
  };
}

/** Desktop: every filter in one line of pickers. */
export function FlowFilters({ value, onChange, symbols, expiries }: FlowFiltersProps) {
  const set = <K extends keyof TapeFilters>(k: K, v: TapeFilters[K]) => onChange({ ...value, [k]: v });
  const c = choices(symbols, expiries);
  return (
    <>
      <Picker label="Underlying" value={value.symbol} onChange={(v) => set("symbol", v)} options={c.symbols} className="w-auto" />
      <Picker label="Minimum premium" value={String(value.minPremium)} onChange={(v) => set("minPremium", Number(v))} options={c.premium} className="w-auto" />
      <Picker label="Expiry" value={value.expiry} onChange={(v) => set("expiry", v)} options={c.expiries} className="w-auto" />
      {FEW.map((f) => (
        <Picker key={f.key} label={f.label} value={value[f.key]} onChange={(v) => onChange({ ...value, [f.key]: v })} options={[{ value: "ALL", label: f.any }, ...f.options]} className="w-auto" />
      ))}
      <Chip on={value.dte0} onClick={() => set("dte0", !value.dte0)} aria-pressed={value.dte0} title="Only contracts that expire today">
        0DTE
      </Chip>
      {activeFilterCount(value) > 0 ? (
        <Button variant="ghost" size="sm" onClick={() => onChange(DEFAULT_TAPE_FILTERS)}>
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Reset
        </Button>
      ) : null}
    </>
  );
}

/** Phones: one button with a count; everything but the underlying (which has its own picker) is in the sheet. */
export function FlowFilterSheet({ value, onChange, symbols, expiries, extra }: FlowFiltersProps & { extra?: ReactNode }) {
  const set = <K extends keyof TapeFilters>(k: K, v: TapeFilters[K]) => onChange({ ...value, [k]: v });
  const c = choices(symbols, expiries);
  const count = activeFilterCount({ ...value, symbol: "ALL" });
  return (
    <OptionsSheet
      title="Filter the tape"
      count={count}
      footer={(close) => (
        <div className="flex gap-2">
          <Button variant="outline" className="h-11 flex-1 rounded-pill" disabled={count === 0} onClick={() => onChange({ ...DEFAULT_TAPE_FILTERS, symbol: value.symbol })}>
            Reset
          </Button>
          <Button className="h-11 flex-1 rounded-pill" onClick={close}>
            Show prints
          </Button>
        </div>
      )}
    >
      <div className="grid grid-cols-2 gap-3">
        <SheetField label="Minimum premium">
          <Picker label="Minimum premium" value={String(value.minPremium)} onChange={(v) => set("minPremium", Number(v))} options={c.premium} />
        </SheetField>
        <SheetField label="Expiry">
          <Picker label="Expiry" value={value.expiry} onChange={(v) => set("expiry", v)} options={c.expiries} />
        </SheetField>
      </div>
      {FEW.map((f) => (
        <SheetField key={f.key} label={f.label}>
          <ToggleGroup type="single" value={value[f.key]} onValueChange={(v) => v && onChange({ ...value, [f.key]: v })} aria-label={f.label} className="flex w-full">
            {[{ value: "ALL", label: "All" }, ...f.options].map((o) => (
              <ToggleGroupItem key={o.value} value={o.value} className="flex-1 px-2">
                {o.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </SheetField>
      ))}
      <div className="flex min-h-11 items-center justify-between gap-3">
        <Label htmlFor="flow-f-dte0" className="text-[15px]">
          Expiring today only (0DTE)
        </Label>
        <Switch id="flow-f-dte0" checked={value.dte0} onCheckedChange={(v) => set("dte0", v)} />
      </div>
      {extra}
    </OptionsSheet>
  );
}
