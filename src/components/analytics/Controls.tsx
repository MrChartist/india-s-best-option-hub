/** Toolbar pieces shared by the analytics pages: a full-width picker for phones, chips, and a bottom sheet for settings. */
import { useState, type ComponentProps, type ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { OptionSelect } from "@/components/ui/option-select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

/** The shared dropdown in the bold toolbar style. */
export function Picker({ className, ...props }: ComponentProps<typeof OptionSelect>) {
  return <OptionSelect {...props} className={cn("font-semibold", className)} />;
}

/** Outlined capsule for one choice in a row; the chosen one is filled. */
export function Chip({ on, onClick, children, className, ...rest }: { on: boolean; onClick: () => void; children: ReactNode; className?: string; role?: string; "aria-checked"?: boolean; "aria-pressed"?: boolean; "aria-label"?: string; title?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-pill border px-3 text-[13px] font-medium transition-[background-color,border-color,color] duration-fast focus-visible:shadow-focus focus-visible:outline-none [@media(pointer:coarse)]:h-11",
        on ? "border-primary bg-primary text-primary-foreground" : "border-border text-foreground hover:border-foreground/30 hover:bg-foreground/[0.03]",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

/** Round button that opens rarely used settings in a bottom sheet (phones). `count` shows how many are changed. */
export function OptionsSheet({ title, description, count = 0, text, children, footer }: { title: string; description?: string; count?: number; text?: string; children: ReactNode; footer?: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="outline" className={cn("h-11 shrink-0 rounded-full", text ? "px-4" : "w-11 p-0", count > 0 && "border-primary text-primary-ink")} aria-label={count > 0 ? `${title}, ${count} on` : title}>
          <SlidersHorizontal aria-hidden="true" />
          {text}
          {count > 0 && text ? <span className="font-num tabular-nums">{count}</span> : null}
        </Button>
      </SheetTrigger>
      <SheetContent side="bottom" className="max-h-[88dvh] space-y-4 overflow-y-auto rounded-t-[22px] p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
        <SheetHeader className="text-left">
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription className={description ? undefined : "sr-only"}>{description ?? title}</SheetDescription>
        </SheetHeader>
        {children}
        {footer ? footer(() => setOpen(false)) : null}
      </SheetContent>
    </Sheet>
  );
}

/** Label over a control inside an options sheet. */
export function SheetField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="text-[13px] font-medium text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}
