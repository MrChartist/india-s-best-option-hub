import * as React from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";

import { cn } from "@/lib/utils";

const TooltipProvider = TooltipPrimitive.Provider;

const OpenContext = React.createContext<(open: boolean) => void>(() => {});

function Tooltip({ open, defaultOpen = false, onOpenChange, ...props }: React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Root>) {
  const [inner, setInner] = React.useState(defaultOpen);
  const setOpen = React.useCallback(
    (next: boolean) => {
      setInner(next);
      onOpenChange?.(next);
    },
    [onOpenChange],
  );
  return (
    <OpenContext.Provider value={setOpen}>
      <TooltipPrimitive.Root open={open ?? inner} onOpenChange={setOpen} {...props} />
    </OpenContext.Provider>
  );
}

/**
 * Radix tooltips open on hover and keyboard focus only, and a click closes them, so on a phone they never
 * open. `openOnTap` is for triggers whose only job is to show the text (ⓘ buttons, source tags): a tap or
 * click opens it, and a tap elsewhere or Escape closes it. Leave it off buttons that do something themselves.
 */
const TooltipTrigger = React.forwardRef<
  React.ElementRef<typeof TooltipPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Trigger> & { openOnTap?: boolean }
>(({ openOnTap, onClick, onFocus, ...props }, ref) => {
  const setOpen = React.useContext(OpenContext);
  return (
    <TooltipPrimitive.Trigger
      ref={ref}
      onFocus={(e) => {
        onFocus?.(e);
        // Touch: a sheet focuses its first button as it opens, which must not pop that button's help open.
        if (openOnTap && window.matchMedia?.("(pointer: coarse)").matches) e.preventDefault();
      }}
      onClick={(e) => {
        onClick?.(e);
        if (!openOnTap || e.defaultPrevented) return;
        e.preventDefault(); // stops Radix from closing it on this same click
        setOpen(true);
      }}
      {...props}
    />
  );
});
TooltipTrigger.displayName = TooltipPrimitive.Trigger.displayName;

const TooltipContent = React.forwardRef<
  React.ElementRef<typeof TooltipPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>
>(({ className, sideOffset = 4, ...props }, ref) => (
  // Portalled: inside the page it was cut off by any card or sheet that hides its overflow.
  <TooltipPrimitive.Portal>
  <TooltipPrimitive.Content
    ref={ref}
    sideOffset={sideOffset}
    collisionPadding={12}
    className={cn(
      // macOS help tag: small, quiet, fades in.
      "z-50 max-h-[var(--radix-tooltip-content-available-height)] max-w-xs overflow-y-auto rounded-[10px] bg-popover px-2.5 py-1.5 text-body-sm leading-snug text-popover-foreground shadow-float animate-in fade-in-0 duration-fast data-[state=closed]:animate-out data-[state=closed]:fade-out-0",
      className,
    )}
    {...props}
  />
  </TooltipPrimitive.Portal>
));
TooltipContent.displayName = TooltipPrimitive.Content.displayName;

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider };
