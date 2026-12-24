import type { Tone } from "@/components/ui/icon-tile";

/** Plain words for an IV rank. Describes where IV sits, never what to trade. */
export function rankReading(rank: number | null): { text: string; tone: Tone } | null {
  if (rank === null || !Number.isFinite(rank)) return null;
  if (rank >= 80) return { text: "Near the top of its year", tone: "pink" };
  if (rank > 50) return { text: "Upper half of its year", tone: "pink" };
  if (rank >= 20) return { text: "Lower half of its year", tone: "teal" };
  return { text: "Near the bottom of its year", tone: "teal" };
}
