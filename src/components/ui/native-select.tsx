import * as React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/** A native select with the same capsule face as Input and Select. Phones get their own picker. */
const NativeSelect = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(({ className, children, ...props }, ref) => (
  <span className={cn("relative block", className)}>
    <select
      ref={ref}
      className="h-9 w-full cursor-pointer appearance-none truncate rounded-pill border border-border bg-card pl-3 pr-8 text-body text-foreground transition-colors duration-fast hover:border-separator-strong focus-visible:shadow-focus focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 [@media(pointer:coarse)]:h-11"
      {...props}
    >
      {children}
    </select>
    <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
  </span>
));
NativeSelect.displayName = "NativeSelect";

export { NativeSelect };
