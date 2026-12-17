/**
 * Client for the proxy's snapshot recorder settings (GET/POST /api/x/recorder/config, Node proxy,
 * trusted clients only). Settings are saved in the proxy's cache dir; a RECORD_* environment
 * variable still overrides its field, which comes back as `locked` with the variable's name.
 *
 * Availability: "ready", "no-proxy" (nothing answering), "not-ported" (the desktop app's native
 * proxy answers 501), "forbidden" (not a trusted client) or "error".
 */
import * as proxyClient from "@/lib/api/proxyClient";

export type RecorderField = "enabled" | "symbols" | "intervalSec" | "expiries" | "retentionDays";

export interface RecorderSettings {
  enabled: boolean;
  symbols: string[];
  intervalSec: number;
  expiries: number;
  retentionDays: number;
}

export interface RecorderConfigData {
  config: RecorderSettings;
  locked: Record<RecorderField, boolean>;
  lockedBy: Partial<Record<RecorderField, string>>;
  saved: boolean;
  savedAt: number | null;
  running: boolean;
  lastWriteAt: number | null;
  lastError: string | null;
  limits: { symbols: { max: number }; intervalSec: { min: number; max: number }; expiries: { min: number; max: number }; retentionDays: { min: number; max: number } };
  disk: { bytes: number; files: number; symbols: Array<{ symbol: string; bytes: number; files: number; from: string; to: string }> };
  ivHistory: { enabled: boolean; symbols: number; since: string | null; until: string | null; retentionDays: number; minDaysForRank: number; perSymbol: Array<{ symbol: string; days: number; from: string; to: string }> };
}

export type RecorderAvailability = "ready" | "no-proxy" | "not-ported" | "forbidden" | "error";

export interface RecorderConfigResult {
  availability: RecorderAvailability;
  data: RecorderConfigData | null;
  reason?: string;
  code?: string;
}

const PATH = "/api/x/recorder/config";

function base(): string {
  try {
    return proxyClient.PROXY_BASE || "http://localhost:4002";
  } catch {
    return "http://localhost:4002";
  }
}

async function call(init?: RequestInit): Promise<RecorderConfigResult> {
  let res: Response;
  try {
    res = await fetch(`${base()}${PATH}`, { ...init, headers: { Accept: "application/json", ...(init?.headers ?? {}) }, signal: init?.signal ?? AbortSignal.timeout(10_000) });
  } catch {
    return { availability: "no-proxy", data: null, reason: "The local proxy is not running. Run the Option Hub proxy on this computer (see Setup)." };
  }
  let body: { data?: RecorderConfigData | null; code?: string; meta?: { reason?: string } } | null = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  const reason = body?.meta?.reason;
  if (res.ok && body?.data) return { availability: "ready", data: body.data };
  if (res.status === 501) return { availability: "not-ported", data: null, reason, code: body?.code };
  if (res.status === 403) return { availability: "forbidden", data: null, reason, code: body?.code };
  return { availability: "error", data: null, reason: reason ?? `Proxy answered ${res.status}`, code: body?.code };
}

export function fetchRecorderConfig(signal?: AbortSignal): Promise<RecorderConfigResult> {
  return call(signal ? { signal } : undefined);
}

/** Save a partial update. Locked fields must not be sent (the proxy answers 409 LOCKED). */
export function saveRecorderConfig(patch: Partial<RecorderSettings>): Promise<RecorderConfigResult> {
  return call({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
}

/** Drop the fields an environment variable locks, so a save never fights the override. */
export function unlockedPatch(patch: Partial<RecorderSettings>, locked: Partial<Record<RecorderField, boolean>>): Partial<RecorderSettings> {
  const out: Partial<RecorderSettings> = {};
  for (const [k, v] of Object.entries(patch) as Array<[RecorderField, unknown]>) {
    if (!locked[k]) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

/** "NIFTY, banknifty;SENSEX" → ["NIFTY", "BANKNIFTY", "SENSEX"] (deduplicated, invalid dropped). */
export function parseSymbolList(text: string): { symbols: string[]; invalid: string[] } {
  const parts = text.split(/[\s,;]+/).map((s) => s.trim().toUpperCase()).filter(Boolean);
  const symbols: string[] = [];
  const invalid: string[] = [];
  for (const p of parts) {
    if (!/^[A-Z0-9&-]{1,20}$/.test(p)) invalid.push(p);
    else if (!symbols.includes(p)) symbols.push(p);
  }
  return { symbols, invalid };
}

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${i === 0 ? v : v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}
