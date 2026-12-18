import { Button } from "@/components/ui/button";
import type { Side } from "@/lib/options";
import { cn } from "@/lib/utils";

/** The ticket's one action, in the side's colour, labelled with what it does ("Buy 2 lots NIFTY 24,300 CE"). */
export function SubmitButton({ side, label, disabled, onClick, className, describedBy }: { side: Side; label: string; disabled?: boolean; onClick: () => void; className?: string; describedBy?: string }) {
  return (
    <Button
      type="button"
      size="lg"
      disabled={disabled}
      onClick={onClick}
      aria-describedby={describedBy}
      data-side={side}
      className={cn("h-11 w-full whitespace-normal font-semibold leading-tight", side === "BUY" ? "bg-bullish text-bullish-foreground hover:bg-bullish/90" : "bg-bearish text-bearish-foreground hover:bg-bearish/90", className)}
    >
      {label}
    </Button>
  );
}
