/**
 * The shared look of the analytics pages (OI analysis, Max pain & PCR, Expiry day, Straddles and
 * the contract page): one control bar, one plain headline card with a very large key number, small
 * outlined stat tiles with coloured labels, and blocks that load only when they come near the screen.
 */
import { startTransition, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { Info, SlidersHorizontal } from "lucide-react";
import { DeferUntilVisible } from "@/components/DeferUntilVisible";
import MetricHelp from "@/components/learn/MetricHelp";
import { Button } from "@/components/ui/button";
import type { Tone } from "@/components/ui/icon-tile";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { toneInk } from "./toneInk";
import { usePhone } from "./usePhone";

/** The headline card: plain surface, one hairline edge. */
export function Hero({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <section aria-label={label} className={cn("rounded-[20px] border border-border bg-card p-3.5 sm:px-5 sm:py-4", className)}>
      {children}
    </section>
  );
}

/** The one very large figure of a page. */
export const HERO_NUMBER = "font-num text-[34px] font-semibold leading-[42px] tracking-[-0.03em] tabular-nums lg:text-[46px] lg:leading-[54px]";
/** Small capital label over a figure in the headline card. */
export const HERO_LABEL = "text-[11px] font-semibold uppercase leading-4 tracking-[0.05em]";

/** Outlined tile with a coloured label. The whole figure explains itself on hover, focus or tap. */
export function HeroStat({
  tone,
  label,
  metric,
  metricValue,
  value,
  sub,
  hint,
  valueClass,
  className,
}: {
  tone: Tone;
  label: string;
  /** Lesson key: adds the "What is …?" card beside the label. */
  metric?: string;
  metricValue?: number;
  value: ReactNode;
  sub?: ReactNode;
  hint: ReactNode;
  valueClass?: string;
  className?: string;
}) {
  const name = (
    <span className="truncate text-[12px] font-medium leading-4 max-[359px]:text-[11px] max-[359px]:tracking-[-0.02em]" style={toneInk(tone)}>
      {label}
    </span>
  );
  return (
    <div className={cn("min-w-0 rounded-[14px] border border-border px-2.5 py-2 max-[359px]:px-1.5 sm:px-3.5 sm:py-2.5 max-sm:[&_button_svg]:hidden", className)}>
      <div className="flex min-w-0 items-center">
        {metric ? (
          <MetricHelp metric={metric} value={metricValue} className="min-w-0 max-sm:gap-0 max-sm:[&>button]:w-0">
            {name}
          </MetricHelp>
        ) : (
          name
        )}
      </div>
      <Tooltip>
        <TooltipTrigger asChild openOnTap>
          <div tabIndex={0} role="group" aria-label={label} className="rounded-chip focus-visible:shadow-focus focus-visible:outline-none">
            <div className={cn("truncate font-num text-[15px] font-semibold leading-6 tabular-nums max-[359px]:text-[13px] sm:text-[19px] sm:leading-7", valueClass)}>{value}</div>
            {sub ? <div className="truncate text-[12px] leading-4 tabular-nums text-muted-foreground max-sm:hidden">{sub}</div> : null}
          </div>
        </TooltipTrigger>
        <TooltipContent className="max-w-[min(280px,calc(100vw-24px))]">
          {sub ? <p className="mb-1 font-semibold sm:hidden">{sub}</p> : null}
          <p>{hint}</p>
        </TooltipContent>
      </Tooltip>
    </div>
  );
}

/** Round ⓘ button with the page's description (and shortcuts, when it has some). */
function AboutButton({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`About ${title}`}>
          <Info aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(340px,calc(100vw-24px))] space-y-3 text-body-sm text-muted-foreground">
        {children}
      </PopoverContent>
    </Popover>
  );
}

/**
 * One control bar. Wide screens: what you look at on the left, actions on the right. Phones: the
 * same `lead` control full width, then one round button that opens every rarely used setting in a
 * sheet, so the page itself starts high. The app toolbar shows the title, so the h1 is for
 * screen readers only.
 */
