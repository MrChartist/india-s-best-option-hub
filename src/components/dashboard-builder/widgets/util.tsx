/** Small building blocks shared by the compact widgets: stats, links, lists and states. */
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export function Stat({ label, value, hint, tone, hero }: { label: string; value: ReactNode; hint?: ReactNode; tone?: string; hero?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-label text-muted-foreground">{label}</dt>
      <dd className={cn("font-num tabular-nums", hero ? "text-num-lg" : "text-lead", tone)}>{value}</dd>
      {hint ? <dd className="truncate text-body-sm text-muted-foreground">{hint}</dd> : null}
    </div>
  );
}

export function OpenLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="inline-flex items-center gap-0.5 rounded-chip text-body-sm text-primary-ink hover:underline focus-visible:shadow-focus focus-visible:outline-none">
      {children}
      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
    </Link>
  );
}

export function WidgetSkeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="space-y-2" aria-busy="true">
      <span className="sr-only">Loading</span>
      {Array.from({ length: lines }, (_, i) => `skeleton-line-${i}`).map((id, i) => (
        <Skeleton key={id} className={cn("h-4", i === 0 ? "w-2/5" : "w-full")} />
      ))}
    </div>
  );
}

/** Empty state with a short reason and an optional next step. */
export function WidgetEmpty({ text, hint, action }: { text: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex min-h-[72px] flex-col items-center justify-center gap-1 text-center">
      <p className="text-body font-medium text-muted-foreground">{text}</p>
      {hint ? <p className="text-body-sm text-muted-foreground">{hint}</p> : null}
      {action}
    </div>
  );
}

/** Two-column list row: label on the left, value on the right. */
export function Row({ left, right, className }: { left: ReactNode; right: ReactNode; className?: string }) {
  return (
    <li className={cn("flex min-h-[36px] items-center justify-between gap-3 py-1.5 [&+&]:hairline-t", className)}>
      <span className="min-w-0 truncate">{left}</span>
      <span className="shrink-0 text-right font-num tabular-nums">{right}</span>
    </li>
  );
}
