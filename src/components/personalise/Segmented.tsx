/**
 * Segmented control as an ARIA radio group: one tab stop, arrow keys (and Home / End) move and
 * select, 32 px segments that grow to 44 px on touch screens. Fills the row on phones.
 */
import { useRef, type KeyboardEvent } from "react";
import { choiceOn } from "@/lib/choiceTone";
import { cn } from "@/lib/utils";

export interface SegmentOption<T extends string | number> {
  value: T;
  label: string;
  /** Accessible name when the visible label is terse (e.g. "90%" → "90 percent text size"). */
  ariaLabel?: string;
}

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  labelledBy,
  describedBy,
  className,
}: {
  value: T;
  options: readonly SegmentOption<T>[];
  onChange: (v: T) => void;
  labelledBy: string;
  describedBy?: string;
  className?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const index = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );

  const move = (to: number) => {
    const n = options.length;
    const i = ((to % n) + n) % n;
    onChange(options[i].value);
    refs.current[i]?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowRight" || e.key === "ArrowDown") move(index + 1);
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") move(index - 1);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(options.length - 1);
    else return;
    e.preventDefault();
  };

  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      className={cn("flex w-full gap-0.5 rounded-pill bg-segment-track p-[3px] sm:inline-flex sm:w-auto", className)}
    >
      {options.map((o, i) => {
        const selected = i === index;
        return (
          <button
            key={String(o.value)}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={o.ariaLabel}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(o.value)}
            onKeyDown={onKeyDown}
            className={cn(
              "h-8 min-w-0 flex-1 whitespace-nowrap rounded-segment px-3 text-[13px] font-[550] transition-[background-color,color,box-shadow] duration-fast ease-out focus-visible:shadow-focus focus-visible:outline-none sm:flex-none [@media(pointer:coarse)]:h-11",
              selected ? choiceOn(o.value) : "text-muted-foreground hover:text-foreground",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
