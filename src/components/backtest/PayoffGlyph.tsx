import { cn } from "@/lib/utils";

/** Rough payoff outlines at expiry: profit above the line, loss below it. */
const SHAPE: Record<string, { up: string; dn: string }> = {
  "short-strangle": { up: "M9,14L17,5L39,5L47,14", dn: "M2,22L9,14M47,14L54,22" },
  "iron-condor": { up: "M14,14L20,6L36,6L42,14", dn: "M2,21L9,21L14,14M42,14L47,21L54,21" },
  "long-straddle": { up: "M4,4L18,14M38,14L52,4", dn: "M18,14L28,22L38,14" },
  "short-straddle": { up: "M16,14L28,4L40,14", dn: "M6,22L16,14M40,14L50,22" },
  "long-strangle": { up: "M3,5L15,14M41,14L53,5", dn: "M15,14L21,20L35,20L41,14" },
  "iron-butterfly": { up: "M17,14L28,4L39,14", dn: "M2,21L9,21L17,14M39,14L47,21L54,21" },
};

export function PayoffGlyph({ strategy, className }: { strategy: string; className?: string }) {
  const shape = SHAPE[strategy];
  if (!shape) return null;
  return (
    <svg viewBox="0 0 56 26" className={cn("shrink-0", className)} fill="none" strokeWidth={2.25} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="0" x2="56" y1="14" y2="14" className="stroke-border" strokeWidth={1} />
      <path d={shape.up} className="stroke-bullish" />
      <path d={shape.dn} className="stroke-bearish" />
    </svg>
  );
}
