/** Shortcuts to chosen pages, with the same names and icons as the sidebar (from ROUTES). */
import { Link } from "react-router-dom";
import { ROUTES } from "@/lib/routes";
import { routeIcon } from "@/lib/routeIcons";
import type { WidgetProps } from "../types";
import { WidgetEmpty } from "./util";

export default function QuickLinksWidget({ settings }: WidgetProps) {
  const paths = Array.isArray(settings.links) ? settings.links : [];
  const routes = paths.map((p) => ROUTES.find((r) => r.path === p)).filter((r): r is (typeof ROUTES)[number] => !!r);
  if (routes.length === 0) return <WidgetEmpty text="No pages chosen" hint="Pick pages in this widget's settings." />;
  return (
    <nav aria-label="Pinned pages">
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-1.5">
        {routes.map((r) => {
          const Icon = routeIcon(r.icon);
          return (
            <li key={r.path}>
              <Link to={r.path} className="flex min-h-[44px] items-center gap-2 rounded-tile bg-[hsl(var(--tile))] px-3 py-2 text-body font-medium transition-colors duration-fast hover:bg-[hsl(var(--tile-hover))] focus-visible:shadow-focus focus-visible:outline-none">
                <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="truncate">{r.navLabel}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
