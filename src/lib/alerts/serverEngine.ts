/**
 * Client for the proxy's background engine (/api/x/engine/*, server/engine in the Node proxy).
 *
 * The engine keeps alert rules and paper stops/targets working with no tab open: the browser syncs
 * its rules (and the webhook it already has) and its open paper book; the proxy evaluates them every
 * 30 s in session, notifies Telegram / the webhook and keeps a trigger log the browser reads back.
 *
 * The Telegram bot token goes to the proxy once (saveTelegram) and is never stored in this browser,
 * never exported, and never comes back: status() reports only "connected to chat …1234".
 *
 * Availability is explicit: "no-proxy" (no local proxy answering), "not-ported" (the desktop app's
 * native proxy answers 501 ENGINE_NOT_PORTED), "off" (ENGINE=off on the proxy), "forbidden" (not a
 * trusted client) or "ready".
 */
import { useSyncExternalStore } from "react";
import * as proxyClient from "@/lib/api/proxyClient";
import type { AlertRule, ChannelSettings } from "./types";

export type EngineAvailability = "unknown" | "ready" | "no-proxy" | "not-ported" | "off" | "forbidden" | "error";

export interface EngineStatus {
  available: boolean;
  enabled: boolean;
  running: boolean;
  intervalSec: number;
  window: { open: boolean; reason: string; istDate: string };
  lastEvalAt: number | null;
  lastFireAt: number | null;
  lastError: string | null;
  alerts: { syncedAt: number | null; rules: number; evaluated: number; browserOnly: number; browserOpen: boolean };
  paper: { syncedAt: number | null; positions: number; orders: number; pendingFills: number; browserOpen: boolean };
  telegram: { configured: boolean; chat?: string };
  webhook: { configured: boolean; enabled: boolean; host: string | null };
}

export type EngineDelivery = "sent" | "failed" | "off" | "browser" | "pending" | "duplicate" | "rule-cooldown" | "rate-limited";

export interface EngineLogEntry {
  seq: number;
  id: string;
  kind: "alert" | "paper" | "test";
  ruleId: string;
  type?: string;
  symbol: string;
  ts: number;
  title: string;
  message: string;
  tone: "bullish" | "bearish" | "warning" | "info";
  delivery: Partial<Record<"telegram" | "webhook", EngineDelivery>>;
  browserOpen?: boolean;
  error?: string;
}

/** A paper fill the engine recorded while the Paper page was closed. */
export interface ServerFill {
  id: string;
  kind: "sl" | "trail" | "breakeven" | "target" | "time" | "limit";
  /** Entry orders: which stop type filled (absent for plain limits). */
  orderType?: "SL" | "SL-M";
  origin: "server";
  orderId?: string;
  key: string;
  symbol: string;
  expiry: string;
  strike: number;
  type: "CE" | "PE";
  side: "BUY" | "SELL";
  lots: number;
  lotSize: number;
  price: number;
  mark: number;
  quoteSource: string;
  ts: number;
  trigger: number;
}

export interface EngineSyncResult {
  accepted: number;
  evaluated: number;
  browserOnly: string[];
  rejected: Array<{ id: string | null; reason: string }>;
  syncedAt: number;
}

export interface EngineState {
  availability: EngineAvailability;
  reason?: string;
  status: EngineStatus | null;
  lastSync?: EngineSyncResult;
  lastSyncError?: string;
  log: EngineLogEntry[];
}

const DEFAULT_BASE = "http://localhost:4002";

function proxyBase(): string {
  try {
    return proxyClient.PROXY_BASE || DEFAULT_BASE;
  } catch {
    return DEFAULT_BASE;
  }
}

function credHeaders(): Record<string, string> {
  try {
    return proxyClient.dhanHeaders();
  } catch {
    return {};
  }
}

function sampleMode(): boolean {
  try {
    return proxyClient.SAMPLE_DATA_MODE === true;
  } catch {
    return false;
  }
}

/** False while the app's proxy gate is backing off after failures (saves pointless requests). */
export function proxyWorthTrying(): boolean {
  try {
    return proxyClient.shouldTryProxy();
  } catch {
    return true;
  }
}

