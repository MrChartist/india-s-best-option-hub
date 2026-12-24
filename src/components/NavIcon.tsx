import type { CSSProperties } from "react";
import { GROUP_TONE } from "@/lib/navTones";
import { routeIcon } from "@/lib/routeIcons";
import type { RouteDef } from "@/lib/routes";
import { cn } from "@/lib/utils";

/**
 * A page's icon on a plate tinted in its group's colour. Inside a link marked `group/nav`, the current
 * page's plate turns solid with a white icon. Decorative: the label beside it names the page.
 */
export function NavIcon({ route, className }: { route: Pick<RouteDef, "icon" | "group">; className?: string }) {
  const Icon = routeIcon(route.icon);
  const tone = GROUP_TONE[route.group];
  return (
    <span
      aria-hidden="true"
      data-nav-icon={tone}
      style={{ "--nav-tone": `var(--tone-${tone})`, "--nav-ink": `var(--tone-${tone}-ink)` } as CSSProperties}
      className={cn(
        "grid h-6 w-6 shrink-0 place-items-center rounded-[7px] bg-[hsl(var(--nav-tone)/0.13)] text-[hsl(var(--nav-ink))] transition-colors duration-fast dark:bg-[hsl(var(--nav-tone)/0.24)] [&_svg]:size-4",
        "group-hover/nav:bg-[hsl(var(--nav-tone)/0.22)] dark:group-hover/nav:bg-[hsl(var(--nav-tone)/0.38)]",
        "group-aria-[current=page]/nav:!bg-[hsl(var(--nav-tone))] group-aria-[current=page]/nav:text-white",
        className,
      )}
    >
      <Icon strokeWidth={1.75} />
    </span>
  );
}
