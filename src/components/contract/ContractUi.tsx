/** Building blocks for the Contract page (panels, stat tiles, provenance badges, empty states). */
import { useId, type ReactNode } from "react";
import { useAppSample } from "@/lib/marketData/useAppSample";
import { Clock, FileSpreadsheet, FlaskConical, Radio, Server, Sigma } from "lucide-react";
import { HelpTip } from "@/components/ui/help-tip";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatTimeIST } from "@/lib/options";
import { cn } from "@/lib/utils";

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
  const headingId = `${useId()}-title`;
  return (
    <Card className={cn("min-w-0 overflow-hidden", className)} role="region" aria-labelledby={headingId}>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 px-4 pb-2 pt-3.5">
        <div className="min-w-[180px] flex-1">
          <h2 id={headingId} className="flex flex-wrap items-center gap-2 font-display text-[16px] font-semibold leading-6 tracking-[-0.01em] [&>svg]:h-4 [&>svg]:w-4 [&>svg]:shrink-0 [&>svg]:text-primary-ink">
            {title}
          </h2>
          {subtitle ? <p className="mt-0.5 text-body-sm text-muted-foreground">{subtitle}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-1.5">{actions}</div> : null}
      </div>
      <div className={cn("px-4 pb-4 pt-1", bodyClassName)}>{children}</div>
    </Card>
  );
}

export { HelpTip };

export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-4 py-6 text-center">
      {icon ? <div className="text-muted-foreground opacity-70">{icon}</div> : null}
      <p className="text-headline">{title}</p>
      {children ? <div className="max-w-md text-body-sm text-muted-foreground">{children}</div> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export type Provenance = "live" | "recorded" | "server" | "sample" | "bhavcopy" | "derived" | "empty";

const PROV: Record<Provenance, { text: string; variant: "bullish" | "neutral" | "info" | "warning"; icon: typeof Radio; note: string }> = {
  live: { text: "Live", variant: "bullish", icon: Radio, note: "Live quotes from the proxy, plus snapshots recorded while the market was open." },
  recorded: { text: "Recorded", variant: "neutral", icon: Clock, note: "Option-chain snapshots recorded in this browser (and backfilled from the proxy's recorder when it runs)." },
  server: { text: "Server recorder", variant: "info", icon: Server, note: "Snapshots recorded by the local proxy's background recorder and copied into this browser." },
  sample: { text: "Sample data", variant: "warning", icon: FlaskConical, note: "Simulated with Black-76 on a sample smile for illustration. Not market data." },
  bhavcopy: { text: "NSE bhavcopy", variant: "info", icon: FileSpreadsheet, note: "End-of-day F&O bhavcopy from NSE archives, via the local proxy." },
  derived: { text: "Derived", variant: "info", icon: Sigma, note: "Computed in the browser from the snapshot price, spot and IV with the shared options maths." },
  empty: { text: "No history", variant: "neutral", icon: Clock, note: "Nothing recorded yet for this contract." },
};

export function ProvenanceBadge({ kind, asOf, reason }: { kind: Provenance; asOf?: number | null; reason?: string }) {
  const appSample = useAppSample();
  if (appSample && kind === "sample") return null;
  const p = PROV[kind];
  const Icon = p.icon;
  return (
    <Tooltip>
      <TooltipTrigger asChild openOnTap>
        <span tabIndex={0} className="inline-flex cursor-default rounded-chip focus-visible:shadow-focus focus-visible:outline-none" data-provenance={kind}>
          <Badge variant={p.variant}>
            <Icon aria-hidden="true" />
            {p.text}
          </Badge>
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-[280px]">
        <p className="font-semibold">{p.text}</p>
        {asOf ? <p className="text-muted-foreground">As of {formatTimeIST(asOf, { seconds: true })}</p> : null}
        <p className="mt-1 text-muted-foreground">{p.note}</p>
        {reason ? <p className="mt-1 text-muted-foreground">{reason}</p> : null}
      </TooltipContent>
    </Tooltip>
  );
}
