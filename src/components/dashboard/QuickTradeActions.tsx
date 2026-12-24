import { Link } from "react-router-dom";
import { buttonVariants } from "@/components/ui/button-variants";
import { cn } from "@/lib/utils";
import { NavIcon } from "@/components/NavIcon";
import { navRoute } from "@/lib/navPrefs/navModel";

const actions = ["/option-chain", "/oi-analysis", "/strategy-builder", "/expiry-day", "/screener", "/watchlist"].flatMap((p) => navRoute(p) ?? []);

/** Shortcut chips to the most used tools. */
export function QuickTradeActions() {
  return (
    // Right-edge fade and snap scrolling on narrow screens show that more chips are off screen.
    <nav
      aria-label="Quick links"
      // Wide screens already show every page in the sidebar.
      className="-mx-1 lg:hidden snap-x snap-mandatory overflow-x-auto scroll-px-1 px-1 pb-0.5 scrollbar-hide [mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)] sm:[mask-image:none]"
    >
      <ul className="flex w-max gap-1.5 pr-6 sm:pr-0">
        {actions.map((a) => (
          <li key={a.path} className="snap-start">
            <Link
              to={a.path}
              className={cn(buttonVariants({ variant: "outline" }), "group/nav gap-2 pl-2 pr-3")}
            >
              <NavIcon route={a} />
              {a.navLabel}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
