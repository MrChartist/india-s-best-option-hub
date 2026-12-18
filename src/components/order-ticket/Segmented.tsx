/**
 * Segmented control (a radio group drawn as one capsule): Buy / Sell, order types, product,
 * validity and units. Arrow keys move and select, like native radios; only the checked segment is
 * in the tab order. The Buy and Sell tones fill with the gain / loss tokens, so the colour-blind
 * palette applies.
 */
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { touchHitArea } from "@/components/ui/touch-target";
import { cn } from "@/lib/utils";

export interface SegmentOption<T extends string> {
  value: T;
  label: ReactNode;
  /** Accessible name when the label is not plain text. */
  ariaLabel?: string;
  /** "buy" / "sell" fill green / red (cvd-aware tokens) when checked. */
  tone?: "buy" | "sell";
  disabled?: boolean;
  title?: string;
}

export interface SegmentedProps<T extends string> {
  value: T;
  onChange: (v: T) => void;
  options: ReadonlyArray<SegmentOption<T>>;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  /** md: 40 px (44 on touch), sm: 28 px with a 44 px touch hit area. */
  size?: "md" | "sm";
  className?: string;
  disabled?: boolean;
}

const TONE_ON = {
  buy: "bg-bullish text-bullish-foreground shadow-control",
  sell: "bg-bearish text-bearish-foreground shadow-control",
  none: "bg-card text-foreground shadow-control",
} as const;

export function Segmented<T extends string>({ value, onChange, options, ariaLabel, ariaLabelledBy, size = "sm", className, disabled }: SegmentedProps<T>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const enabled = options.map((o, i) => ({ o, i })).filter(({ o }) => !o.disabled && !disabled);
  const move = (from: number, dir: 1 | -1) => {
    if (!enabled.length) return;
    const pos = enabled.findIndex(({ i }) => i === from);
    const next = enabled[(pos + dir + enabled.length) % enabled.length];
    onChange(next.o.value);
    refs.current[next.i]?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      move(i, 1);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      move(i, -1);
    }
  };
  const checkedIndex = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-disabled={disabled || undefined}
      className={cn("flex min-w-0 items-stretch gap-0.5 rounded-pill bg-control-track p-0.5", className)}
    >
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={o.ariaLabel}
            title={o.title}
            disabled={disabled || o.disabled}
            tabIndex={i === checkedIndex ? 0 : -1}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cn(
              "inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-pill px-2.5 font-medium transition-colors duration-fast ease-out focus-visible:shadow-focus focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-45",
              size === "md" ? "h-10 text-body [@media(pointer:coarse)]:h-11" : cn("h-7 text-body-sm", touchHitArea),
              on ? TONE_ON[o.tone ?? "none"] : "text-muted-foreground hover:text-foreground",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
