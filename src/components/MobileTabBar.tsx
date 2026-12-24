import { useEffect, useRef, useState, type CSSProperties } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { ChevronDown, ChevronUp, LayoutGrid } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useSidebar } from "@/components/ui/sidebar-context";
import { idlePrefetchAllowed, prefetchRoute, type RouteDef } from "@/lib/routes";
import { routeIcon } from "@/lib/routeIcons";
import { GROUP_TONE } from "@/lib/navTones";
import { updatePreferences } from "@/lib/preferences";
import {
  DEFAULT_MOBILE_TABS,
  MAX_MOBILE_TABS,
  MIN_MOBILE_TABS,
  mobileTabsForStorage,
  moveItem,
  navRoute,
  navRoutes,
  resolveMobileTabs,
  toggleMobileTab,
} from "@/lib/navPrefs/navModel";
import { useNavPrefs } from "@/lib/navPrefs/useNav";
import { cn } from "@/lib/utils";

/** Shorter labels for the tab bar only; other pages use their sidebar label. */
const SHORT: Record<string, string> = {
  "/": "Home",
  "/option-chain": "Chain",
  "/futures": "Futures",
  "/strategy-builder": "Strategy",
  "/oi-analysis": "OI",
  "/max-pain-pcr": "Max pain",
  "/position-tracker": "Positions",
  "/paper-trading": "Paper",
  "/broker-settings": "Brokers",
  "/expiry-day": "Expiry",
};
const tabLabel = (r: RouteDef) => SHORT[r.path] ?? r.navLabel;

const toRoutes = (paths: readonly string[]) => paths.map((p) => navRoute(p)).filter((r): r is RouteDef => Boolean(r));

/** 48px tall (Apple HIG asks for 44+), full fifth of the bar wide; press feedback lives in index.css (.mobile-tab). */
const TAB =
  "mobile-tab flex min-h-[48px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-capsule px-1 text-[10.5px] font-[550] leading-none focus-visible:shadow-focus focus-visible:outline-none";

/** How far the visual viewport must shrink before we call it an on-screen keyboard (not a toolbar). */
const KEYBOARD_MIN_PX = 120;

function isEditable(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
  if (el instanceof HTMLInputElement) return !/^(checkbox|radio|range|button|submit|reset|color|file|image)$/.test(el.type);
  return (el as HTMLElement).isContentEditable === true;
}

/**
 * True while the on-screen keyboard is up: a text field has focus and the visual viewport has
 * shrunk (iOS / Android). The tab bar then steps aside instead of riding on top of the keyboard.
 */
function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const vv = window.visualViewport;
    const update = () => {
      const shrunk = vv ? window.innerHeight - vv.height > KEYBOARD_MIN_PX : false;
      setOpen(isEditable(document.activeElement) && shrunk);
    };
    // focusout fires before focus moves on; wait a frame so tabbing between fields doesn't flicker.
    const deferred = () => window.requestAnimationFrame(update);
    vv?.addEventListener("resize", update);
    document.addEventListener("focusin", deferred);
    document.addEventListener("focusout", deferred);
    return () => {
      vv?.removeEventListener("resize", update);
      document.removeEventListener("focusin", deferred);
      document.removeEventListener("focusout", deferred);
    };
  }, []);
  return open;
}

/**
 * Once the current page has loaded and the browser is idle, warm the other tab pages so switching
 * tabs is instant. Phones only (the tab bar is hidden from 768px), and never with Data Saver or on
 * a slow link.
 */
function useIdleTabPrefetch(paths: readonly string[]) {
  // The latest tab set, read when the idle callback finally runs.
  const latest = useRef(paths);
  latest.current = paths;
  useEffect(() => {
    if (!window.matchMedia?.("(max-width: 767px)").matches || !idlePrefetchAllowed()) return;
    let idle = 0;
    let timer = 0;
    const run = () => {
      const ric = window.requestIdleCallback;
      const go = () => latest.current.forEach((p) => prefetchRoute(p));
      if (ric) idle = ric(go, { timeout: 4000 });
      else timer = window.setTimeout(go, 1500);
    };
    // Give the page that is loading now the network first.
    const start = () => {
      timer = window.setTimeout(run, 2500);
    };
    if (document.readyState === "complete") start();
    else window.addEventListener("load", start, { once: true });
    return () => {
      window.removeEventListener("load", start);
      window.clearTimeout(timer);
      if (idle) window.cancelIdleCallback?.(idle);
    };
  }, []);
}

