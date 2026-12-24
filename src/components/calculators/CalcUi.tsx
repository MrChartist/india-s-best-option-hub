import { useId, useMemo, useState, type ReactNode } from "react";
import { CalendarDays, Info } from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Segmented as SegmentedControl } from "@/components/strategy/Segmented";
import { usePhone } from "@/components/strategy/usePhone";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatDateIST, istDateString } from "@/lib/options";
import { choiceInk } from "@/lib/choiceTone";
import { cn } from "@/lib/utils";
import { calendarDateToIso, isoToCalendarDate, symbolOptions, type Tone } from "./calcLogic";

/** macOS group box used by every calculator: hairline, near-flat, 10px radius. */
export function Panel({
  title,
  description,
  actions,
  children,
  className,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("min-w-0 rounded-[20px] border border-border bg-card p-3.5 sm:p-5", className)} aria-label={title}>
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 data-card-title="" className="text-[17px] font-semibold leading-6 tracking-[-0.01em]">{title}</h2>
          {description ? <p className="mt-0.5 max-w-3xl text-[13px] leading-[18px] text-muted-foreground">{description}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** Labelled numeric text input; keeps the raw string so typing "12." works. */
export function NumField({
  label,
  value,
  onChange,
  hint,
  suffix,
  prefix,
  invalid,
  className,
  placeholder,
  step,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint?: ReactNode;
  suffix?: string;
  prefix?: string;
  invalid?: boolean;
  className?: string;
  placeholder?: string;
  step?: string;
}) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className={cn("min-w-0 space-y-1", className)}>
      <Label htmlFor={id} className="block text-[13px] font-medium text-foreground">
        {label}
      </Label>
      <div className="relative">
        {prefix ? (
          <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-body-sm text-muted-foreground" aria-hidden="true">
            {prefix}
          </span>
        ) : null}
        <Input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          value={value}
          step={step}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={invalid || undefined}
          aria-describedby={hintId}
          className={cn("font-num tabular-nums max-sm:!h-11", prefix && "pl-7", suffix && "pr-8")}
        />
        {suffix ? (
          <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-body-sm text-muted-foreground" aria-hidden="true">
            {suffix}
          </span>
        ) : null}
      </div>
      {hint ? (
        <div id={hintId} className={cn("text-body-sm", invalid ? "text-destructive" : "text-muted-foreground")}>
          {hint}
        </div>
      ) : null}
    </div>
  );
}

/** Labelled shadcn select with plain string options. */
export function SelectField<T extends string>({
  label,
  value,
  onChange,
  options,
  className,
  compact,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: ReadonlyArray<{ value: T; label: string }>;
  className?: string;
  compact?: boolean;
}) {
  const id = useId();
  return (
    <div className={cn("min-w-0 space-y-1", className)}>
      <Label htmlFor={id} className="block text-[13px] font-medium text-foreground">
        {label}
      </Label>
      <Select value={value} onValueChange={(v) => onChange(v as T)}>
        <SelectTrigger id={id} className={cn("max-sm:h-11", !compact && "sm:min-w-[11rem]", choiceInk(value) && "font-semibold", choiceInk(value))}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

const SYMBOLS = symbolOptions();

/** Underlying picker: indices, then F&O stocks. */
export function SymbolField({ value, onChange, label = "Underlying", className }: { value: string; onChange: (s: string) => void; label?: string; className?: string }) {
  const id = useId();
  // Radix keeps closed options in a hidden fragment, so the 75 contracts are only built while the list is open.
  const [open, setOpen] = useState(false);
  return (
    <div className={cn("min-w-0 space-y-1", className)}>
      <Label htmlFor={id} className="block text-[13px] font-medium text-foreground">
        {label}
      </Label>
      <Select value={value} onValueChange={onChange} open={open} onOpenChange={setOpen}>
        <SelectTrigger id={id} className="font-semibold max-sm:h-11">
          <SelectValue>{value}</SelectValue>
        </SelectTrigger>
        <SelectContent className="max-h-80">
          {open ? (
            <>
          <SelectGroup>
            <SelectLabel>Indices</SelectLabel>
            {SYMBOLS.indices.map((s) => (
              <SelectItem key={s.symbol} value={s.symbol}>
                {s.symbol}
              </SelectItem>
            ))}
          </SelectGroup>
          <SelectGroup>
            <SelectLabel>Stocks</SelectLabel>
            {SYMBOLS.stocks.map((s) => (
              <SelectItem key={s.symbol} value={s.symbol}>
                {s.symbol}
              </SelectItem>
            ))}
          </SelectGroup>
            </>
          ) : null}
        </SelectContent>
      </Select>
    </div>
  );
}

/** Labelled segmented control (radio group semantics). */
export function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
  className,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: ReadonlyArray<{ value: T; label: string }>;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0 space-y-1", className)}>
      <span className="block text-[13px] font-medium text-foreground">{label}</span>
      <SegmentedControl ariaLabel={label} value={value} onChange={onChange} options={options} size="md" fill itemClassName="max-sm:px-1.5" />
    </div>
  );
}

