import { SymbolCombobox } from "@/components/symbols/SymbolCombobox";
import { ALL_SYMBOLS } from "./symbols";

/** The chain's symbol picker, with every F&O symbol. */
export function SymbolSearch({ value, onSelect }: { value: string; onSelect: (v: string) => void }) {
  const label = ALL_SYMBOLS.find((s) => s.value === value)?.label || value;
  return <SymbolCombobox value={value} onChange={onSelect} label={`Symbol: ${label}. Change symbol`} className="w-[176px]" />;
}
