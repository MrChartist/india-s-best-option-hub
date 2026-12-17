/** How many F&O stocks show each OI build-up today, classified with the app-wide classifyBuildup. */
import { useMemo } from "react";
import { BuildupBadge, type BuildupKind } from "@/components/ui/buildup-badge";
import { useDashFno } from "@/components/dashboard/useDashboardData";
import { countBuildups } from "@/lib/dashboards";
import { formatNumberIN, type Buildup } from "@/lib/options";
import { useReportSample } from "../context";
import type { WidgetProps } from "../types";
import { OpenLink, Row, WidgetEmpty, WidgetSkeleton } from "./util";

const KINDS: Array<[Exclude<Buildup, "NEUTRAL">, BuildupKind]> = [
  ["LONG_BUILDUP", "LB"],
  ["SHORT_BUILDUP", "SB"],
  ["SHORT_COVERING", "SC"],
  ["LONG_UNWINDING", "LU"],
];

export default function BuildupWidget(_props: WidgetProps) {
  const q = useDashFno();
  useReportSample(q.isSample);
  const r = useMemo(() => countBuildups(q.data?.allStocks ?? []), [q.data]);
  if (q.isLoading) return <WidgetSkeleton lines={4} />;
  if (r.classified === 0) return <WidgetEmpty text="No build-up data yet" hint="Needs today's price and OI change for F&O stocks." />;
  return (
    <div className="space-y-2">
      <ul aria-label="F&O stocks by build-up">
        {KINDS.map(([b, kind]) => (
          <Row key={b} left={<BuildupBadge kind={kind} />} right={formatNumberIN(r.counts[b])} />
        ))}
      </ul>
      <OpenLink to="/futures">Futures scanner</OpenLink>
    </div>
  );
}