// ── Store ──

let state: EngineState = { availability: "unknown", status: null, log: [] };
const listeners = new Set<() => void>();

function setState(patch: Partial<EngineState>): void {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

export const engineStore = {
  getState: (): EngineState => state,
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  resetForTests(): void {
    state = { availability: "unknown", status: null, log: [] };
    for (const l of listeners) l();
  },
};

export function useEngineState(): EngineState {
  return useSyncExternalStore(engineStore.subscribe, engineStore.getState, engineStore.getState);
}

// ── Transport ──

/** How an engine answer maps to availability (pure, for tests). */
export function classifyEngineResponse(httpStatus: number | null, body: unknown): { availability: EngineAvailability; reason?: string } {
  const b = (body && typeof body === "object" ? body : {}) as { code?: string; meta?: { reason?: string } };
  const reason = typeof b.meta?.reason === "string" ? b.meta.reason : undefined;
  if (httpStatus === null) return { availability: "no-proxy", reason: "The local proxy is not running." };
  if (httpStatus === 501 || b.code === "ENGINE_NOT_PORTED") return { availability: "not-ported", reason };
  if (httpStatus === 503 && b.code === "ENGINE_OFF") return { availability: "off", reason };
  if (httpStatus === 403) return { availability: "forbidden", reason };
  if (httpStatus === 404) return { availability: "not-ported", reason: "This proxy has no background engine (older version)." };
  if (httpStatus >= 200 && httpStatus < 300) return { availability: "ready" };
  if (httpStatus === 400) return { availability: "ready", reason };
  return { availability: "error", reason: reason ?? `Proxy answered HTTP ${httpStatus}` };
}

interface EngineCall<T> {
  ok: boolean;
  data: T | null;
  availability: EngineAvailability;
  reason?: string;
}

async function call<T>(route: string, init?: { method?: "GET" | "POST"; body?: unknown; keepalive?: boolean }): Promise<EngineCall<T>> {
  if (sampleMode()) return { ok: false, data: null, availability: "no-proxy", reason: "Sample data mode: the proxy is not used." };
  const method = init?.method ?? "GET";
  let res: Response;
  try {
    res = await fetch(`${proxyBase()}/api/x/engine/${route}`, {
      method,
      headers: method === "POST" ? { "Content-Type": "application/json", ...credHeaders() } : undefined,
      body: method === "POST" ? JSON.stringify(init?.body ?? {}) : undefined,
      keepalive: init?.keepalive,
      credentials: "omit",
    });
  } catch {
    const c = classifyEngineResponse(null, null);
    setState({ availability: c.availability, reason: c.reason });
    return { ok: false, data: null, ...c };
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  const c = classifyEngineResponse(res.status, body);
  setState({ availability: c.availability, reason: c.availability === "ready" ? undefined : c.reason });
  const data = res.ok ? ((body as { data?: T } | null)?.data ?? null) : null;
  return { ok: res.ok, data, availability: c.availability, reason: c.reason };
}

// ── Actions ──

export async function refreshEngineStatus(): Promise<EngineStatus | null> {
  const r = await call<EngineStatus>("status");
  if (r.ok && r.data) setState({ status: r.data });
  else if (r.availability !== "ready") setState({ status: null });
  return r.data;
}

/** The rule fields the engine reads (notes stay in the browser). */
export function toServerRules(rules: AlertRule[]): Array<Record<string, unknown>> {
  return rules.map((r) => {
    const out: Record<string, unknown> = { ...r };
    delete out.note;
    return out;
  });
}

/** Push the rule set (and the webhook the user set here) to the engine. */
export async function syncAlertRules(rules: AlertRule[], settings: Pick<ChannelSettings, "webhook" | "webhookUrl">): Promise<EngineSyncResult | null> {
  const r = await call<EngineSyncResult>("alerts", {
    method: "POST",
    body: { rules: toServerRules(rules), channels: { webhook: !!settings.webhook, webhookUrl: settings.webhookUrl ?? "" } },
  });
  if (r.ok && r.data) setState({ lastSync: r.data, lastSyncError: undefined });
  else if (r.availability === "ready") setState({ lastSyncError: r.reason ?? "The proxy refused the rules." });
  return r.data;
}

/** Read the trigger log (newest last). With `since`, only newer entries are appended. */
export async function fetchEngineLog(since = 0, limit = 200): Promise<EngineLogEntry[]> {
  const r = await call<{ entries: EngineLogEntry[]; next: number | null }>(`log?since=${encodeURIComponent(String(since))}&limit=${limit}`);
  if (!r.ok || !r.data) return [];
  const entries = r.data.entries;
  const merged = since > 0 ? [...state.log, ...entries] : entries;
  setState({ log: merged.slice(-200) });
  return entries;
}

export async function setEngineEnabled(enabled: boolean): Promise<EngineStatus | null> {
  const r = await call<EngineStatus>("enable", { method: "POST", body: { enabled } });
  if (r.ok && r.data) setState({ status: r.data });
  return r.data;
}

/** Save the Telegram bot on the proxy. The token is sent once and never kept in this browser. */
export async function saveTelegram(token: string, chatId: string): Promise<{ ok: boolean; error?: string }> {
  const r = await call<EngineStatus>("telegram", { method: "POST", body: { token: token.trim(), chatId: chatId.trim() } });
  if (r.ok && r.data) {
    setState({ status: r.data });
    return { ok: true };
  }
  return { ok: false, error: r.reason ?? "The proxy did not accept the Telegram settings." };
}

export async function clearTelegram(): Promise<boolean> {
  const r = await call<EngineStatus>("telegram", { method: "POST", body: { clear: true } });
  if (r.ok && r.data) setState({ status: r.data });
  return r.ok;
}

export async function sendTelegramTest(): Promise<{ ok: boolean; error?: string }> {
  const r = await call<{ ok: boolean; error?: string }>("telegram/test", { method: "POST", body: {} });
  if (r.ok && r.data) return r.data;
  return { ok: false, error: r.reason ?? "The proxy could not send the test message." };
}

export interface PaperBookPayload {
  active: boolean;
  slippagePct: number;
  positions: unknown[];
  orders: unknown[];
  ackFillIds: string[];
}

/** Sync the open paper book; returns the fills the engine recorded while the page was closed. */
/** A trailing-stop ratchet the engine advanced while the page was closed. */
export interface ServerRatchet {
  key: string;
  netLots: number;
  avgPrice: number;
  peak?: number;
  trailStop?: number;
  trailKind?: "trail" | "breakeven";
}

export async function syncPaperBook(payload: PaperBookPayload, o: { keepalive?: boolean } = {}): Promise<{ ok: boolean; fills: ServerFill[]; ratchets: ServerRatchet[]; availability: EngineAvailability }> {
  const r = await call<{ pendingFills: ServerFill[]; ratchets?: ServerRatchet[] }>("paper", { method: "POST", body: payload, keepalive: o.keepalive });
  return {
    ok: r.ok,
    fills: r.ok && Array.isArray(r.data?.pendingFills) ? r.data.pendingFills : [],
    ratchets: r.ok && Array.isArray(r.data?.ratchets) ? r.data.ratchets : [],
    availability: r.availability,
  };
}

/** One plain sentence for an unavailable engine. */
export function engineUnavailableText(a: EngineAvailability): string | null {
  switch (a) {
    case "no-proxy":
      return "Background alerts need the local proxy. Run the Option Hub proxy on this computer (see Setup), or use the desktop app.";
    case "not-ported":
      return "Background alerts need the desktop/Node proxy. The desktop app's built-in proxy does not run them yet, so alerts and paper stops only work while the app is open.";
    case "off":
      return "The background engine is turned off in this proxy's settings.";
    case "forbidden":
      return "The proxy only lets this computer (or networks it trusts) use the background engine.";
    case "error":
      return "The background engine did not answer correctly. Check the proxy's console.";
    default:
      return null;
  }
}
