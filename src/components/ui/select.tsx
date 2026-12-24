import * as React from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown, ChevronUp } from "lucide-react";

import { cn } from "@/lib/utils";
import { touchHitArea } from "@/components/ui/touch-target";

/** Lets the phone sheet show the trigger's label as its title. */
const TriggerContext = React.createContext<React.MutableRefObject<HTMLButtonElement | null> | null>(null);

function Select(props: React.ComponentProps<typeof SelectPrimitive.Root>) {
  const trigger = React.useRef<HTMLButtonElement | null>(null);
  return (
    <TriggerContext.Provider value={trigger}>
      <SelectPrimitive.Root {...props} />
    </TriggerContext.Provider>
  );
}

function SheetTitle() {
  const el = React.useContext(TriggerContext)?.current;
  const text = el?.labels?.[0]?.textContent?.trim() || el?.getAttribute("aria-label");
  return text ? (
    <p aria-hidden="true" className="shrink-0 px-5 pb-1 pt-2 text-[17px] font-semibold sm:hidden">
      {text}
    </p>
  ) : null;
}

/** Quiet second part of an option, such as "5d" beside a date. Right-aligned in the list, inline in the closed control. */
const SelectHint = ({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) => (
  <span className={cn("ml-1.5 shrink-0 font-num font-normal tabular-nums text-muted-foreground", className)} {...props} />
);


const SelectGroup = SelectPrimitive.Group;

const SelectValue = SelectPrimitive.Value;

const SelectTrigger = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger>
>(({ className, children, ...props }, ref) => {
  const store = React.useContext(TriggerContext);
  const setRef = React.useCallback(
    (el: HTMLButtonElement | null) => {
      if (store) store.current = el;
      if (typeof ref === "function") ref(el);
      else if (ref) ref.current = el;
    },
    [store, ref],
  );
  return (
  <SelectPrimitive.Trigger
    ref={setRef}
    className={cn(
      "group/select",
      // Touch screens: compact triggers (h-7, h-8) still get a 44px hit area (touch-target.ts).
      touchHitArea,
      // Outline capsule with a single trailing chevron (same face as Input).
      "flex h-9 w-full items-center justify-between gap-1.5 rounded-pill border border-border bg-transparent py-1 pl-3 pr-2.5 text-left text-body text-foreground transition-[border-color,box-shadow,background-color] duration-fast ease-out placeholder:text-muted-foreground-subtle hover:border-separator-strong focus:outline-none focus-visible:border-primary/60 focus-visible:shadow-[0_0_0_3px_hsl(var(--primary)/0.25)] data-[state=open]:border-primary/60 disabled:cursor-not-allowed disabled:opacity-40 [@media(pointer:coarse)]:h-10 [&>span]:min-w-0 [&>span]:truncate",
      className,
    )}
    {...props}
  >
    {children}
    <SelectPrimitive.Icon asChild>
      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-fast ease-out group-data-[state=open]/select:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
    </SelectPrimitive.Icon>
  </SelectPrimitive.Trigger>
  );
});
SelectTrigger.displayName = SelectPrimitive.Trigger.displayName;

const SelectScrollUpButton = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.ScrollUpButton>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.ScrollUpButton>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.ScrollUpButton
    ref={ref}
    className={cn("flex cursor-default items-center justify-center py-1", className)}
    {...props}
  >
    <ChevronUp className="h-4 w-4" />
  </SelectPrimitive.ScrollUpButton>
));
SelectScrollUpButton.displayName = SelectPrimitive.ScrollUpButton.displayName;

const SelectScrollDownButton = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.ScrollDownButton>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.ScrollDownButton>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.ScrollDownButton
    ref={ref}
    className={cn("flex cursor-default items-center justify-center py-1", className)}
    {...props}
  >
    <ChevronDown className="h-4 w-4" />
  </SelectPrimitive.ScrollDownButton>
));
SelectScrollDownButton.displayName = SelectPrimitive.ScrollDownButton.displayName;

const SelectContent = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content>
>(({ className, children, position = "popper", ...props }, ref) => (
  <SelectPrimitive.Portal>
    <SelectPrimitive.Content
      ref={ref}
      className={cn(
        "mac-menu menu-sheet relative z-50 max-h-[min(24rem,var(--radix-select-content-available-height))] min-w-[8rem] max-w-[calc(100vw-24px)] overflow-hidden rounded-[16px] text-body text-popover-foreground data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.98] data-[state=closed]:duration-100 data-[state=open]:duration-base data-[state=open]:ease-spring",
        position === "popper" &&
          "data-[side=bottom]:translate-y-1 data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1 data-[side=top]:-translate-y-1",
        className,
      )}
      position={position}
      collisionPadding={12}
      {...props}
    >
      <SheetTitle />
      <SelectScrollUpButton />
      <SelectPrimitive.Viewport
        className={cn(
          "p-1.5",
          position === "popper" &&
            "h-[var(--radix-select-trigger-height)] w-full min-w-[var(--radix-select-trigger-width)]",
        )}
      >
        {children}
      </SelectPrimitive.Viewport>
      <SelectScrollDownButton />
    </SelectPrimitive.Content>
  </SelectPrimitive.Portal>
));
SelectContent.displayName = SelectPrimitive.Content.displayName;

const SelectLabel = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Label>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Label>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.Label ref={ref} className={cn("px-3 pb-1 pt-2.5 text-[12px] font-medium text-muted-foreground", className)} {...props} />
));
SelectLabel.displayName = SelectPrimitive.Label.displayName;

const SelectItem = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Item>
>(({ className, children, ...props }, ref) => (
  <SelectPrimitive.Item
    ref={ref}
    className={cn(
      // Calm menu row: 32px, accent highlight (a macOS menu), checkmark in the gutter.
      "group relative flex min-h-9 w-full [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:text-[15px] cursor-default select-none items-center rounded-[10px] py-1.5 pl-3 pr-9 text-[14px] [&>span:first-child]:flex [&>span:first-child]:min-w-0 [&>span:first-child]:flex-1 [&>span:first-child]:items-center [&>span:first-child]:justify-between data-[state=checked]:font-semibold data-[state=checked]:text-primary-ink outline-none transition-colors duration-fast focus-visible:shadow-none data-[disabled]:pointer-events-none data-[disabled]:opacity-40 focus:bg-primary/10 data-[highlighted]:bg-primary/10 dark:focus:bg-primary/20 dark:data-[highlighted]:bg-primary/20 data-[highlighted]:[&_*]:text-primary-foreground data-[state=checked]:font-[550]",
      className,
    )}
    {...props}
  >
    <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    <span className="absolute right-3 flex h-4 w-4 items-center justify-center text-primary-ink">
      <SelectPrimitive.ItemIndicator>
        <Check className="h-4 w-4" strokeWidth={2.5} />
      </SelectPrimitive.ItemIndicator>
    </span>
  </SelectPrimitive.Item>
));
SelectItem.displayName = SelectPrimitive.Item.displayName;

const SelectSeparator = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Separator>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Separator>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.Separator ref={ref} className={cn("mx-2 my-[5px] h-[var(--hairline)] bg-separator", className)} {...props} />
));
SelectSeparator.displayName = SelectPrimitive.Separator.displayName;

export {
  Select,
  SelectGroup,
  SelectValue,
  SelectTrigger,
  SelectContent,
  SelectLabel,
  SelectItem,
  SelectHint,
  SelectSeparator,
  SelectScrollUpButton,
  SelectScrollDownButton,
};