export function PageBar({
  title,
  about,
  lead,
  actions,
  phoneActions,
  options,
}: {
  title: string;
  about: ReactNode;
  lead: ReactNode;
  /** Wide screens only. */
  actions?: ReactNode;
  /** Phones: at most one more control between the lead and the options button. */
  phoneActions?: ReactNode;
  /** Phones: contents of the options sheet. Call `close` after an action that leaves the sheet. */
  options: (close: () => void) => ReactNode;
}) {
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  if (!phone) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h1 className="sr-only">{title}</h1>
        <div className="flex min-w-0 max-w-full flex-1 flex-wrap items-center gap-2">{lead}</div>
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          <AboutButton title={title}>{about}</AboutButton>
        </div>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <h1 className="sr-only">{title}</h1>
      <div className="min-w-0 flex-1">{lead}</div>
      {phoneActions}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <Button variant="outline" size="icon" className="h-11 w-11 shrink-0 rounded-full" aria-label={`${title} options`}>
            <SlidersHorizontal aria-hidden="true" />
          </Button>
        </SheetTrigger>
        <SheetContent side="bottom" className="max-h-[88dvh] space-y-4 overflow-y-auto rounded-t-[22px] p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          <SheetHeader className="text-left">
            <SheetTitle>{title}</SheetTitle>
            <SheetDescription asChild>
              <div className="space-y-2">{about}</div>
            </SheetDescription>
          </SheetHeader>
          {options(() => setOpen(false))}
        </SheetContent>
      </Sheet>
    </div>
  );
}

/** Label on the left, control on the right: one row of the options sheet. */
export function SheetRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-3">
      <span>{label}</span>
      {children}
    </div>
  );
}

/** Fades the right edge of a sideways-scrolling row so it is plain that more follows. */
export const FADE_ROW = "overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden max-sm:pr-6 max-sm:[mask-image:linear-gradient(to_right,black_calc(100%-28px),transparent)]";

/** Closer cells on phones, so a short table fits the screen without scrolling sideways. */
export const PHONE_TABLE = "max-sm:[&_td]:!px-1 max-sm:[&_th]:!px-1 max-sm:[&_td]:!text-[13px] max-sm:[&_th]:whitespace-normal";

/** Smaller gutters and headings on 320 px screens, for a fixed-layout table of four or five columns. */
export const NARROW_TABLE =
  "max-[359px]:[&_th]:!px-0.5 max-[359px]:[&_td]:!px-0.5 max-[359px]:[&_th:first-child]:!pl-3 max-[359px]:[&_td:first-child]:!pl-3 max-[359px]:[&_th:last-child]:!pr-3 max-[359px]:[&_td:last-child]:!pr-3 max-[359px]:[&_th]:!text-[10px] max-[359px]:[&_th]:!tracking-normal";

/** Scrolls a sideways row of tabs so the chosen one is in view, for example after a deep link. */
export function TabRow({ active, children }: { active: string; children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = row.current?.querySelector<HTMLElement>('[data-state="active"]');
    if (row.current && el) row.current.scrollLeft = Math.max(0, el.offsetLeft - (row.current.clientWidth - el.offsetWidth) / 2);
  }, [active]);
  return (
    <div ref={row} className={cn("relative", FADE_ROW)}>
      {children}
    </div>
  );
}

/** A card-shaped stand-in that holds a block's room. */
export function BlockSkeleton({ className, label }: { className?: string; label: string }) {
  return (
    <div className={cn("rounded-tile border border-border bg-card p-4", className)} role="status" aria-busy="true" aria-label={label}>
      <Skeleton className="h-4 w-40" />
      <Skeleton className="mt-4 h-[calc(100%-2rem)] w-full" />
    </div>
  );
}

/**
 * A block below the first screen: its code and chart load only when it comes near. `className`
 * sets the stand-in's height, so nothing on screen moves when the block arrives.
 */
export function LazyBlock({ label, className, children, margin = "240px" }: { label: string; className: string; children: ReactNode; margin?: string }) {
  const wait = <BlockSkeleton className={className} label={`Loading ${label}`} />;
  return (
    <DeferUntilVisible fallback={wait} rootMargin={margin}>
      <InSlices wait={wait}>
        <Suspense fallback={wait}>{children}</Suspense>
      </InSlices>
    </DeferUntilVisible>
  );
}

/** Mounts its children in a transition, so React builds a heavy chart in short slices and taps stay quick. */
function InSlices({ wait, children }: { wait: ReactNode; children: ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => startTransition(() => setReady(true)), []);
  return <>{ready ? children : wait}</>;
}
