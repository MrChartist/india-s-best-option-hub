import { SymbolCombobox } from "@/components/symbols/SymbolCombobox";
import { groupSymbols } from "@/components/symbols/symbolGroups";
import { fnoStocks } from "@/lib/mockData";
import { CONTRACT_SPECS } from "@/lib/options";

const GROUPS = groupSymbols([
  ...Object.values(CONTRACT_SPECS).filter((s) => s.kind === "INDEX").map((s) => s.symbol),
  ...[...new Set([...Object.values(CONTRACT_SPECS).filter((s) => s.kind === "STOCK").map((s) => s.symbol), ...fnoStocks])].sort(),
]);

const unverified = (s: string) => !CONTRACT_SPECS[s];

/** Underlying for the strategy pages. A star marks stocks whose lot size is not in the contract list. */
export function SymbolPicker({ value, onChange }: { value: string; onChange: (s: string) => void }) {
  return <SymbolCombobox value={value} onChange={onChange} groups={GROUPS} marked={unverified} footnote="* Lot size not checked yet" label={`Underlying: ${value}`} className="w-[150px]" />;
}
