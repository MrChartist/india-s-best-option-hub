/** Small shared building blocks for the Positions and Paper Trading pages. */
import { useId, type ReactNode } from "react";
import { FlaskConical, Info, Radio, Clock, PencilLine, Lock } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatTimeIST } from "@/lib/options";
import { cn } from "@/lib/utils";
import { touchHitArea } from "@/components/ui/touch-target";
import type { QuoteSource } from "./helpers";

export function Panel({
  title,
  subtitle,
  actions,
  children,
  className,
  bodyClassName,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  const id = useId();
  return (
    <Card className={cn("min-w-0 overflow-hidden", className)} role="region" aria-labelledby={`${id}-t`}>
      <div className="hairline-b flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
        <div className="min-w-0">
          <div role="heading" aria-level={2} id={`${id}-t`} className="flex flex-wrap items-center gap-2 font-display text-headline text-foreground">
            {title}
          </div>
          {subtitle ? <p className="mt-0.5 text-body-sm text-muted-foreground">{subtitle}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      <div className={cn("p-4", bodyClassName)}>{children}</div>
    </Card>
  );
}

export function HelpTip({ text, label = "What is this?" }: { text: ReactNode; label?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          // Touch screens: an invisible 44 × 44 px hit area around the 16px icon (touch-target.ts).
          className={cn(
            touchHitArea,
            "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-capsule text-muted-foreground-subtle hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none",
          )}
        >
          <Info className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-[300px] leading-relaxed">{text}</TooltipContent>
    </Tooltip>
  );
}

/**
 * A row of Stat cells shown as one macOS group box: cells share a single hairline-bordered
 * container and are divided by 1px gaps, instead of each floating as its own card.
 */
export const STAT_GROUP = "grid gap-px overflow-hidden rounded-tile border border-separator bg-separator shadow-card";

/**
 * First-column cell that stays put while a wide table scrolls sideways. It needs an opaque
 * fill, so it repaints the table's zebra tint on even rows itself.
 */
export const STICKY_CELL = "sticky left-0 z-[1] bg-card [tr:nth-child(even)>&]:bg-[linear-gradient(hsl(var(--zebra)),hsl(var(--zebra)))]";

/** One cell of a STAT_GROUP grid. */
export function Stat({
  label,
  value,
  sub,
  tone,
  help,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  tone?: "bullish" | "bearish" | "warning" | "muted";
  help?: ReactNode;
  className?: string;
}) {
  const toneClass = tone === "bullish" ? "text-bullish" : tone === "bearish" ? "text-bearish" : tone === "warning" ? "text-warning" : tone === "muted" ? "text-muted-foreground" : "text-foreground";
  return (
    // Touch: 14px above the label row so a help icon's 44px hit area is not clipped by the group.
    <div className={cn("min-w-0 bg-card px-3 py-2 [@media(pointer:coarse)]:pt-3.5", className)}>
      <div className="flex items-center gap-1 text-label text-muted-foreground">
        <span className="truncate">{label}</span>
        {help ? <HelpTip text={help} label={`About ${typeof label === "string" ? label : "this metric"}`} /> : null}
      </div>
      <div className={cn("mt-0.5 truncate font-num text-title tabular-nums", toneClass)}>{value}</div>
      {sub ? <div className="mt-0.5 truncate text-body-sm text-muted-foreground">{sub}</div> : null}
    </div>
  );
}

const SOURCE_META: Record<QuoteSource, { label: string; variant: "bullish" | "neutral" | "warning" | "info" | "outline"; icon: typeof Radio; tip: string }> = {
  live: { label: "Live", variant: "bullish", icon: Radio, tip: "Last traded price from the live option chain." },
  delayed: { label: "Delayed", variant: "neutral", icon: Clock, tip: "Closing or last saved chain. Prices are not moving right now." },
  sample: { label: "Sample", variant: "warning", icon: FlaskConical, tip: "Generated sample data. Not a market price." },
  manual: { label: "Manual", variant: "info", icon: PencilLine, tip: "Price typed by you. The live feed will not overwrite it." },
  entry: { label: "Entry", variant: "outline", icon: Clock, tip: "No quote for this contract yet, so the entry price is used." },
  none: { label: "No quote", variant: "outline", icon: Clock, tip: "No quote available." },
  broker: { label: "Broker", variant: "info", icon: Lock, tip: "Price from your broker (Dhan), worked out from its unrealised P&L. Read-only here." },
};

const QUIET_TONE: Record<(typeof SOURCE_META)[QuoteSource]["variant"], string> = {
  bullish: "text-bullish",
  neutral: "text-muted-foreground",
  warning: "text-warning",
  info: "text-info",
  outline: "text-muted-foreground",
};
const SHOW_LABEL = new Set<QuoteSource>(["manual", "entry", "none"]);

export function SourceBadge({ source, asOf, className }: { source: QuoteSource; asOf?: number; className?: string }) {
  const m = SOURCE_META[source];
  const Icon = m.icon;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* Quiet per-quote marker: the page header carries the one data-source tag, so rows only show
            an icon (label for screen readers and in the tooltip). Exceptions a trader acts on (a typed
            price, no quote yet) keep a short muted word. */}
        <span
          tabIndex={0}
          className={cn(
            "inline-flex cursor-default items-center gap-1 rounded-chip text-body-sm focus-visible:shadow-focus focus-visible:outline-none [&_svg]:h-3.5 [&_svg]:w-3.5",
            QUIET_TONE[m.variant],
            className,
          )}
        >
          <Icon aria-hidden="true" />
          <span className={SHOW_LABEL.has(source) ? undefined : "sr-only"}>{m.label}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-[260px]">
        {m.tip}
        {asOf ? ` As of ${formatTimeIST(asOf)}.` : ""}
      </TooltipContent>
    </Tooltip>
  );
}

export function EduNote({ children }: { children?: ReactNode }) {
  return (
    <p className="hairline-t pt-3 text-body-sm text-muted-foreground">
      {children ? <>{children} </> : null}
      Data for education and research. Not investment advice.
    </p>
  );
}

export function EmptyState({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    // Compact: icon beside the text on wider screens, so an empty list costs one short band, not a screen.
    <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-5 text-center sm:flex-row sm:items-start sm:gap-3 sm:py-4 sm:text-left">
      {icon ? <div className="mb-1 text-muted-foreground-subtle sm:mb-0 sm:mt-0.5 [&_svg]:h-7 [&_svg]:w-7 [&_svg]:stroke-[1.5]">{icon}</div> : null}
      <div className="flex min-w-0 flex-col items-center gap-1 sm:items-start">
        <p className="text-lead font-semibold text-foreground">{title}</p>
        {children ? <div className="max-w-xl text-body-sm text-muted-foreground">{children}</div> : null}
      </div>
    </div>
  );
}
