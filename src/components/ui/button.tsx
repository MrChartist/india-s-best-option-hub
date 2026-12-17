import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

/** On touch screens, grow compact buttons' hit area by 6px on every side (WCAG 2.5.8). */
const touchHitArea =
  "relative [@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:-inset-1.5 [@media(pointer:coarse)]:after:content-['']";

/**
 * Calm capsule buttons: flat (no bezel shadow), 36px by default, 14px medium text. The orange
 * default variant is the one primary action per view; secondary/outline are hairline-bordered
 * capsules; icon buttons are round. Pressing shrinks slightly (respecting reduced motion).
 * `sm` (28px) and `pill` (32px) stay available for dense toolbars and table rows.
 */
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-pill border border-transparent text-[14px] font-[550] leading-5 transition-[background-color,border-color,color,transform] duration-fast ease-out active:scale-[0.98] motion-reduce:transform-none focus-visible:outline-none focus-visible:shadow-focus disabled:pointer-events-none disabled:opacity-40 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary-hover",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        outline: "border-border bg-transparent text-foreground hover:border-separator-strong hover:bg-foreground/[0.03]",
        secondary: "border-border bg-transparent text-foreground hover:border-separator-strong hover:bg-foreground/[0.03]",
        ghost: "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground",
        link: "h-auto border-0 px-0 text-primary-ink underline-offset-4 hover:underline",
        buy: "bg-bullish text-bullish-foreground hover:bg-bullish/90",
        sell: "bg-bearish text-bearish-foreground hover:bg-bearish/90",
      },
      size: {
        default: "h-9 px-4 [@media(pointer:coarse)]:h-10",
        sm: `h-7 px-3 text-[13px] ${touchHitArea}`,
        lg: "h-11 px-6 text-[15px]",
        icon: `h-9 w-9 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10 ${touchHitArea}`,
        pill: `h-8 px-3 text-[12px] [&_svg]:size-3.5 ${touchHitArea}`,
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />;
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
