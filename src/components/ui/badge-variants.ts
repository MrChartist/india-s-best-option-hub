import { cva } from "class-variance-authority";

/**
 * Squared status tag (20px, 11px medium). Buttons are round pills and tags are not, so a tag never looks pressable.
 * Use sparingly: one source badge per page header.
 * Renders a <span> so it is valid inline anywhere, including inside <p>.
 * Buildup mapping used across the app:
 * Long buildup → bullish, Short buildup → bearish, Short covering → info, Long unwinding → warning.
 */
export const badgeVariants = cva(
  "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-[6px] border font-[550] transition-colors focus:outline-none focus-visible:shadow-focus [&_svg]:size-3",
  {
    variants: {
      variant: {
        default: "border-transparent bg-wash-brand text-primary-ink",
        secondary: "border-transparent bg-secondary text-secondary-foreground",
        destructive: "border-transparent bg-destructive text-destructive-foreground",
        outline: "border-transparent bg-muted text-foreground",
        bullish: "border-transparent bg-wash-profit text-bullish",
        bearish: "border-transparent bg-wash-loss text-bearish",
        warning: "border-transparent bg-warning/10 text-warning",
        info: "border-transparent bg-wash-info text-info",
        neutral: "border-transparent bg-muted text-muted-foreground",
        // Ink capsule: spot / price markers sitting on a rule (never the accent).
        ink: "border-transparent bg-foreground text-background",
      },
      size: {
        default: "h-5 px-1.5 text-[11px] leading-[14px]",
        // Marker pill on a rule (SPOT, PIVOT, MAX PAIN): 10px uppercase, letter-spaced.
        marker: "h-[18px] px-2 text-[10px] uppercase leading-3 tracking-[0.06em]",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);
