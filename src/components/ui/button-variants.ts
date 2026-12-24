import { cva } from "class-variance-authority";
import { touchHitArea } from "@/components/ui/touch-target";

/**
 * Buttons: flat (no bezel shadow), --radius-pill corners, 36px by default, 14px medium text. The accent
 * default variant is the one primary action per view; outline is a clean bordered button,
 * secondary a light neutral fill. Pressing shrinks slightly (respecting reduced motion).
 * `sm` (32px, 36px on touch) and `pill` (32px) stay available for dense toolbars and table rows.
 * On touch screens every size gets an invisible hit area of at least 44 × 44 px (see touch-target.ts);
 * text-style `link` buttons skip it so inline links do not cover the lines around them.
 */
export const buttonVariants = cva(
  `${touchHitArea} inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-pill border border-transparent text-[14px] font-[550] leading-5 transition-[background-color,border-color,color,transform] duration-fast ease-out active:scale-[0.98] motion-reduce:transform-none focus-visible:outline-none focus-visible:shadow-focus disabled:pointer-events-none disabled:opacity-40 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0`,
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary-hover",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        outline: "border-border bg-card text-foreground hover:border-foreground/40",
        // Tinted accent: a small action inside a row or card that already has its one primary button.
        soft: "bg-wash-brand text-primary-ink hover:bg-primary/20",
        secondary: "bg-[hsl(var(--tile))] text-foreground hover:bg-[hsl(var(--tile-hover))]",
        ghost: "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground",
        link: "h-auto border-0 px-0 text-primary-ink underline-offset-4 hover:underline [@media(pointer:coarse)]:after:hidden",
        buy: "bg-bullish text-bullish-foreground hover:bg-bullish/90",
        sell: "bg-bearish text-bearish-foreground hover:bg-bearish/90",
      },
      size: {
        default: "h-9 px-4 [@media(pointer:coarse)]:h-10",
        sm: "h-8 px-3.5 text-[13px] [@media(pointer:coarse)]:h-9",
        lg: "h-11 px-6 text-[15px]",
        icon: "h-9 w-9 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10",
        pill: "h-8 px-3 text-[12px] [&_svg]:size-3.5",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);