/**
 * Glass tab bar for phones (below 768 px), the native iOS pattern: two to four pages the user picks
 * (Home, Chain, Futures and Strategy by default) and More, always last, which opens the full
 * navigation (the island drawer, where "Edit tabs" lives). Docked in the shell footer above the
 * status line, so it never covers page content or the compliance line; the footer pads it clear of
 * the home indicator and, in landscape, the sensor housing. It hides while the on-screen keyboard is
 * up, warms a tab's page on touch-down, and is hidden from 768 px up, where the island sidebar /
 * icon rail is used.
 */
export function MobileTabBar() {
  const { setOpenMobile, openMobile } = useSidebar();
  const { pathname } = useLocation();
  const keyboardOpen = useKeyboardOpen();
  const { tabs: tabPaths } = useNavPrefs();
  useIdleTabPrefetch(tabPaths);
  const tabs = toRoutes(tabPaths);
  const onTab = tabs.some((r) => (r.path === "/" ? pathname === "/" : pathname.startsWith(r.path)));
  const moreActive = !onTab || openMobile;

  return (
    <nav
      aria-label="Quick navigation"
      data-keyboard={keyboardOpen ? "open" : undefined}
      className="mobile-tabbar shell-glass mx-3 mb-1.5 flex items-stretch gap-1 rounded-[24px] p-1.5 md:hidden"
    >
      {tabs.map((r) => {
        const Icon = routeIcon(r.icon);
        const warm = () => prefetchRoute(r.path);
        return (
          <NavLink
            key={r.path}
            to={r.path}
            end={r.path === "/"}
            onPointerDown={warm}
            onPointerEnter={warm}
            onFocus={warm}
            className={({ isActive }) =>
              cn(TAB, isActive ? "bg-foreground/[0.06] text-foreground" : "text-muted-foreground hover:text-foreground")
            }
            style={{ "--nav-ink": `var(--tone-${GROUP_TONE[r.group]}-ink)` } as CSSProperties}
          >
            {({ isActive }) => (
              <>
                <Icon
                  className={cn("mobile-tab-icon h-[22px] w-[22px]", isActive && "text-[hsl(var(--nav-ink))]")}
                  strokeWidth={isActive ? 2 : 1.75}
                  aria-hidden="true"
                />
                <span className="max-w-full truncate">{tabLabel(r)}</span>
              </>
            )}
          </NavLink>
        );
      })}
      <button
        type="button"
        onClick={() => setOpenMobile(true)}
        aria-label="More pages"
        aria-expanded={openMobile}
        aria-haspopup="dialog"
        className={cn(TAB, moreActive ? "bg-foreground/[0.06] text-foreground" : "text-muted-foreground hover:text-foreground")}
      >
        <LayoutGrid
          className={cn("mobile-tab-icon h-[22px] w-[22px]", moreActive && "text-primary-ink")}
          strokeWidth={moreActive ? 2 : 1.75}
          aria-hidden="true"
        />
        <span>More</span>
      </button>
    </nav>
  );
}

/** The bar as it will look, drawn from a draft selection: not interactive, hidden from screen readers. */
function TabBarPreview({ paths }: { paths: readonly string[] }) {
  const tabs = toRoutes(paths);
  return (
    <div aria-hidden="true" data-testid="tab-preview" className="shell-glass flex items-stretch gap-1 rounded-[24px] p-1.5">
      {tabs.map((r, i) => {
        const Icon = routeIcon(r.icon);
        const first = i === 0;
        return (
          <div key={r.path} className={cn(TAB, first ? "bg-foreground/[0.06] text-foreground" : "text-muted-foreground")}>
            <Icon className={cn("h-[22px] w-[22px]", first && "text-primary-ink")} strokeWidth={first ? 2 : 1.75} />
            <span className="max-w-full truncate">{tabLabel(r)}</span>
          </div>
        );
      })}
      <div className={cn(TAB, "text-muted-foreground")}>
        <LayoutGrid className="h-[22px] w-[22px]" strokeWidth={1.75} />
        <span>More</span>
      </div>
    </div>
  );
}

