import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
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
  className?: string;
}

const MINUS = "\u2212";
const DASH = "\u2014";
const fmtValue = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt2 = (n: number) => Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "+4.00 (0.32%)" / "−254.85 (1.04%)" in gain/loss colour; zero is muted. */
function QuoteLine({ quote }: { quote: PageHeaderQuote }) {
  const { value, change, changePct, period, label, loading } = quote;
  const hasChange = typeof change === "number" && Number.isFinite(change);
  const hasPct = typeof changePct === "number" && Number.isFinite(changePct);
  const sign = hasChange ? Math.sign(change as number) : hasPct ? Math.sign(changePct as number) : 0;
  const tone = sign > 0 ? "text-bullish" : sign < 0 ? "text-bearish" : "text-muted-foreground";
  const prefix = sign > 0 ? "+" : sign < 0 ? MINUS : "";
  const shown = typeof value === "number" ? (Number.isFinite(value) ? fmtValue(value) : DASH) : value;
  return (
    <div data-page-quote="" className="mt-1.5" aria-busy={loading || undefined}>
      {label ? <p className="text-label text-muted-foreground">{label}</p> : null}
      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        {loading ? (
          <span className="inline-block h-8 w-40 animate-pulse rounded-[8px] bg-foreground/[0.06] motion-reduce:animate-none" aria-label="Loading price" />
        ) : (
          <span data-page-quote-value="" className="font-num text-num-hero tabular-nums text-foreground">
            {shown}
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
  className,
}: PageHeaderProps) {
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
            {Icon && showIcon ? <Icon className="h-5 w-5 shrink-0 text-primary-ink" strokeWidth={1.75} aria-hidden="true" /> : null}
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
