import { cn } from "@/lib/utils";
import { BUILDUP_META, type BuildupKind } from "@/components/ui/buildup-meta";

export type { BuildupKind, BuildupMeta } from "@/components/ui/buildup-meta";

export interface BuildupBadgeProps {
  kind: BuildupKind;
  /** compact: two-letter code with a tooltip; full (default): the full label. */
  variant?: "compact" | "full";
  className?: string;
}

export function BuildupBadge({ kind, variant = "full", className }: BuildupBadgeProps) {
  const meta = BUILDUP_META[kind];
  const compact = variant === "compact";
  return (
    <span
      title={compact ? `${meta.label}. ${meta.hint}` : meta.hint}
      className={cn(
        "inline-flex h-5 shrink-0 items-center whitespace-nowrap rounded-pill border px-2 text-[11px] font-[550] leading-none",
        compact && "min-w-[1.75rem] justify-center tracking-[0.04em]",
        meta.className,
        className,
      )}
    >
      {compact ? (
        <>
          <span aria-hidden="true">{meta.code}</span>
          <span className="sr-only">{`${meta.label}: ${meta.hint}`}</span>
        </>
      ) : (
        meta.label
      )}
    </span>
  );
}

export default BuildupBadge;
