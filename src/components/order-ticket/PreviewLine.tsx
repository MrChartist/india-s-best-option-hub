/** The live preview under a ticket: premium, approx. margin, charges and breakeven, as one wrapping line. */
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface PreviewItem {
  label: string;
  value: ReactNode;
  title?: string;
  tone?: "bullish" | "bearish" | "warning";
}

export function PreviewLine({ items, className, label = "Order preview" }: { items: PreviewItem[]; className?: string; label?: string }) {
  return (
    <dl aria-label={label} className={cn("flex flex-wrap gap-x-4 gap-y-1 text-body-sm", className)} aria-live="polite">
      {items.map((it) => (
        <div key={it.label} className="flex min-w-0 items-baseline gap-1.5" title={it.title}>
          <dt className="text-muted-foreground">{it.label}</dt>
          <dd className={cn("font-num font-semibold tabular-nums", it.tone === "bullish" && "text-bullish", it.tone === "bearish" && "text-bearish", it.tone === "warning" && "text-warning")}>{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}
