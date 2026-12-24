import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useInRouterContext } from "react-router-dom";
import { ArrowRight, ChevronRight, Info } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatMetricValue, getMetric } from "@/content/learn/metrics";
import type { MetricInfo } from "@/content/learn/types";
import { cn } from "@/lib/utils";
import { touchHitArea } from "@/components/ui/touch-target";

/** Look up a metric explainer by key or alias ("ivr", "IV Rank", "call-wall"). */
// eslint-disable-next-line react-refresh/only-export-components
export function useMetric(metric: string): MetricInfo | undefined {
  return useMemo(() => getMetric(metric), [metric]);
}

function LearnMoreLink({ to, children }: { to: string; children: ReactNode }) {
  const inRouter = useInRouterContext();
  const cls =
    "inline-flex min-h-8 items-center gap-1 rounded-chip text-[14px] font-semibold [@media(pointer:coarse)]:min-h-11 text-primary-ink underline-offset-4 hover:underline focus-visible:shadow-focus focus-visible:outline-none";
  if (inRouter) {
    return (
      <Link to={to} className={cls}>
        {children}
      </Link>
    );
  }
  return (
    <a href={to} className={cls}>
      {children}
    </a>
  );
}

export interface MetricHelpProps {
  /** Metric key from src/content/learn/metrics.ts, e.g. "ivr", "maxPain", "callWall". */
  metric: string;
  /** Optional live value from the host page, shown as "Now: …" and formatted by the metric's unit. */
  value?: number | string;
  className?: string;
  /** Optional label rendered before the info icon. */
  children?: ReactNode;
}

/**
 * Inline explainer for a metric: an info button that opens a card (hover, press or tap)
 * in plain words, with the formula, how to read it, an Indian example and a link to the lesson.
 */
export default function MetricHelp({ metric, value, className, children }: MetricHelpProps): JSX.Element {
  const info = useMetric(metric);
  const [open, setOpen] = useState(false);
  // Mouse: opens on hover, with a short grace period to move into the card. Touch and keyboard: opens on press.
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const hover = (next: boolean) => ({ pointerType }: { pointerType: string }) => {
    if (pointerType !== "mouse") return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(next), next ? 150 : 120);
  };
  const live = formatMetricValue(metric, value);

  if (!info) return <>{children ?? null}</>;

  return (
    <span className={cn("inline-flex items-center gap-1 align-middle", className)}>
      {children}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`What is ${info.title}?`}
            onPointerEnter={hover(true)}
            onPointerLeave={hover(false)}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              window.clearTimeout(timer.current);
              setOpen((o) => !o);
            }}
            // Touch screens: an invisible 44 × 44 px hit area around the 16px icon (touch-target.ts).
            className={cn(touchHitArea, "inline-grid h-4 w-4 shrink-0 place-items-center rounded-capsule text-muted-foreground transition-colors duration-fast hover:text-primary-ink focus-visible:text-primary-ink focus-visible:shadow-focus focus-visible:outline-none")}
          >
            <Info className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          side="top"
          align="start"
          aria-label={info.title}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onPointerEnter={hover(true)}
          onPointerLeave={hover(false)}
          onClick={(e) => e.stopPropagation()}
          className="w-[340px] space-y-2.5 p-4 text-left font-sans text-[14px] font-normal normal-case leading-5 tracking-normal text-foreground"
        >
          <div className="flex items-start justify-between gap-3">
            <p className="text-[17px] font-semibold leading-6">{info.title}</p>
            {live !== undefined ? <span className="shrink-0 font-num text-[17px] font-semibold leading-6 tabular-nums text-primary-ink">{live}</span> : null}
          </div>
          <p className="text-[15px] leading-[21px]">{info.oneLiner}</p>
          <p className="text-muted-foreground">{info.howToRead}</p>
          {info.pitfalls[0] ? (
            <p>
              <span className="font-semibold text-warning">Watch out: </span>
              {info.pitfalls[0]}
            </p>
          ) : null}
          <details className="group border-t border-border pt-1">
            <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1 rounded-[8px] font-semibold focus-visible:shadow-focus focus-visible:outline-none [&::-webkit-details-marker]:hidden [@media(pointer:coarse)]:min-h-11">
              Example and formula
              <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform duration-fast group-open:rotate-90" aria-hidden="true" />
            </summary>
            <p className="pb-2">{info.indiaExample}</p>
            <p className="rounded-[10px] border border-border px-2.5 py-2 font-mono text-[13px]">{info.formula}</p>
          </details>
          <div className="flex min-h-9 items-center justify-between gap-2 border-t border-border pt-2 [@media(pointer:coarse)]:min-h-11">
            <span className="text-[12px] text-muted-foreground">Learn with NISMExams.com</span>
            <LearnMoreLink to={`/learn/${info.lessonSlug}`}>
              Learn more <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </LearnMoreLink>
          </div>
        </PopoverContent>
      </Popover>
    </span>
  );
}
