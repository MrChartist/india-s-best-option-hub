import { cva } from "class-variance-authority";
import { touchHitArea } from "@/components/ui/touch-target";

export const toggleVariants = cva(
  // Segment / toolbar toggle: muted text until on, then a raised thumb (the segmented-control look).
  // Touch screens: 36px tall and at least 44px wide, plus an invisible hit area that reaches 44px
  // tall. Inside a ToggleGroup track that extra 4px is exactly the track's padding and border, so
  // neighbouring segments and rows never overlap.
  `${touchHitArea} inline-flex items-center justify-center gap-1.5 rounded-segment border border-transparent font-[550] text-muted-foreground transition-[background-color,border-color,color] [transition-duration:180ms] ease-out hover:text-foreground focus-visible:outline-none focus-visible:shadow-focus disabled:pointer-events-none disabled:opacity-40 data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:shadow-segment group-data-[thumb=on]/seg:data-[state=on]:bg-transparent group-data-[thumb=on]/seg:data-[state=on]:shadow-none [&_svg]:size-3.5 [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:min-w-11`,
  {
    variants: {
      variant: {
        default: "bg-transparent",
        outline: "border-border bg-transparent hover:border-separator-strong",
        // Filter chip: hairline outline; selected is filled.
        chip: "border-border bg-transparent hover:border-separator-strong data-[state=on]:border-primary",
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
