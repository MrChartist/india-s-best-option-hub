import * as React from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";

import { cn } from "@/lib/utils";
import { useSlidingThumb } from "./use-sliding-thumb";
import { touchHitAreaBefore } from "@/components/ui/touch-target";

/** The active tab value, or null when used outside our Tabs wrapper. */
const ActiveTabContext = React.createContext<string | undefined | null>(null);

/**
 * Radix Tabs that also tracks the active value so inactive triggers can drop
 * aria-controls (Radix unmounts inactive panels, which would leave the attribute
 * pointing at an element that does not exist).
 */
const Tabs = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Root>
>(({ value, defaultValue, onValueChange, ...props }, ref) => {
  const [uncontrolled, setUncontrolled] = React.useState(defaultValue);
  const active = value !== undefined ? value : uncontrolled;
  const handleChange = React.useCallback(
    (next: string) => {
      setUncontrolled(next);
      onValueChange?.(next);
    },
    [onValueChange],
  );
  return (
    <ActiveTabContext.Provider value={active}>
      <TabsPrimitive.Root ref={ref} value={active} onValueChange={handleChange} {...props} />
    </ActiveTabContext.Provider>
  );
});
Tabs.displayName = TabsPrimitive.Root.displayName;

type TabsVariant = "segmented" | "pills" | "underline";

const TabsVariantContext = React.createContext<TabsVariant>("segmented");

const listVariants: Record<TabsVariant, string> = {
  // Recessed track; one raised thumb slides between triggers.
  // Touch screens: a 44px track, so each trigger (34px) plus its hit area fills the track exactly.
  // Wrapping lists (h-auto) get a 10px row gap so stacked rows' hit areas never meet.
  segmented: "relative inline-flex h-9 items-center justify-center gap-0.5 rounded-pill border border-transparent bg-segment-track p-[3px] text-muted-foreground [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:gap-y-2.5",
  // Separate capsules (range rows such as 1D 1W 1M).
  // Touch screens: wrapped rows get an 8px gap so the 44px hit areas of stacked rows never meet.
  pills: "inline-flex items-center gap-2 text-muted-foreground [@media(pointer:coarse)]:gap-y-2",
  // Page-level section tabs with a sliding accent underline.
  underline: "relative inline-flex h-11 items-stretch gap-6 border-b border-border text-muted-foreground",
};

const triggerVariants: Record<TabsVariant, string> = {
  segmented:
    "relative z-[1] h-full min-h-7 min-w-[3rem] rounded-segment px-3.5 text-[13px] [@media(pointer:coarse)]:min-h-[34px] hover:text-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-segment group-data-[thumb=on]/tabs:data-[state=active]:bg-transparent group-data-[thumb=on]/tabs:data-[state=active]:shadow-none",
  pills:
    "h-8 rounded-pill border border-border px-3 text-[12px] [@media(pointer:coarse)]:h-9 hover:border-separator-strong hover:text-foreground data-[state=active]:border-primary data-[state=active]:bg-primary data-[state=active]:text-primary-foreground",
  underline:
    "relative z-[1] h-full rounded-sm px-0.5 text-[16px] hover:text-foreground data-[state=active]:text-foreground after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:rounded-pill after:bg-transparent data-[state=active]:after:bg-primary group-data-[thumb=on]/tabs:data-[state=active]:after:bg-transparent",
};

const TabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List> & { variant?: TabsVariant }
>(({ className, variant = "segmented", children, ...props }, ref) => {
  const sliding = variant !== "pills";
  const { listRef, box } = useSlidingThumb(sliding, '[role="tab"][data-state="active"]');
  const setRefs = React.useCallback(
    (node: HTMLDivElement | null) => {
      listRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    },
    [listRef, ref],
  );
  return (
    <TabsVariantContext.Provider value={variant}>
      <TabsPrimitive.List
        ref={setRefs}
        data-variant={variant}
        data-thumb={sliding && box ? "on" : undefined}
        className={cn("group/tabs", listVariants[variant], className)}
        {...props}
      >
        {sliding && box ? (
          <span
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute left-0 top-0 transition-[transform,width,height] [transition-duration:260ms] ease-expo motion-reduce:transition-none",
              variant === "segmented" ? "rounded-segment bg-primary shadow-segment" : "rounded-pill",
            )}
            style={
              variant === "segmented"
                ? { width: box.w, height: box.h, transform: `translate(${box.x}px, ${box.y}px)` }
                : { width: box.w, height: 2, transform: `translate(${box.x}px, ${box.y + box.h - 1}px)` }
            }
          >
            {variant === "underline" ? <span className="block h-full w-full rounded-pill bg-primary" /> : null}
          </span>
        ) : null}
        {children}
      </TabsPrimitive.List>
    </TabsVariantContext.Provider>
  );
});
TabsList.displayName = TabsPrimitive.List.displayName;

const TabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>
>(({ className, ...props }, ref) => {
  const active = React.useContext(ActiveTabContext);
  const variant = React.useContext(TabsVariantContext);
  const inactive = active !== null && active !== props.value;
  return (
    <TabsPrimitive.Trigger
      ref={ref}
      className={cn(
        // Touch screens: an invisible hit area of at least 44 × 44 px on ::before (::after is the
        // underline variant's indicator).
        touchHitAreaBefore,
        "inline-flex items-center justify-center gap-1.5 whitespace-nowrap font-[550] text-muted-foreground transition-[background-color,border-color,color] [transition-duration:180ms] ease-out focus-visible:shadow-focus focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-3.5",
        triggerVariants[variant],
        className,
      )}
      {...props}
      {...(inactive ? { "aria-controls": undefined } : null)}
    />
  );
});
TabsTrigger.displayName = TabsPrimitive.Trigger.displayName;

const TabsContent = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Content
    ref={ref}
    className={cn("reveal mt-3 rounded-sm focus-visible:shadow-focus focus-visible:outline-none", className)}
    {...props}
  />
));
TabsContent.displayName = TabsPrimitive.Content.displayName;

export { Tabs, TabsList, TabsTrigger, TabsContent };
