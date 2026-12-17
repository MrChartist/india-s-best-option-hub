import { cn } from "@/lib/utils";

/**
 * Loading placeholder: a faint ink block (6%) with a slow 1.4s shimmer. Blocks default to the
 * 14px card radius; pass `rounded-pill` plus a font-sized height (e.g. `h-3.5`) for text lines,
 * so skeletons mirror the final layout.
 */
function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("skeleton-shimmer rounded-[14px]", className)} {...props} />;
}

export { Skeleton };