const ROW = "flex min-h-[48px] items-center gap-3 px-1";
const ROW_BTN =
  "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-pill text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none disabled:pointer-events-none disabled:opacity-30";

/**
 * "Edit tabs" (from the More sheet): pick 2 to 4 pages for the phone tab bar and put them in order,
 * with a live preview of the bar on top. More is always added last. Saved to `nav.mobileTabs`.
 */
export function MobileTabsEditor({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { tabs } = useNavPrefs();
  const [draft, setDraft] = useState<string[]>(tabs);
  // Start from the saved tabs each time the sheet opens.
  useEffect(() => {
    if (open) setDraft(tabs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const selected = toRoutes(draft);
  const others = navRoutes().filter((r) => !draft.includes(r.path));
  const full = draft.length >= MAX_MOBILE_TABS;
  const save = () => {
    const clean = resolveMobileTabs(draft);
    updatePreferences((p) => ({ ...p, nav: { ...p.nav, mobileTabs: mobileTabsForStorage(clean) } }));
    onOpenChange(false);
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="flex max-h-[92dvh] flex-col gap-3 rounded-t-[22px] px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-5">
        <SheetHeader className="text-left">
          <SheetTitle>Edit tabs</SheetTitle>
          <SheetDescription>
            Choose {MIN_MOBILE_TABS} to {MAX_MOBILE_TABS} pages and their order. More is always last.
          </SheetDescription>
        </SheetHeader>

        <TabBarPreview paths={draft} />

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <p className="px-1 pb-1 pt-2 text-[12px] font-[550] text-muted-foreground">
            In the tab bar · {draft.length} of {MAX_MOBILE_TABS}
          </p>
          <ol aria-label="Tabs in order" className="divide-y divide-border">
            {selected.map((r, i) => {
              const Icon = routeIcon(r.icon);
              return (
                <li key={r.path} className={ROW}>
                  <Checkbox
                    id={`tab-${r.path}`}
                    checked
                    disabled={draft.length <= MIN_MOBILE_TABS}
                    onCheckedChange={() => setDraft((d) => toggleMobileTab(d, r.path))}
                    aria-label={`Remove ${r.navLabel} from the tab bar`}
                  />
                  <Icon className="h-[18px] w-[18px] shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
                  <label htmlFor={`tab-${r.path}`} className="min-w-0 flex-1 truncate text-[15px]">
                    {r.navLabel}
                  </label>
                  <button type="button" className={ROW_BTN} disabled={i === 0} onClick={() => setDraft((d) => moveItem(d, i, i - 1))} aria-label={`Move ${r.navLabel} left`}>
                    <ChevronUp className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={ROW_BTN}
                    disabled={i === selected.length - 1}
                    onClick={() => setDraft((d) => moveItem(d, i, i + 1))}
                    aria-label={`Move ${r.navLabel} right`}
                  >
                    <ChevronDown className="h-4 w-4" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ol>

          <p className="px-1 pb-1 pt-4 text-[12px] font-[550] text-muted-foreground">{full ? "Remove a tab to add another page" : "Add a page"}</p>
          <ul aria-label="Other pages" className="divide-y divide-border">
            {others.map((r) => {
              const Icon = routeIcon(r.icon);
              return (
                <li key={r.path} className={cn(ROW, full && "opacity-60")}>
                  <Checkbox
                    id={`tab-${r.path}`}
                    checked={false}
                    disabled={full}
                    onCheckedChange={() => setDraft((d) => toggleMobileTab(d, r.path))}
                    aria-label={`Add ${r.navLabel} to the tab bar`}
                  />
                  <Icon className="h-[18px] w-[18px] shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
                  <label htmlFor={`tab-${r.path}`} className="min-w-0 flex-1 truncate text-[15px]">
                    {r.navLabel}
                  </label>
                </li>
              );
            })}
          </ul>
        </div>

        <SheetFooter className="flex-row gap-2 sm:justify-between">
          <Button type="button" variant="ghost" className="min-h-11 flex-1 sm:flex-none" onClick={() => setDraft([...DEFAULT_MOBILE_TABS])}>
            Restore default
          </Button>
          <Button type="button" className="min-h-11 flex-1 sm:flex-none" onClick={save}>
            Save tabs
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
