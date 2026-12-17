/** Settings readers and number helpers for the compact widgets. */
import type { WidgetSettings } from "@/lib/dashboards";
import { DASH, formatPct } from "@/lib/options";

export const str = (s: WidgetSettings, key: string, fallback = ""): string => (typeof s[key] === "string" ? (s[key] as string) : fallback);
export const num = (s: WidgetSettings, key: string, fallback: number): number => (typeof s[key] === "number" && Number.isFinite(s[key]) ? (s[key] as number) : fallback);
export const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Gain/loss text colour through the tokens; zero and missing stay muted. */
export function toneOf(v: number | null | undefined): string {
  if (!fin(v) || v === 0) return "text-muted-foreground";
  return v > 0 ? "text-bullish" : "text-bearish";
}

export function signedPct(v: number | null | undefined): string {
  return fin(v) ? formatPct(v, { signed: true }) : DASH;
}
