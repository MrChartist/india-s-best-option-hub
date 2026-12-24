import { AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The warning every optimised or swept result carries: the numbers were fitted on the same history
 * they are measured on.
 */
export function InSampleNote({ className, sweep = false }: { className?: string; sweep?: boolean }) {
  return (
    <p role="note" className={cn("flex items-start gap-2 px-0.5 text-[13px] leading-[19px] text-muted-foreground", className)}>
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
      <span>
        <span className="font-semibold text-foreground">In-sample only.</span>{" "}
        {sweep
          ? "Every cell was tested on the same history, so the best cell is the one that fitted this period best. Expect it to do worse on new data; prefer a broad area of good cells over a single peak."
          : "These rules were measured on the same history they were chosen on. Nothing here is tested out of sample, so live results are usually worse."}
      </span>
    </p>
  );
}
