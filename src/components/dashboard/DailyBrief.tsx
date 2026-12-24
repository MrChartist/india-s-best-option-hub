/**
 * Daily market brief card: one headline sentence and seven short lines, each linking to the page
 * that explains it. Lines that need live data are left out here and named in the dashboard's
 * "Needs live data" strip instead.
 */
import { Link } from "react-router-dom";
import { ArrowUpRight, CalendarClock, Landmark, Scale, ShieldHalf, Sunrise, Target, Activity, type LucideIcon } from "lucide-react";
import { IconTile, type Tone } from "@/components/ui/icon-tile";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { TONE_TEXT } from "./dashboardModel";
import { DataStatus } from "./DataState";
import type { BriefKey } from "./marketBrief";
import { useMarketBrief } from "./useMarketBrief";
import { useDensityClasses } from "./density";

const SUBJECT: Record<BriefKey, { icon: LucideIcon; tone: Tone }> = {
  gap: { icon: Sunrise, tone: "blue" },
  vix: { icon: Activity, tone: "purple" },
  pcr: { icon: Scale, tone: "indigo" },
  maxPain: { icon: Target, tone: "pink" },
  fii: { icon: Landmark, tone: "teal" },
  walls: { icon: ShieldHalf, tone: "slate" },
  events: { icon: CalendarClock, tone: "orange" },
};

export function DailyBrief() {
  const d = useDensityClasses();
  const b = useMarketBrief();
  const shown = b.items.filter((x) => x.available);

  return (
    <Card className="overflow-hidden">
      <div className={cn("flex flex-wrap items-start gap-2", d.headPad)}>
        <p className="min-w-0 flex-1 text-lead" aria-live="polite">
          {b.isLoading ? "Preparing today's brief…" : b.headline}
        </p>
        {b.anySample ? <DataStatus status="sample" reason="Some lines use the sample snapshot because the proxy is offline." /> : null}
      </div>
      {b.isLoading ? (
        <div className={cn(
            "grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4",
            // The last item widens to close the row, so an odd count never leaves a hole.
            "sm:[&>li:last-child:nth-child(odd)]:col-span-2 xl:[&>li:last-child:nth-child(4n+1)]:col-span-4 xl:[&>li:last-child:nth-child(4n+2)]:col-span-3 xl:[&>li:last-child:nth-child(4n+3)]:col-span-2", d.gap, d.pad, "pt-0")} aria-busy="true">
          <span className="sr-only">Loading the daily brief</span>
          {["sk-a", "sk-b", "sk-c", "sk-d"].map((id) => (
            <Skeleton key={id} className="h-16 w-full rounded-md" />
          ))}
        </div>
      ) : (
        <ul className={cn(
            "grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4",
            // The last item widens to close the row, so an odd count never leaves a hole.
            "sm:[&>li:last-child:nth-child(odd)]:col-span-2 xl:[&>li:last-child:nth-child(4n+1)]:col-span-4 xl:[&>li:last-child:nth-child(4n+2)]:col-span-3 xl:[&>li:last-child:nth-child(4n+3)]:col-span-2", d.gap === "gap-2" ? "gap-1.5" : "gap-2", d.pad, "pt-0")} aria-label="Daily market brief">
          {shown.map((item) => (
            <li key={item.key} className="min-w-0">
              <Link
                to={item.to}
                className="group flex h-full min-w-0 items-start gap-2.5 rounded-md border p-2.5 transition-colors duration-fast hover:border-foreground/30 focus-visible:shadow-focus focus-visible:outline-none sm:p-3"
              >
                <IconTile {...SUBJECT[item.key]} size="sm" className="mt-0.5" />
                {/* Phones: label and value share a line. Wider: the value gets its own. */}
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2 sm:block">
                    <span className="min-w-0 truncate text-label text-muted-foreground sm:block">{item.label}</span>
                    <span className={cn("shrink-0 font-num text-lead font-semibold tabular-nums sm:mt-0.5 sm:block", TONE_TEXT[item.tone] === "text-muted-foreground" ? "text-foreground" : TONE_TEXT[item.tone])}>{item.value}</span>
                  </span>
                  <span className="mt-0.5 block text-body-sm leading-snug text-muted-foreground">{item.detail}</span>
                </span>
                <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground max-sm:hidden" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
