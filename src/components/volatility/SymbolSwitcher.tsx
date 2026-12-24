import { SymbolCombobox } from "@/components/symbols/SymbolCombobox";
import { useMemo } from "react";
import { Chip } from "@/components/analytics/Controls";
import { cn } from "@/lib/utils";
import { SCREENER_INDICES, SCREENER_STOCKS } from "@/lib/volatility/screener";

const VOL_INDICES: readonly string[] = SCREENER_INDICES;
const VOL_STOCKS: readonly string[] = SCREENER_STOCKS;

/** `phone`: one picker holding every symbol. Otherwise index chips with the stocks in a list beside them. */
export function SymbolSwitcher({ value, onChange, phone, className }: { value: string; onChange: (s: string) => void; phone?: boolean; className?: string }) {
  const stocks = useMemo(() => (VOL_INDICES.includes(value) || VOL_STOCKS.includes(value) ? VOL_STOCKS : [value, ...VOL_STOCKS]), [value]);
  if (phone) {
    return (
      <SymbolCombobox label="Symbol" value={value} onChange={onChange} className={cn("w-full", className)} groups={[{ label: "Indices", symbols: VOL_INDICES }, { label: "F&O stocks", symbols: stocks }]} />
    );
  }
  const stock = VOL_INDICES.includes(value) ? "" : value;
  return (
    <div className={cn("flex flex-wrap items-center gap-1.5", className)} role="group" aria-label="Symbol">
      {/* Buttons with aria-pressed, not radios: a stock can be picked instead. */}
      {VOL_INDICES.map((s) => (
        <Chip key={s} on={value === s} aria-pressed={value === s} onClick={() => onChange(s)}>
          {s}
        </Chip>
      ))}
      <SymbolCombobox label="Stock" value={stock} onChange={onChange} placeholder="Stocks" groups={[{ label: "F&O stocks", symbols: stocks }]} className={cn("h-8 w-[140px]", stock && "border-primary text-primary-ink")} />
    </div>
  );
}
