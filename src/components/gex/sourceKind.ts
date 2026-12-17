import type { DataSource } from "@/lib/types/market";

export interface SourceInfo {
  source: DataSource | "none";
  isLive: boolean;
  stale?: boolean;
  afterHours?: boolean;
  asOf?: number;
  reason?: string;
}

export type SourceKind = "Live" | "Closing data" | "Cached" | "Sample data";

/** The label a source shows: Live, Closing data, Cached or Sample data. */
export function gexSourceKind(info: SourceInfo): SourceKind {
  if (info.source === "sample" || info.source === "none") return "Sample data";
  if (info.source === "cache" || info.stale) return "Cached";
  if (info.afterHours || !info.isLive) return "Closing data";
  return "Live";
}
