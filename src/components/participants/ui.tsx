/** Small shared building blocks for the participants (FII / DII positioning) views. */
import type { CSSProperties, ReactNode } from "react";
import { useAppSample } from "@/lib/marketData/useAppSample";
import { Database, FlaskConical, Radio } from "lucide-react";
import { HelpTip } from "@/components/ui/help-tip";
import { Badge } from "@/components/ui/badge";
import type { Tone } from "@/components/ui/icon-tile";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { DataMode } from "@/lib/participantsApi";
import { cn } from "@/lib/utils";

export { SectionCard as Panel } from "@/components/analytics/SectionCard";
export { HelpTip };

const MODE_META: Record<DataMode, { label: string; variant: "bullish" | "neutral" | "warning"; note: string }> = {
  live: { label: "NSE", variant: "bullish", note: "From the NSE participant-wise file via the proxy." },
  cache: { label: "Saved copy", variant: "neutral", note: "NSE is unreachable right now. Showing data saved earlier in this browser or by the proxy." },
  sample: { label: "Sample data", variant: "warning", note: "Simulated for illustration. Not market data." },
};

export function SourceBadge({ mode, label, detail }: { mode: DataMode; label?: string; detail?: ReactNode }) {
  const appSample = useAppSample();
  if (appSample && mode === "sample") return null;
  const m = MODE_META[mode];
  const Icon = mode === "sample" ? FlaskConical : mode === "live" ? Radio : Database;
  return (
    <Tooltip>
      <TooltipTrigger asChild openOnTap>
        <span tabIndex={0} className="inline-flex cursor-default rounded-chip focus-visible:shadow-ember focus-visible:outline-none">
          <Badge variant={m.variant}>
            <Icon aria-hidden="true" />
            {label ?? m.label}
          </Badge>
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-[260px] text-body-sm">
        <p>{m.note}</p>
        {detail ? <p className="mt-1 text-muted-foreground">{detail}</p> : null}
      </TooltipContent>
    </Tooltip>
  );
}

export function DerivedBadge({ title = "Derived", note = "Computed in the browser from the NSE participant file." }: { title?: string; note?: string }) {
  return (
    <Badge variant="info" title={note}>
      {title}
    </Badge>
  );
}

export function Stat({ label, value, hint, tone, help, ink = "blue", className }: { label: string; value: ReactNode; hint?: ReactNode; tone?: string; help?: ReactNode; ink?: Tone; className?: string }) {
  return (
    <div className={cn("min-w-0 rounded-[14px] border border-border px-3 py-2 sm:px-3.5 sm:py-2.5", className)} style={{ "--stat-ink": `var(--tone-${ink}-ink)` } as CSSProperties}>
      <div className="flex items-center gap-1">
        <p className="truncate text-[12px] font-medium leading-4 text-[hsl(var(--stat-ink))]">{label}</p>
        {help ? <HelpTip text={help} label={`About ${label}`} /> : null}
      </div>
      <p className={cn("truncate font-num text-[19px] font-semibold leading-7 tracking-[-0.02em] tabular-nums", tone)}>{value}</p>
      {hint ? <p className="truncate text-[12px] leading-4 tabular-nums text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-[14px] border border-dashed border-border px-4 py-8 text-center">
      {icon ? <div className="text-muted-foreground">{icon}</div> : null}
      <p className="text-headline font-semibold">{title}</p>
      {children ? <div className="max-w-md text-body-sm text-muted-foreground">{children}</div> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function PanelSkeleton({ height = 280, label = "Loading" }: { height?: number; label?: string }) {
  return (
    <Card className="rounded-[20px] p-4" role="status" aria-busy="true" aria-label={label}>
      <Skeleton className="mb-3 h-4 w-40" />
      <Skeleton className="w-full" style={{ height }} />
    </Card>
  );
}

export function LegendDot({ color, label, dashed }: { color: string; label: string; dashed?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] leading-5 text-muted-foreground">
      <span aria-hidden="true" className={cn("inline-block h-[2.5px] w-4 rounded-full", dashed && "opacity-70")} style={{ background: color }} />
      {label}
    </span>
  );
}