const TONE_TEXT: Record<Tone, string> = {
  default: "text-foreground",
  bullish: "text-bullish",
  bearish: "text-bearish",
  warning: "text-warning",
  info: "text-info",
  brand: "text-primary-ink",
};

/** Label tones for result tiles; anything not named keeps the blue one. */
const INK: Record<string, string> = {
  "Net P&L": "green",
  Turnover: "purple",
  "Charges vs gross": "orange",
  "Hedge benefit": "green",
  "Premium received": "purple",
  "Premium paid": "purple",
  "Capital at risk": "orange",
  "Time value": "orange",
  "Annualised carry": "teal",
  "Implied dividend yield": "purple",
  "vs fair value": "orange",
  "C − P": "purple",
  "Parity check": "teal",
};

/** Result tile: label, number, optional sub line. `emphasis` is the answer itself: larger, no box. */
export function Stat({ label, value, sub, tone = "default", emphasis, className }: { label: string; value: ReactNode; sub?: ReactNode; tone?: Tone; emphasis?: boolean; className?: string }) {
  return (
    <div className={cn("min-w-0", emphasis ? "py-0.5" : "rounded-[14px] border border-border px-3 py-2.5", className)}>
      <div className="text-[12.5px] font-medium leading-4" style={{ color: `hsl(var(--tone-${INK[label] ?? "blue"}-ink))` }}>
        {label}
      </div>
      <div
        className={cn(
          "mt-0.5 font-num font-semibold tabular-nums [overflow-wrap:anywhere]",
          emphasis ? "text-[30px] leading-9 tracking-[-0.03em]" : "text-[17px] leading-6 tracking-[-0.01em]",
          tone === "brand" ? "text-foreground" : TONE_TEXT[tone],
        )}
      >
        {value}
      </div>
      {sub ? <div className="mt-0.5 text-[12px] leading-4 text-muted-foreground">{sub}</div> : null}
    </div>
  );
}

export interface AnswerItem {
  label: string;
  value: string;
  tone?: Tone;
}

/**
 * Phones only: the answer stays pinned under the toolbar while you edit the inputs below it. The full
 * breakdown follows the inputs, as on desktop.
 */
export function AnswerBar({ items }: { items: AnswerItem[] }) {
  const phone = usePhone();
  if (!phone) return null;
  return (
    <div className="sticky top-0 z-20 flex gap-3 rounded-[20px] border border-border bg-card px-3.5 py-2.5" role="status" aria-label="Answer">
      {items.map((it, i) => (
        <div key={it.label} className={cn("min-w-0 flex-1", i > 0 && "border-l border-border pl-3")}>
          <div className="truncate text-[12px] font-medium leading-4" style={{ color: `hsl(var(--tone-${INK[it.label] ?? "blue"}-ink))` }}>
            {it.label}
          </div>
          <div className={cn("truncate font-num text-[24px] font-semibold leading-8 tracking-[-0.03em] tabular-nums max-[359px]:text-[20px]", TONE_TEXT[it.tone ?? "default"])}>{it.value}</div>
        </div>
      ))}
    </div>
  );
}

