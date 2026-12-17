import * as React from "react";
import * as TogglePrimitive from "@radix-ui/react-toggle";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const toggleVariants = cva(
  // Segment / toolbar toggle: muted text until on, then an ink capsule (the segmented-control look).
  "inline-flex items-center justify-center gap-1.5 rounded-pill border border-transparent font-[550] text-muted-foreground transition-[background-color,border-color,color] duration-[180ms] ease-out hover:text-foreground focus-visible:outline-none focus-visible:shadow-focus disabled:pointer-events-none disabled:opacity-40 data-[state=on]:bg-foreground data-[state=on]:text-background [&_svg]:size-3.5",
  {
    variants: {
      variant: {
        default: "bg-transparent",
        outline: "border-border bg-transparent hover:border-separator-strong",
        // Filter chip: hairline capsule; selected is an ink capsule (as for expiry chips).
        chip: "border-border bg-transparent hover:border-separator-strong data-[state=on]:border-foreground",
      },
      size: {
        default: "h-7 px-3 text-[13px]",
        sm: "h-6 px-2.5 text-[12px]",
        lg: "h-8 px-4 text-[13px]",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

const Toggle = React.forwardRef<
  React.ElementRef<typeof TogglePrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof TogglePrimitive.Root> & VariantProps<typeof toggleVariants>
>(({ className, variant, size, ...props }, ref) => (
  <TogglePrimitive.Root ref={ref} className={cn(toggleVariants({ variant, size, className }))} {...props} />
));

Toggle.displayName = TogglePrimitive.Root.displayName;

export { Toggle, toggleVariants };
