/** A signed rupee-crore figure for narrow tiles: "+23,729" on phones (the unit is in the tile's hint), "+₹23,729 Cr" from 640 px. */
import { formatCrore } from "@/lib/options";

export function Crore({ value }: { value: number }) {
  const full = formatCrore(value, { signed: true });
  return (
    <>
      <span className="max-sm:sr-only">{full}</span>
      <span className="sm:hidden" aria-hidden="true">
        {full.replace("₹", "").replace(/ Cr$/, "")}
      </span>
    </>
  );
}
