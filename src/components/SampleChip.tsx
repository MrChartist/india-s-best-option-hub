/**
 * Data provenance as a chip in the toolbar row (1024 px and wider). It says the same as the
 * SampleBanner strip that phones and tablets get, on every page and at every scroll position,
 * without spending a second row on it.
 */
import { CloudOff, FlaskConical } from "lucide-react";
import { ConnectLiveHelp } from "@/components/dashboard/ConnectLiveHelp";
import { useBannerState } from "@/lib/marketData/useBannerState";
import { cn } from "@/lib/utils";

export function SampleChip({ className }: { className?: string }) {
  const state = useBannerState();
  if (!state) return null;
  const cached = state.kind === "cached";
  const Icon = cached ? CloudOff : FlaskConical;
  return (
    <div
      role="status"
      data-testid="sample-chip"
      data-kind={state.kind}
      title={[state.message, state.detail].filter(Boolean).join(". ")}
      className={cn(
        "h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-pill px-3 text-[13px] font-medium",
        cached ? "bg-info/10 text-info" : "bg-warning/10 text-warning",
        className,
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
      <span>{state.badge}</span>
      <span className="sr-only">: {state.message}</span>
      {state.showStartProxy ? (
        <ConnectLiveHelp
          align="end"
          trigger={
            <button
              type="button"
              className="-mr-1.5 ml-1 inline-flex h-6 items-center rounded-segment bg-warning/15 px-2 text-[12px] font-medium text-warning transition-colors duration-fast hover:bg-warning/25 focus-visible:shadow-focus focus-visible:outline-none"
            >
              Connect<span className="sr-only"> live data</span>
            </button>
          }
        />
      ) : null}
    </div>
  );
}
