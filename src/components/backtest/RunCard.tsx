import { useState, type ReactNode } from "react";
import { Info, Play, SlidersHorizontal, Square } from "lucide-react";
import { PayoffGlyph } from "./PayoffGlyph";
import type { Rule } from "./describe";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

export interface RunCardProps {
  /** "Short strangle on NIFTY". */
  title: string;
  /** The rules in short plain parts. */
  rules: Rule[];
  /** Template id, for the payoff outline. */
  strategy?: string;
  busy: boolean;
  onRun: () => void;
  onCancel: () => void;
  disabledReason?: string | null;
  sheetTitle: string;
  /** The full settings form; `close` shuts the sheet when a run starts. */
  form: (close: () => void) => ReactNode;
}

/** Phones: what will be tested, in words, with Run beside it. The full form opens in a sheet. */
export function RunCard({ title, rules, strategy, busy, onRun, onCancel, disabledReason, sheetTitle, form }: RunCardProps) {
  const [open, setOpen] = useState(false);
  return (
    <section className="rounded-[20px] border border-border bg-card p-3.5" aria-label="Your test">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[12px] font-semibold uppercase tracking-[0.05em] text-[hsl(var(--tone-blue-ink))]">Your test</p>
          <h2 className="mt-1 text-[24px] font-semibold leading-[29px] tracking-[-0.025em]">{title}</h2>
        </div>
        {strategy ? <PayoffGlyph strategy={strategy} className="h-[52px] w-[108px]" /> : null}
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-x-4 border-t border-border" aria-label="Rules">
        {rules.map((r) => (
          <li key={r.label} className="min-w-0 border-b border-border py-2">
            <span className="block text-[12px] leading-4 text-muted-foreground">{r.label}</span>
            <span className="block text-[15px] font-semibold leading-5">{r.value}</span>
          </li>
        ))}
      </ul>
      {disabledReason && !busy ? (
        <p className="mt-3 flex items-start gap-1.5 text-[13px] leading-[18px] text-muted-foreground" role="status">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /> {disabledReason}
        </p>
      ) : null}
      <div className="mt-3.5 flex gap-2">
        {busy ? (
          <Button variant="outline" className="h-12 min-w-0 flex-1 px-3 text-[15px]" onClick={onCancel}>
            <Square aria-hidden="true" /> Cancel
          </Button>
        ) : (
          <Button className="h-12 min-w-0 flex-1 px-3 text-[15px]" onClick={onRun} disabled={!!disabledReason}>
            <Play aria-hidden="true" /> Run backtest
          </Button>
        )}
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger asChild>
            <Button variant="outline" className="h-12 px-4 max-[359px]:px-3 text-[15px]">
              <SlidersHorizontal aria-hidden="true" /> Edit rules
            </Button>
          </SheetTrigger>
          <SheetContent side="bottom" className="max-h-[92dvh] overflow-y-auto rounded-t-[22px] p-0">
            <SheetHeader className="px-4 pt-4 text-left">
              <SheetTitle>{sheetTitle}</SheetTitle>
              <SheetDescription>Saved on this device. Press Run to test them.</SheetDescription>
            </SheetHeader>
            <div className="p-4">{form(() => setOpen(false))}</div>
          </SheetContent>
        </Sheet>
      </div>
    </section>
  );
}
