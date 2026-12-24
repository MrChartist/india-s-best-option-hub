import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatTimeIST } from "@/lib/options";
import { useAppSample } from "@/lib/marketData/useAppSample";
import { useInBoardWidget, useReportSample } from "@/components/dashboard-builder/context";

import { gexSourceKind, type SourceInfo, type SourceKind } from "./sourceKind";

export type { SourceInfo };

const VARIANT: Record<SourceKind, "bullish" | "warning" | "neutral" | "info"> = {
  Live: "bullish",
  "Closing data": "info",
  Cached: "neutral",
  "Sample data": "warning",
};

/**
 * Visible data-source label: Live / Closing / Cached / Sample data, plus a "Derived" Greeks tag.
 * The page header carries the one source tag (docs/DESIGN.md, "Honesty about data"). A section
 * passes the page's source as `page` and then shows its own tag only when its source differs.
 * On a dashboard board a sample tag is reported to the board's note instead.
 */
export function GexSourceTag({
  info,
  showDerived = true,
  page,
}: {
  info: SourceInfo | null;
  showDerived?: boolean;
  page?: SourceInfo | null;
}) {
  const kind = info ? gexSourceKind(info) : null;
  const toBoard = useInBoardWidget() && kind === "Sample data";
  useReportSample(toBoard);
  // The toolbar already says the whole app shows sample data.
  const appSample = useAppSample() && kind === "Sample data";
  if (!info || !kind) return null;
  if (page && gexSourceKind(page) === kind) return null;
  const { source, asOf, reason } = info;
  const label = kind;
  const variant = VARIANT[kind];
  const when = asOf ? formatTimeIST(asOf) : "";
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {toBoard || appSample ? null : (
        <Tooltip>
          <TooltipTrigger asChild openOnTap>
            <Badge variant={variant} tabIndex={0} aria-label={`${label}${reason ? `: ${reason}` : ""}`}>
              {label}
            </Badge>
          </TooltipTrigger>
          <TooltipContent className="max-w-64 text-body-sm">
            {source === "sample" || source === "none"
              ? `${reason ?? "Live data unavailable"}. Showing a generated sample chain, not market data.`
              : `Source: ${source.toUpperCase()}${when ? ` · as of ${when}` : ""}${reason ? ` · ${reason}` : ""}`}
          </TooltipContent>
        </Tooltip>
      )}
      {showDerived && (
        <Tooltip>
          <TooltipTrigger asChild openOnTap>
            <Badge variant="outline" tabIndex={0}>
              Derived
            </Badge>
          </TooltipTrigger>
          <TooltipContent className="max-w-64 text-body-sm">
            Exposures are computed here from open interest with Black-76 Greeks. They are a model of positioning, not
            reported dealer books.
          </TooltipContent>
        </Tooltip>
      )}
      {when && source !== "sample" && source !== "none" && (
        <span className="font-num text-label text-muted-foreground">{when}</span>
      )}
    </div>
  );
}
