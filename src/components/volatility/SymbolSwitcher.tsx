import { useMemo } from "react";
import { Chip, Picker } from "@/components/analytics/Controls";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { SCREENER_INDICES, SCREENER_STOCKS } from "@/lib/volatility/screener";

const VOL_INDICES: readonly string[] = SCREENER_INDICES;
const VOL_STOCKS: readonly string[] = SCREENER_STOCKS;
const opts = (list: readonly string[]) => list.map((s) => ({ value: s, label: s }));

/** `phone`: one picker holding every symbol. Otherwise index chips with the stocks in a list beside them. */
export function SymbolSwitcher({ value, onChange, phone, className }: { value: string; onChange: (s: string) => void; phone?: boolean; className?: string }) {
  const stocks = useMemo(() => (VOL_INDICES.includes(value) || VOL_STOCKS.includes(value) ? VOL_STOCKS : [value, ...VOL_STOCKS]), [value]);
  if (phone) {
    return (
      <Picker
        label="Symbol"
        value={value}
        onChange={onChange}
        className={cn("w-full", className)}
        groups={[
          { label: "Indices", options: opts(VOL_INDICES) },
          { label: "F&O stocks", options: opts(stocks) },
        ]}
      />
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
      <Select value={stock} onValueChange={onChange}>
        <SelectTrigger className={cn("h-8 w-[140px] rounded-pill [@media(pointer:coarse)]:h-11", stock && "border-primary font-semibold text-primary-ink")} aria-label="Stock">
          <SelectValue placeholder="Stocks" />
        </SelectTrigger>
        <SelectContent>
          {stocks.map((s) => (
            <SelectItem key={s} value={s}>
              {s}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
