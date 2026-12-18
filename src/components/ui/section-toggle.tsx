import type { ReactNode } from "react";
import { BarChart3, ChevronRight, type LucideIcon } from "lucide-react";
import { touchHitArea } from "@/components/ui/touch-target";
import { useRememberedToggle } from "@/lib/ui/useRememberedToggle";
import { cn } from "@/lib/utils";

/**
 * Remembered show/hide for secondary page sections, after the Option chain's "Show stats" toggle.
 *
 * `SectionToggle` is the one-line button; `SectionRegion` is the part it shows or hides. They are
 * separate so the button can sit inline in a row that already exists (a toolbar, the expiry pills,
 * a card header) and costs no height of its own. Both take the same `section` id and stay in step
 * through useRememberedToggle. Sections start collapsed unless `defaultOpen` says otherwise.
 */

const regionId = (section: string) => `section-${section}`;

export interface SectionToggleProps {
  /** Section id, e.g. "oi-stats". Lower-case words joined by hyphens. */
  section: string;
  defaultOpen?: boolean;
  /** What the section holds, in lower case: "stats" gives "Show stats" / "Hide stats". */
  noun?: string;
  icon?: LucideIcon;
  className?: string;
}

const TOGGLE_CLASS =
  "inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-chip px-2 text-body-sm font-medium text-muted-foreground transition-colors duration-fast hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none";

export function SectionToggle({ section, defaultOpen = false, noun = "stats", icon: Icon = BarChart3, className }: SectionToggleProps) {
  const [open, , toggle] = useRememberedToggle(section, defaultOpen);
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={regionId(section)}
      onClick={toggle}
      data-section-toggle={section}
      className={cn(touchHitArea, TOGGLE_CLASS, className)}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {open ? `Hide ${noun}` : `Show ${noun}`}
    </button>
  );
}

export interface SectionRegionProps {
  section: string;
  defaultOpen?: boolean;
  /** Accessible name for the region, e.g. "OI summary". */
  label?: string;
  className?: string;
  children: ReactNode;
}

/** Renders `children` only while the section is open. */
export function SectionRegion({ section, defaultOpen = false, label, className, children }: SectionRegionProps) {
  const [open] = useRememberedToggle(section, defaultOpen);
  if (!open) return null;
  return (
    <div id={regionId(section)} role={label ? "region" : undefined} aria-label={label} className={className}>
      {children}
    </div>
  );
}

export interface DisclosureProps {
  section: string;
  /** The always-visible line, e.g. "How this works". */
  summary: ReactNode;
  defaultOpen?: boolean;
  className?: string;
  /** Classes for the revealed body. */
  bodyClassName?: string;
  children: ReactNode;
}

/**
 * A remembered "How this works" / "About the data" disclosure: one quiet line with a chevron that
 * reveals the explainer below it.
 */
export function Disclosure({ section, summary, defaultOpen = false, className, bodyClassName, children }: DisclosureProps) {
  const [open, , toggle] = useRememberedToggle(section, defaultOpen);
  return (
    <div className={className} data-disclosure={section}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={regionId(section)}
        onClick={toggle}
        className={cn(touchHitArea, TOGGLE_CLASS, "-ml-0.5 pl-0.5 pr-1.5 text-body")}
      >
        <ChevronRight
          className={cn("h-3.5 w-3.5 transition-transform duration-base ease-spring motion-reduce:transition-none", open && "rotate-90")}
          aria-hidden="true"
        />
        {summary}
      </button>
      {open ? (
        <div id={regionId(section)} className={cn("mt-1.5", bodyClassName)}>
          {children}
        </div>
      ) : null}
    </div>
  );
}
