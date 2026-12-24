import * as React from "react";
import * as ToggleGroupPrimitive from "@radix-ui/react-toggle-group";
import { type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";
import { useSlidingThumb } from "./use-sliding-thumb";
import { toggleVariants } from "@/components/ui/toggle-variants";

const ToggleGroupContext = React.createContext<VariantProps<typeof toggleVariants>>({
  size: "default",
  variant: "default",
});

const ToggleGroup = React.forwardRef<
  React.ElementRef<typeof ToggleGroupPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof ToggleGroupPrimitive.Root> & VariantProps<typeof toggleVariants>
>(({ className, variant, size, children, ...props }, ref) => {
  // Single choice: one raised thumb slides to the "on" item. Multiple choice: each item paints itself.
  const { listRef, box } = useSlidingThumb(props.type === "single", '[data-state="on"]');
  const setRefs = React.useCallback(
    (node: HTMLDivElement | null) => {
      listRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    },
    [listRef, ref],
  );
  return (
  <ToggleGroupPrimitive.Root
    ref={setRefs}
    data-thumb={box ? "on" : undefined}
    // Segmented control: a recessed track holding the raised "on" item.
    className={cn(
      // Touch screens: wrapped rows get an 8px gap so the 44px hit areas of stacked rows never meet.
      "group/seg relative inline-flex flex-wrap items-center justify-center gap-0.5 rounded-pill border border-transparent bg-segment-track p-[3px] [@media(pointer:coarse)]:gap-y-2",
      size === "sm" ? "min-h-8" : "min-h-9",
      className,
    )}
    {...props}
  >
    {box ? (
      <span
        aria-hidden="true"
        className="pointer-events-none absolute left-0 top-0 rounded-segment bg-primary shadow-segment transition-[transform,width,height] [transition-duration:260ms] ease-expo motion-reduce:transition-none"
        style={{ width: box.w, height: box.h, transform: `translate(${box.x}px, ${box.y}px)` }}
      />
    ) : null}
    <ToggleGroupContext.Provider value={{ variant, size }}>{children}</ToggleGroupContext.Provider>
  </ToggleGroupPrimitive.Root>
  );
});

ToggleGroup.displayName = ToggleGroupPrimitive.Root.displayName;

const ToggleGroupItem = React.forwardRef<
  React.ElementRef<typeof ToggleGroupPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof ToggleGroupPrimitive.Item> & VariantProps<typeof toggleVariants>
>(({ className, children, variant, size, ...props }, ref) => {
  const context = React.useContext(ToggleGroupContext);

  return (
    <ToggleGroupPrimitive.Item
      ref={ref}
      className={cn(
        "relative z-[1]",
        toggleVariants({
          variant: context.variant || variant,
          size: context.size || size,
        }),
        className,
      )}
      {...props}
    >
      {children}
    </ToggleGroupPrimitive.Item>
  );
});

ToggleGroupItem.displayName = ToggleGroupPrimitive.Item.displayName;

export { ToggleGroup, ToggleGroupItem };
