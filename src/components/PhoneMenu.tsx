import { useEffect, useMemo, useState, type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { Search, X } from "lucide-react";
import { NavIcon } from "@/components/NavIcon";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import type { SidebarModel } from "@/lib/navPrefs/navModel";
import { prefetchRoute, type RouteDef, type RouteGroup } from "@/lib/routes";
import { cn } from "@/lib/utils";

/** Neighbouring small groups share a heading on phones, so every page fits in about one screen. */
const SECTIONS: { title: string; groups: RouteGroup[] }[] = [
  { title: "Markets", groups: ["Markets"] },
  { title: "Chain & OI", groups: ["Chain & OI"] },
  { title: "Volatility & positioning", groups: ["Volatility", "Positioning"] },
  { title: "Strategy", groups: ["Strategy"] },
  { title: "Trade & portfolio", groups: ["Trade", "Portfolio"] },
  { title: "Learn & settings", groups: ["Learn", "Settings"] },
];

/** Names that fit under a tile; every other page keeps its menu name. */
const TILE_LABEL: Record<string, string> = {
  "/option-chain": "Chain",
  "/max-pain-pcr": "Max pain",
  "/screener": "Screener",
  "/flow": "Flow",
  "/strategy-builder": "Strategy",
  "/paper-trading": "Paper",
  "/journal": "Journal",
  "/participants": "FII / DII",
  "/learn": "Learn",
  "/broker-settings": "Brokers",
  "/futures": "Futures",
  "/gex": "Gamma",
  "/position-tracker": "Positions",
};

function matches(r: RouteDef, q: string): boolean {
  return [r.navLabel, r.title, r.group, ...r.keywords].some((t) => t.toLowerCase().includes(q));
}

function Tile({ route }: { route: RouteDef }) {
  const warm = () => prefetchRoute(route.path);
  return (
    <li>
      <NavLink
        to={route.path}
        end={route.path === "/"}
        onPointerDown={warm}
        onFocus={warm}
        className="group/nav relative flex h-[76px] flex-col items-center gap-1.5 rounded-xl pt-1.5 text-center text-foreground transition-transform duration-fast active:scale-95 focus-visible:shadow-focus focus-visible:outline-none"
      >
        <NavIcon route={route} className="h-11 w-11 rounded-[13px] [&_svg]:size-[22px]" />
        <span className="w-full truncate px-0.5 text-[11.5px] leading-[14px] group-aria-[current=page]/nav:font-semibold">{TILE_LABEL[route.path] ?? route.navLabel}</span>
        {route.badge === "Beta" ? (
          <span className="absolute left-1/2 top-0 ml-2 rounded-pill border bg-background px-1.5 text-[9.5px] font-semibold leading-[14px] text-warning">Beta</span>
        ) : null}
      </NavLink>
    </li>
  );
}

function Tiles({ label, routes, first }: { label: string; routes: RouteDef[]; first?: boolean }) {
  return (
    <section aria-label={label} className={first ? undefined : "mt-3"}>
      <h3 className="px-1 pb-1 font-sans text-[12px] font-medium text-muted-foreground">{label}</h3>
      <ul className="grid grid-cols-4 gap-x-1 min-[360px]:grid-cols-5">
        {routes.map((r) => (
          <Tile key={r.path} route={r} />
        ))}
      </ul>
    </section>
  );
}

/**
 * The phone's "More": every page as a coloured tile in a bottom sheet, with a filter on top and the
 * app's look-and-menu settings underneath. Same model as the left menu, so pinned pages come first
 * and hidden ones stay out (the filter still finds them).
 */
export function PhoneMenu({
  open,
  onOpenChange,
  model,
  allRoutes,
  editor,
  settings,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  model: SidebarModel;
  allRoutes: readonly RouteDef[];
  /** Shown instead of the tiles while the menu is being arranged. */
  editor?: ReactNode;
  settings: ReactNode;
}) {
  const [query, setQuery] = useState("");
  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);
  const q = query.trim().toLowerCase();
  const found = useMemo(() => (q ? allRoutes.filter((r) => matches(r, q)) : []), [q, allRoutes]);
  const sections = useMemo(
    () => SECTIONS.map((s) => ({ title: s.title, routes: model.groups.filter((g) => s.groups.includes(g.group)).flatMap((g) => g.routes) })).filter((s) => s.routes.length > 0),
    [model],
  );
  const hasFavourites = model.favourites.length > 0;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        data-testid="phone-menu"
        // Opening the menu must not raise the keyboard: focus the sheet, not its search field.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
        className="flex h-[92dvh] max-h-[92dvh] flex-col gap-0 overflow-hidden rounded-t-[24px] bg-background p-0 outline-none [&>button:last-child]:hidden"
      >
        <div className="flex shrink-0 items-center justify-between pl-5 pr-2.5 pt-2.5">
          <SheetTitle className="text-[20px]">{editor ? "Arrange pages" : "All pages"}</SheetTitle>
          <SheetDescription className="sr-only">Every page, and settings for the menu and the look</SheetDescription>
          <SheetClose
            aria-label="Close menu"
            className="grid h-11 w-11 place-items-center rounded-pill text-muted-foreground hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </SheetClose>
        </div>

        {editor ? null : (
          <form
            role="search"
            className="relative mx-4 mb-2 mt-1 shrink-0"
            onSubmit={(e) => {
              e.preventDefault();
              e.currentTarget.closest("[data-testid=phone-menu]")?.querySelector<HTMLElement>("[data-found] a")?.click();
            }}
          >
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input
              type="search"
              enterKeyHint="go"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find a page"
              aria-label="Find a page"
              className="h-11 w-full rounded-pill border bg-background pl-10 pr-4 text-[16px] text-foreground outline-none placeholder:text-muted-foreground focus:border-primary [&::-webkit-search-cancel-button]:appearance-none"
            />
          </form>
        )}

        <nav aria-label="Main" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-1">
          {editor ? (
            editor
          ) : q ? (
            <div data-found>
              {found.length > 0 ? <Tiles first label={`${found.length} ${found.length === 1 ? "page" : "pages"} found`} routes={found} /> : <p className="px-2 py-6 text-center text-body text-muted-foreground">No page matches “{query.trim()}”.</p>}
            </div>
          ) : (
            <>
              {hasFavourites ? <Tiles first label="Favourites" routes={model.favourites} /> : null}
              {sections.map((s, i) => (
                <Tiles key={s.title} label={s.title} routes={s.routes} first={i === 0 && !hasFavourites} />
              ))}
              <div className={cn("mt-4 border-t pt-2")}>{settings}</div>
            </>
          )}
        </nav>
      </SheetContent>
    </Sheet>
  );
}
