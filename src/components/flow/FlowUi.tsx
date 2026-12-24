/** Shared building blocks for the flow components. */
import type { ReactNode } from "react";
import { useAppSample } from "@/lib/marketData/useAppSample";
import { Clock, FlaskConical, Radio, Sigma } from "lucide-react";
import { HelpTip } from "@/components/ui/help-tip";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatTimeIST } from "@/lib/options";
import type { FeedMode } from "@/lib/flow";

export { SectionCard as Panel } from "@/components/analytics/SectionCard";
export { HelpTip };

const MODE_TEXT: Record<FeedMode, string> = { live: "Live · derived", recorded: "Recorded", sample: "Sample data" };

export function ModeBadge({
  mode,
  asOf,
  reason,
  symbol,
}: {
  mode: FeedMode;
  asOf?: number;
  reason?: string;
  symbol?: string;
}) {
  const appSample = useAppSample();
  if (appSample && mode === "sample") return null;
  const Icon = mode === "sample" ? FlaskConical : mode === "live" ? Radio : Clock;
  const variant = mode === "sample" ? "warning" : mode === "live" ? "bullish" : "neutral";
  return (
    <Tooltip>
      <TooltipTrigger asChild openOnTap>
        <span
          tabIndex={0}
          className="inline-flex cursor-default rounded-chip focus-visible:shadow-ember focus-visible:outline-none"
        >
          <Badge variant={variant}>
            <Icon aria-hidden="true" />
            {symbol ? `${symbol} · ` : ""}
            {MODE_TEXT[mode]}
          </Badge>
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-[260px] text-body-sm">
        <p className="font-semibold">{MODE_TEXT[mode]}</p>
        {asOf ? <p className="text-muted-foreground">As of {formatTimeIST(asOf, { seconds: true })}</p> : null}
        {mode === "live" ? (
          <p className="mt-1 text-muted-foreground">Built from successive chain polls in this browser.</p>
        ) : null}
        {mode === "recorded" ? (
          <p className="mt-1 text-muted-foreground">
            Market closed or feed delayed. Showing snapshots recorded in this browser.
          </p>
        ) : null}
        {mode === "sample" ? (
          <p className="mt-1 text-muted-foreground">Simulated session for illustration. Not market data.</p>
        ) : null}
        {reason ? <p className="mt-1 text-muted-foreground">{reason}</p> : null}
      </TooltipContent>
    </Tooltip>
  );
}

export function DerivedBadge({ title = "Derived" }: { title?: string }) {
  return (
    <Badge variant="info" title="Computed in the browser from snapshot deltas">
      <Sigma aria-hidden="true" />
      {title}
    </Badge>
  );
}

export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-[14px] border border-dashed border-border px-4 py-8 text-center">
      {icon ? <div className="text-muted-foreground">{icon}</div> : null}
      <p className="text-headline font-semibold">{title}</p>
      {children ? <div className="max-w-md text-body-sm text-muted-foreground">{children}</div> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function PanelSkeleton({ height = 280 }: { height?: number }) {
  return (
    <Card className="rounded-[20px] p-4" role="status" aria-busy="true" aria-label="Loading">
      <Skeleton className="mb-3 h-4 w-40" />
      <Skeleton className="w-full" style={{ height }} />
    </Card>
  );
}
