/** Shared class strings for the builder's small controls (44 px targets on touch screens). */
export const controlClass = "h-8 min-w-0 rounded-pill bg-control px-2.5 text-body shadow-control focus-visible:shadow-focus focus-visible:outline-none [@media(pointer:coarse)]:h-11";
export const iconButtonClass =
  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-pill text-muted-foreground transition-colors duration-fast hover:bg-control-track hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11";
export const menuItemClass =
  "flex min-h-[36px] w-full items-center gap-2 rounded-md px-2 text-left text-body transition-colors duration-fast hover:bg-control-track focus-visible:shadow-focus focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40 [@media(pointer:coarse)]:min-h-[44px]";
