import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

/**
 * Capsule status badge (20px, 11px medium). Use sparingly: one source badge per page header.
 * Chip-style badge. Renders a <span> so it is valid inline anywhere, including inside <p>.
 * Buildup mapping used across the app:
 * Long buildup → bullish, Short buildup → bearish, Short covering → info, Long unwinding → warning.
 */
const badgeVariants = cva(
  "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-pill border font-[550] transition-colors focus:outline-none focus-visible:shadow-focus [&_svg]:size-3",
  {
    variants: {
      variant: {
        // Light mode: primary-ink on wash-brand is only ~3.75:1, which fails WCAG AA
        // for 11px text (this is the "SAMPLE DATA" disclosure chip). orange-900 on
        // orange-100 is ~8:1 and still reads as brand orange. Dark mode keeps
        // primary-ink (orange-300 on orange-900), which already passes.
        default: "border-transparent bg-wash-brand text-[hsl(var(--orange-900))] dark:text-primary-ink",
        secondary: "border-transparent bg-secondary text-secondary-foreground",
        destructive: "border-transparent bg-destructive text-destructive-foreground",
        outline: "border-separator-strong text-foreground",
        bullish: "border-transparent bg-wash-profit text-bullish",
        bearish: "border-transparent bg-wash-loss text-bearish",
        warning: "border-warning/40 bg-transparent text-warning",
        info: "border-transparent bg-wash-info text-info",
        neutral: "border-transparent bg-muted text-muted-foreground",
        // Ink capsule: spot / price markers sitting on a rule (never orange: orange is brand).
        ink: "border-transparent bg-foreground text-background",
      },
      size: {
        default: "h-5 px-2 text-[11px] leading-[14px]",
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

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

const Badge = React.forwardRef<HTMLSpanElement, BadgeProps>(({ className, variant, size, ...props }, ref) => (
  <span ref={ref} className={cn(badgeVariants({ variant, size }), className)} {...props} />
));
Badge.displayName = "Badge";

export { Badge, badgeVariants };