/** Inline note with a coloured icon (info / warning / loss). */
export function Callout({ tone = "info", children, className }: { tone?: "info" | "warning" | "loss"; children: ReactNode; className?: string }) {
  const ink = { info: "text-info", warning: "text-warning", loss: "text-bearish" }[tone];
  return (
    <div role={tone === "info" ? "note" : "alert"} className={cn("flex items-start gap-2 text-[13px] leading-[19px]", tone === "loss" ? "font-medium text-foreground" : "text-muted-foreground", className)}>
      <Info className={cn("mt-0.5 h-4 w-4 shrink-0", ink)} aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** Small key/value row for breakdown tables. */
export function KV({ k, v, strong, className }: { k: ReactNode; v: ReactNode; strong?: boolean; className?: string }) {
  return (
    <div className={cn("flex min-h-9 items-center justify-between gap-3 py-1.5 text-[14px]", strong && "font-semibold", className)}>
      <span className="text-muted-foreground">{k}</span>
      <span className="text-right font-num font-medium tabular-nums text-foreground">{v}</span>
    </div>
  );
}

/**
 * Date picker: a button showing the date in Indian format ("20 Oct 2026", IST) that
 * opens a calendar popover. Value is an ISO "yyyy-mm-dd" IST calendar date.
 * `markDates` highlights dates such as NSE expiries.
 */
export function DateField({
  label,
  value,
  onChange,
  min,
  hint,
  className,
  markDates,
  markLabel = "Expiry",
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  min?: string;
  hint?: ReactNode;
  className?: string;
  markDates?: readonly string[];
  markLabel?: string;
}) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const [open, setOpen] = useState(false);
  const selected = isoToCalendarDate(value) ?? undefined;
  const minDate = isoToCalendarDate(min) ?? undefined;
  const marked = useMemo(() => (markDates ?? []).map((d) => isoToCalendarDate(d)).filter((d): d is Date => d !== null), [markDates]);
  const today = isoToCalendarDate(istDateString()) ?? new Date();
  const pick = (iso: string) => {
    if (!iso) return;
    onChange(iso);
    setOpen(false);
  };
  return (
    <div className={cn("min-w-0 space-y-1", className)}>
      <Label htmlFor={id} className="block text-[13px] font-medium text-foreground">
        {label}
      </Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            id={id}
            type="button"
            lang="en-IN"
            aria-describedby={hintId}
            aria-haspopup="dialog"
            className="flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-pill border border-border bg-transparent px-3 text-left text-body transition-colors duration-fast hover:border-foreground/40 focus-visible:shadow-focus focus-visible:outline-none data-[state=open]:border-primary/60 max-sm:h-11"
          >
            <span className={cn("min-w-0 truncate font-num tabular-nums", !value && "text-muted-foreground")}>{value ? formatDateIST(value) : "Pick a date"}</span>
            <CalendarDays className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto p-0" aria-label={`${label} calendar`}>
          <Calendar
            mode="single"
            selected={selected}
            defaultMonth={selected ?? minDate ?? today}
            onSelect={(d) => pick(calendarDateToIso(d))}
            disabled={minDate ? { before: minDate } : undefined}
            modifiers={marked.length ? { marked } : undefined}
            modifiersClassNames={marked.length ? { marked: "font-bold underline decoration-primary decoration-2 underline-offset-4" } : undefined}
            weekStartsOn={1}
            initialFocus
          />
          <div className="hairline-t flex items-center justify-between gap-2 px-3 py-2 text-body-sm">
            {marked.length ? (
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <span className="font-bold text-foreground underline decoration-primary decoration-2 underline-offset-4">Underlined</span>
                <span>= {markLabel.toLowerCase()}</span>
              </span>
            ) : (
              <span className="text-muted-foreground">Dates in IST</span>
            )}
            <button
              type="button"
              onClick={() => pick(istDateString())}
              disabled={!!min && istDateString() < min}
              className="h-9 rounded-pill px-3 font-medium max-sm:h-11 text-primary-ink hover:bg-control-track focus-visible:shadow-focus focus-visible:outline-none disabled:opacity-40"
            >
              Today
            </button>
          </div>
        </PopoverContent>
      </Popover>
      {hint ? (
        <div id={hintId} className="text-body-sm text-muted-foreground">
          {hint}
        </div>
      ) : null}
    </div>
  );
}
