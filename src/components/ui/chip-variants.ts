import { cva } from "class-variance-authority";

/**
 * Filter chip: a 32px hairline capsule. Selected chips use either the brand wash (filters) or
 * an ink capsule (`tone="ink"`, for single-choice rows such as expiry dates).
 * On touch screens chips grow to 36px so their 44px hit area (4px each side) fits an 8px row gap.
 */
export const chipVariants = cva(
  "inline-flex h-8 shrink-0 [@media(pointer:coarse)]:h-9 items-center gap-1.5 whitespace-nowrap rounded-pill border px-3 text-[12px] font-[550] leading-4 transition-[background-color,border-color,color] [transition-duration:180ms] ease-out focus-visible:outline-none focus-visible:shadow-focus disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-3.5 [&_svg]:shrink-0",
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
