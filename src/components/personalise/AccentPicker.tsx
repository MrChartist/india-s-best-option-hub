/**
 * Accent swatches as a radio group. Each swatch is drawn from its --swatch-* token in index.css
 * (an existing hue, light and dark), with a 44 px target around a 28 px dot.
 */
import { useRef, type KeyboardEvent } from "react";
import { Check } from "lucide-react";
import { ACCENTS, type AccentId } from "@/lib/preferences";
import { ACCENT_LABELS } from "@/lib/personalise/labels";
import { cn } from "@/lib/utils";

export function AccentPicker({ value, onChange, labelledBy }: { value: AccentId; onChange: (a: AccentId) => void; labelledBy: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const index = Math.max(0, ACCENTS.indexOf(value));
  const move = (to: number) => {
    const n = ACCENTS.length;
    const i = ((to % n) + n) % n;
    onChange(ACCENTS[i]);
    refs.current[i]?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowRight" || e.key === "ArrowDown") move(index + 1);
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") move(index - 1);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(ACCENTS.length - 1);
    else return;
    e.preventDefault();
  };
  return (
    <div role="radiogroup" aria-labelledby={labelledBy} className="-mx-2 flex flex-wrap items-center gap-0.5">
      {ACCENTS.map((a, i) => {
        const selected = a === value;
        return (
          <button
            key={a}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={ACCENT_LABELS[a]}
            title={ACCENT_LABELS[a]}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(a)}
            onKeyDown={onKeyDown}
            data-accent-swatch={a}
            className="group flex h-11 w-11 items-center justify-center rounded-full focus-visible:shadow-focus focus-visible:outline-none"
          >
            <span
              aria-hidden="true"
              style={{ backgroundColor: `hsl(var(--swatch-${a}))` }}
              className={cn(
                "flex h-7 w-7 items-center justify-center rounded-full ring-offset-2 ring-offset-card transition-[box-shadow,transform] duration-fast ease-out group-active:scale-95 motion-reduce:transform-none",
                selected ? "ring-2 ring-foreground/70" : "ring-1 ring-inset ring-foreground/10",
              )}
            >
              {selected ? <Check className="h-4 w-4 text-white dark:text-black" strokeWidth={2.5} /> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}
