import type { ReactNode } from "react";
import { Info, type LucideIcon } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { LiveNumber } from "@/components/ui/live-number";
import { touchHitArea } from "@/components/ui/touch-target";
import { ROUTE_GROUPS } from "@/lib/routes";
import { cn } from "@/lib/utils";

/** Eyebrows that only repeat the sidebar section; the macOS header leaves them out. */
const SECTION_NAMES = new Set<string>([...ROUTE_GROUPS, "Overview", "Tools", "Contract"]);

/** Price line for the quote-header variant (Contract, Futures and index pages). */
export interface PageHeaderQuote {
  /** Current value. Numbers are formatted en-IN with two decimals; strings are shown as given. */
  value: number | string;
  /** Absolute change against the reference (previous close). Colour follows its sign. */
  change?: number | null;
  /** Percentage change against the reference. */
  changePct?: number | null;
  /** Muted period tag after the change, e.g. "1D". */
  period?: string;
  /** What the number is, when the title does not say (e.g. "NIFTY near-month future"). Shown above it. */
  label?: string;
  /** Hold the line's height with a placeholder while the value loads (no layout jump). */
  loading?: boolean;
}

export interface PageHeaderProps {
  /**
   * Lucide icon for the page. Not drawn by default: titles are text only and the sidebar already
   * shows the icon. Set `showIcon` to draw it before the title.
   */
  icon?: LucideIcon;
  /** Draw `icon` before the title (off by default). */
  showIcon?: boolean;
  /**
   * Small context line above the title. Plain section names ("Markets", "Portfolio") are not
   * shown: the sidebar selection already says where you are. Anything more specific
   * ("Option greeks · Lesson 3") renders as a quiet sentence-case subheadline.
   */
  eyebrow?: string;
  /** Page title in sentence case (acronyms such as OI, PCR and NIFTY stay in caps). Rendered as the page's only <h1>. */
  title: string;
  /** One or two sentences on what the page shows. Capped at max-w-2xl. */
  description?: ReactNode;
  /** Buttons, toggles or selects, right-aligned on wide screens. */
  actions?: ReactNode;
  /** One data-source slot (e.g. a "Sample data" or "Live · 15:29 IST" badge), inline after the title on ≥sm. */
  source?: ReactNode;
  /** Quote-header variant: a 20px title, then the hero number with its change inline. */
  quote?: PageHeaderQuote;
  /**
   * `full` (default) is the descriptive header for reading pages (Learn, Ecosystem, Personalise,
   * settings). `compact` is for workspace pages whose table, chart or builder needs the room: one
   * line with a smaller h1, an ⓘ popover holding the description, the source tag and the actions.
   */
  variant?: "full" | "compact";
  className?: string;
}

const MINUS = "\u2212";
const DASH = "\u2014";
const fmtValue = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt2 = (n: number) => Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "+4.00 (0.32%)" / "−254.85 (1.04%)" in gain/loss colour; zero is muted. */
function QuoteLine({ quote, compact = false }: { quote: PageHeaderQuote; compact?: boolean }) {
  const { value, change, changePct, period, label, loading } = quote;
  const hasChange = typeof change === "number" && Number.isFinite(change);
  const hasPct = typeof changePct === "number" && Number.isFinite(changePct);
  const sign = hasChange ? Math.sign(change as number) : hasPct ? Math.sign(changePct as number) : 0;
  const tone = sign > 0 ? "text-bullish" : sign < 0 ? "text-bearish" : "text-muted-foreground";
  const prefix = sign > 0 ? "+" : sign < 0 ? MINUS : "";
  const shown = typeof value === "number" ? (Number.isFinite(value) ? fmtValue(value) : DASH) : value;
  return (
    <div data-page-quote="" className={compact ? "mt-0.5" : "mt-1.5"} aria-busy={loading || undefined}>
      {label && !compact ? <p className="text-label text-muted-foreground">{label}</p> : null}
      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        {label && compact ? <span className="text-body-sm text-muted-foreground">{label}</span> : null}
        {loading ? (
          <span
            className={cn(
              "inline-block w-40 animate-pulse rounded-[8px] bg-foreground/[0.06] motion-reduce:animate-none",
              compact ? "h-6" : "h-8",
            )}
            aria-label="Loading price"
          />
        ) : (
          <span
            data-page-quote-value=""
            className={cn(
              "font-num tabular-nums text-foreground",
              compact ? "text-[22px] font-[550] leading-7 tracking-[-0.01em]" : "text-num-hero",
            )}
          >
            {typeof value === "number" && Number.isFinite(value) ? <LiveNumber value={value} text={String(shown)} /> : shown}
          </span>
        )}
        {!loading && (hasChange || hasPct) ? (
          <span data-page-quote-change="" className={cn("font-num text-[14px] font-[500] tabular-nums", tone)}>
            {hasChange ? `${prefix}${fmt2(change as number)}` : null}
            {hasChange && hasPct ? " " : null}
            {hasPct ? (hasChange ? `(${fmt2(changePct as number)}%)` : `${prefix}${fmt2(changePct as number)}%`) : null}
          </span>
        ) : null}
        {!loading && period ? <span className="text-[14px] text-muted-foreground">{period}</span> : null}
      </p>
    </div>
  );
}

