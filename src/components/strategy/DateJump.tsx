import { lazy, Suspense, useState, type ReactNode } from "react";
import { CalendarDays } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { calendarDateToIso, isoToCalendarDate } from "@/components/calculators/calcLogic";

const Calendar = lazy(() => import("@/components/ui/calendar").then((m) => ({ default: m.Calendar })));

/** The target date as a button that opens a calendar. The calendar's code loads on first open. */
export function DateJump({ value, min, max, onPick, children, disabled }: { value: string; min: string; max: string; onPick: (iso: string) => void; children: ReactNode; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const selected = isoToCalendarDate(value) ?? undefined;
  const from = isoToCalendarDate(min);
  const to = isoToCalendarDate(max);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="gap-1.5 font-num" disabled={disabled}>
          {children}
          <CalendarDays className="text-muted-foreground" aria-hidden="true" />
          <span className="sr-only">, choose a date</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="menu-sheet w-auto min-w-[17rem] p-0" aria-label="Target date calendar">
        <Suspense fallback={<div className="h-[19rem]" aria-busy="true" />}>
          <Calendar
            mode="single"
            selected={selected}
            defaultMonth={selected}
            disabled={[...(from ? [{ before: from }] : []), ...(to ? [{ after: to }] : [])]}
            weekStartsOn={1}
            onSelect={(d) => {
              if (!d) return;
              onPick(calendarDateToIso(d));
              setOpen(false);
            }}
            initialFocus
          />
        </Suspense>
      </PopoverContent>
    </Popover>
  );
}
