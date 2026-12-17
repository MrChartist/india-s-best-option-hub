/**
 * One compact strip that names everything the dashboard still cannot show without live data, with
 * a "How to connect live data" sheet. Rendered below the populated sections so the page never leads with gaps.
 */
import { Link } from "react-router-dom";
import { CloudOff } from "lucide-react";
import { ConnectLiveHelp } from "./ConnectLiveHelp";
import type { LiveGap } from "./liveGaps";

export function NeedsLiveStrip({ gaps, onRecovered }: { gaps: readonly LiveGap[]; onRecovered?: () => void }) {
  if (gaps.length === 0) return null;
  return (
    <aside
      aria-label="Needs live data"
      className="flex flex-col gap-2 rounded-tile border border-dashed border-separator-strong bg-card px-3 py-2 text-body-sm sm:flex-row sm:items-center"
    >
      <p className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-1 text-muted-foreground">
        <CloudOff className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
        <span className="font-semibold text-foreground">Needs live data:</span>
        {gaps.map((g, i) => (
          <span key={g.key} className="inline-flex items-center gap-1.5">
            {g.to ? (
              <Link to={g.to} className="rounded-sm underline-offset-2 hover:text-foreground hover:underline focus-visible:shadow-focus focus-visible:outline-none">
                {g.label}
              </Link>
            ) : (
              <span>{g.label}</span>
            )}
            {i < gaps.length - 1 ? <span aria-hidden="true">·</span> : null}
          </span>
        ))}
      </p>
      <ConnectLiveHelp onRecovered={onRecovered} />
    </aside>
  );
}
