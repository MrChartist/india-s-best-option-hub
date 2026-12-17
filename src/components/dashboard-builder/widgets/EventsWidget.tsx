/** Market events in the next 7, 14 or 30 days, from the same calendar as the Events page. */
import { useMemo } from "react";
import { useEvents } from "@/components/events/useEvents";
import { useNow } from "@/hooks/useNow";
import { formatDateIST, istDateString } from "@/lib/options";
import { cn } from "@/lib/utils";
import { useReportSample } from "../context";
import type { WidgetProps } from "../types";
import { OpenLink, Row, WidgetEmpty, WidgetSkeleton } from "./util";
import { num, str } from "./format";

const DAY = 86_400_000;

export default function EventsWidget({ settings }: WidgetProps) {
  const days = Number(str(settings, "days", "14")) || 14;
  const rows = num(settings, "rows", 6);
  const now = useNow(60 * 60_000);
  const range = useMemo(() => ({ from: istDateString(now), to: istDateString(new Date(now.getTime() + days * DAY)) }), [now, days]);
  const ev = useEvents(range);
  const shown = ev.events.slice(0, rows);
  useReportSample(ev.corporate?.mode === "sample" && shown.some((e) => e.kind === "results" || e.kind === "corporate"));
  if (ev.isLoading && ev.events.length === 0) return <WidgetSkeleton lines={4} />;
  if (shown.length === 0) return <WidgetEmpty text={`Nothing scheduled in the next ${days} days`} action={<OpenLink to="/events">Events calendar</OpenLink>} />;
  return (
    <div className="space-y-2">
      <ul aria-label={`Events in the next ${days} days`}>
        {shown.map((e) => (
          <Row
            key={e.id}
            left={
              <span className="flex min-w-0 items-center gap-2">
                <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", e.impact === "high" ? "bg-warning" : "bg-separator-strong")} aria-hidden="true" />
                <span className="truncate">{e.title}</span>
                {e.impact === "high" ? <span className="sr-only">(high impact)</span> : null}
              </span>
            }
            right={<span className="text-body-sm text-muted-foreground">{formatDateIST(e.date)}{e.time ? ` ${e.time}` : ""}</span>}
          />
        ))}
      </ul>
      <OpenLink to="/events">Events calendar</OpenLink>
    </div>
  );
}
