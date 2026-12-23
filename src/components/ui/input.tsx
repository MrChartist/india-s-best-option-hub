import * as React from "react";

import { cn } from "@/lib/utils";

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(
  ({ className, type, ...props }, ref) => {
    return (
      <input
        type={type}
        className={cn(
          // Outline capsule: hairline border, transparent at rest, soft accent focus (border + 0.25 ring).
          // 16px text on coarse pointers stops iOS zooming into the field.
          "flex h-9 w-full rounded-pill border border-border bg-transparent px-3.5 py-1 text-[14px] text-foreground transition-[border-color,box-shadow,background-color] duration-fast ease-out file:border-0 file:bg-transparent file:text-body file:font-[550] file:text-foreground placeholder:text-muted-foreground-subtle hover:border-separator-strong focus-visible:border-primary/60 focus-visible:shadow-[0_0_0_3px_hsl(var(--primary)/0.25)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 aria-[invalid=true]:border-destructive/70 aria-[invalid=true]:shadow-[0_0_0_2px_hsl(var(--destructive)/0.25)] [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:text-base",
          className,
        )}
        ref={ref}
        {...props}
      />
    );
  },
);
Input.displayName = "Input";

export { Input };