/** The ⓘ next to a compact title: the page description, on click, tap, Enter or Space. */
function AboutPopover({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`About ${title}`}
          data-page-about=""
          className={cn(
            touchHitArea,
            "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-pill text-muted-foreground transition-colors duration-fast hover:bg-control-track hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none data-[state=open]:bg-control-track data-[state=open]:text-foreground",
          )}
        >
          <Info className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(340px,calc(100vw-24px))] text-body-sm text-muted-foreground" aria-label={`About ${title}`}>
        <div data-page-description="" className="space-y-1.5 [&_p]:m-0">
          {children}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Workspace header: one line holding an 18–20px h1, the ⓘ (description), the source tag and the
 * actions, so the table, chart or builder below starts high on the screen. The toolbar fades the
 * title in once this scrolls away, as with the full header.
 */
function CompactHeader({ title, description, actions, source, quote, className }: PageHeaderProps) {
  return (
    <header
      data-page-header=""
      data-variant="compact"
      className={cn("mb-0 flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 [&+*]:!mt-3", className)}
    >
      <div className="min-w-0 max-w-full flex-[1_1_auto]">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <div className="flex min-w-0 max-w-full items-center gap-1">
            <h1 className="min-w-0 truncate font-display text-[20px] font-[550] leading-7 tracking-[-0.012em] text-foreground max-sm:text-[18px] max-sm:leading-6">
              {title}
            </h1>
            {description ? <AboutPopover title={title}>{description}</AboutPopover> : null}
          </div>
          {source ? (
            <div data-page-source="" className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-body-sm">
              {source}
            </div>
          ) : null}
        </div>
        {quote ? <QuoteLine quote={quote} compact /> : null}
      </div>
      {actions ? (
        // Phones: one row that scrolls sideways to the screen edge, primary action first, so the page
        // itself starts high up.
        <div
          data-page-actions=""
          className="flex min-w-0 max-w-full flex-wrap items-center gap-2 max-sm:-mx-3 max-sm:-my-1.5 max-sm:w-[calc(100%+1.5rem)] max-sm:max-w-none max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:px-3 max-sm:py-1.5 max-sm:[mask-image:linear-gradient(to_right,transparent,black_12px,black_calc(100%-24px),transparent)] max-sm:[scrollbar-width:none] max-sm:[&>*]:shrink-0 max-sm:[&>.bg-primary]:order-first sm:justify-end [@media(pointer:coarse)]:gap-y-3"
        >
          {actions}
        </div>
      ) : null}
    </header>
  );
}

/**
 * The standard page header: a text-only 24px h1 (a 30px large title on phones) with the source badge inline, a 14px muted
 * description, and right-aligned actions that wrap below the title on phones. Sits directly on the
 * page surface (never inside a card). With `quote`, the title drops to 20px and the hero number
 * with its inline change follows it.
 */
export function PageHeader({
  icon: Icon,
  showIcon = false,
  eyebrow,
  title,
  description,
  actions,
  source,
  quote,
  variant = "full",
  className,
}: PageHeaderProps) {
  if (variant === "compact") {
    return <CompactHeader title={title} description={description} actions={actions} source={source} quote={quote} className={className} />;
  }
  const context = eyebrow && !SECTION_NAMES.has(eyebrow) ? eyebrow : null;
  return (
    <header
      data-page-header=""
      className={cn("mb-6 flex min-w-0 flex-col gap-3 sm:flex-row sm:items-end sm:justify-between sm:gap-6", className)}
    >
      <div className="min-w-0 flex-1">
        {context ? <p className="mb-1 text-label text-muted-foreground">{context}</p> : null}
        <div className="flex min-w-0 flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-3">
          <h1
            className={cn(
              "flex min-w-0 items-center gap-2 text-foreground",
              quote
                ? "font-sans text-[20px] font-[550] leading-7"
                : // Phones get an iOS-style large title; the toolbar fades in the small one once it scrolls away.
                  "font-display text-display max-sm:text-[30px] max-sm:leading-[36px] max-sm:tracking-[-0.02em]",
            )}
          >
            {Icon && showIcon ? <Icon className="h-5 w-5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" /> : null}
            <span className="min-w-0 break-words">{title}</span>
          </h1>
          {source ? <div className="flex flex-wrap items-center gap-2 text-body-sm">{source}</div> : null}
        </div>
        {quote ? <QuoteLine quote={quote} /> : null}
        {description ? <div className="mt-1 max-w-2xl text-body text-muted-foreground max-sm:line-clamp-2">{description}</div> : null}
      </div>
      {actions ? (
        <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-2 sm:justify-end [@media(pointer:coarse)]:gap-y-4">{actions}</div>
      ) : null}
    </header>
  );
}
