import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { X } from "lucide-react";

import { cn } from "@/lib/utils";

/** On touch screens, grow the hit area by 4px on every side (32px chip → 40px target). */
const touchHitArea =
  "relative [@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:-inset-1 [@media(pointer:coarse)]:after:content-['']";

/**
 * Filter chip: a 32px hairline capsule. Selected chips use either the brand wash (filters) or
 * an ink capsule (`tone="ink"`, for single-choice rows such as expiry dates).
 */
const chipVariants = cva(
  "inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-pill border px-3 text-[12px] font-[550] leading-4 transition-[background-color,border-color,color] duration-[180ms] ease-out focus-visible:outline-none focus-visible:shadow-focus disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-3.5 [&_svg]:shrink-0",
  {
    variants: {
      tone: {
        brand: "",
        ink: "",
      },
      selected: {
        true: "",
        false: "border-border bg-transparent text-foreground hover:border-separator-strong hover:bg-foreground/[0.03]",
      },
    },
    compoundVariants: [
      { tone: "brand", selected: true, className: "border-primary/60 bg-wash-brand/50 text-primary-ink" },
      { tone: "ink", selected: true, className: "border-foreground bg-foreground text-background" },
    ],
    defaultVariants: { tone: "brand", selected: false },
  },
);

export interface ChipProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "type">,
    Omit<VariantProps<typeof chipVariants>, "selected"> {
  /** Toggle state; rendered as aria-pressed. Leave undefined for a plain (non-toggle) chip. */
  selected?: boolean;
  /** Secondary muted text after the label, e.g. days to expiry. */
  meta?: React.ReactNode;
  /** Shows a trailing remove (×) button. */
  onRemove?: () => void;
  /** Accessible name for the remove button. */
  removeLabel?: string;
}

const Chip = React.forwardRef<HTMLButtonElement, ChipProps>(
  ({ className, tone, selected, meta, onRemove, removeLabel = "Remove", children, ...props }, ref) => {
    const metaNode =
      meta != null ? (
        <span className={cn("font-[450]", selected && tone === "ink" ? "text-background/75" : "text-muted-foreground")}>{meta}</span>
      ) : null;

    if (onRemove) {
      // A removable chip is a group of two buttons; the wrapper carries the capsule face.
      return (
        <span className={cn(chipVariants({ tone, selected: !!selected }), "gap-1 pr-1", className)}>
          <button ref={ref} type="button" aria-pressed={selected} className={cn("inline-flex items-center gap-1.5 rounded-pill focus-visible:outline-none focus-visible:shadow-focus", touchHitArea)} {...props}>
            {children}
            {metaNode}
          </button>
          <button
            type="button"
            onClick={onRemove}
            aria-label={removeLabel}
            disabled={props.disabled}
            className={cn("inline-flex size-6 items-center justify-center rounded-pill text-muted-foreground transition-colors duration-fast hover:bg-foreground/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:shadow-focus", touchHitArea)}
          >
            <X aria-hidden="true" />
          </button>
        </span>
      );
    }

    return (
      <button
        ref={ref}
        type="button"
        aria-pressed={selected}
        className={cn(chipVariants({ tone, selected: !!selected }), touchHitArea, className)}
        {...props}
      >
        {children}
        {metaNode}
      </button>
    );
  },
);
Chip.displayName = "Chip";

export { Chip, chipVariants };
