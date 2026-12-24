/** The lists under the screener's tabs: one row per stock, tap to open its option chain, and a cap with "Show all". */
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface StockRowProps {
  symbol: string;
  /** Beside the symbol, e.g. a Buy tag. */
  tag?: ReactNode;
  sub?: ReactNode;
  /** The number the list is about. */
  value: ReactNode;
  valueSub?: ReactNode;
  /** Full-width line under the row, e.g. a meter. */
  below?: ReactNode;
}

export function StockRow({ symbol, tag, sub, value, valueSub, below }: StockRowProps) {
  return (
    <li>
      <Link
        to={`/option-chain?symbol=${encodeURIComponent(symbol)}`}
        className="block px-3.5 py-2.5 transition-colors duration-fast hover:bg-foreground/[0.03] focus-visible:shadow-focus focus-visible:outline-none sm:px-5"
      >
        <span className="flex items-center gap-3">
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 text-[15px] font-semibold leading-5">
              <span className="truncate">{symbol}</span>
              {tag}
            </span>
            {sub ? <span className="block truncate text-[13px] leading-5 text-muted-foreground">{sub}</span> : null}
          </span>
          <span className="shrink-0 text-right">
            <span className="block font-num text-[15px] font-semibold leading-5 tabular-nums">{value}</span>
            {valueSub ? <span className="block text-[13px] leading-5 text-muted-foreground">{valueSub}</span> : null}
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </span>
        {below}
      </Link>
    </li>
  );
}

export function CappedList<T>({ items, cap = 8, label, children, className }: { items: readonly T[]; cap?: number; label: string; children: (item: T, i: number) => ReactNode; className?: string }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, cap);
  return (
    <>
      <ul aria-label={label} className={cn("divide-y divide-border border-t border-border", className)}>
        {shown.map(children)}
      </ul>
      {items.length > cap ? (
        <div className="border-t border-border p-2.5 text-center">
          <Button type="button" variant="ghost" size="sm" className="max-sm:h-11" aria-expanded={all} onClick={() => setAll((a) => !a)}>
            {all ? "Show fewer" : `Show all ${items.length}`}
          </Button>
        </div>
      ) : null}
    </>
  );
}
