import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  classifyEngineResponse,
  engineStore,
  engineUnavailableText,
  fetchEngineLog,
  syncAlertRules,
  syncPaperBook,
  toServerRules,
} from "../serverEngine";
import type { AlertRule } from "../types";

const rule: AlertRule = { id: "r1", symbol: "NIFTY", enabled: true, createdAt: 1, cooldownMin: 5, type: "price_level", direction: "above", level: 25000, note: "my private note" };

const res = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

beforeEach(() => engineStore.resetForTests());
afterEach(() => vi.unstubAllGlobals());

describe("engine availability", () => {
  it("classifies proxy answers", () => {
    expect(classifyEngineResponse(null, null).availability).toBe("no-proxy");
    expect(classifyEngineResponse(501, { code: "ENGINE_NOT_PORTED", meta: { reason: "native" } })).toEqual({ availability: "not-ported", reason: "native" });
    expect(classifyEngineResponse(503, { code: "ENGINE_OFF" }).availability).toBe("off");
    expect(classifyEngineResponse(403, {}).availability).toBe("forbidden");
    expect(classifyEngineResponse(404, {}).availability).toBe("not-ported");
    expect(classifyEngineResponse(200, { data: {} }).availability).toBe("ready");
    expect(classifyEngineResponse(400, { meta: { reason: "bad" } })).toEqual({ availability: "ready", reason: "bad" });
    expect(classifyEngineResponse(500, {}).availability).toBe("error");
  });

  it("explains the desktop build plainly", () => {
    expect(engineUnavailableText("not-ported")).toMatch(/desktop\/Node proxy/);
    expect(engineUnavailableText("no-proxy")).toMatch(/Option Hub proxy/);
    for (const a of ["no-proxy", "off", "forbidden"] as const) expect(engineUnavailableText(a)).not.toMatch(/npm run|ENGINE=|PROXY_TRUSTED/);
    expect(engineUnavailableText("ready")).toBeNull();
  });
});

describe("rule sync", () => {
  it("keeps notes in the browser", () => {
    expect(toServerRules([rule])[0]).not.toHaveProperty("note");
  });

  it("posts rules and the webhook, and records the result", async () => {
    const fetchMock = vi.fn(async () => res(200, { data: { accepted: 1, evaluated: 1, browserOnly: [], rejected: [], syncedAt: 5 } }));
    vi.stubGlobal("fetch", fetchMock);
    const out = await syncAlertRules([rule], { webhook: true, webhookUrl: "https://hooks.example.com/x" });
    expect(out?.accepted).toBe(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/api\/x\/engine\/alerts$/);
    expect(init.method).toBe("POST");
    const body = JSON.parse(String(init.body));
    expect(body.channels).toEqual({ webhook: true, webhookUrl: "https://hooks.example.com/x" });
    expect(body.rules[0].note).toBeUndefined();
    expect(engineStore.getState()).toMatchObject({ availability: "ready", lastSync: { syncedAt: 5 } });
  });

  it("marks the engine unavailable when there is no proxy or it is the native build", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    expect(await syncAlertRules([rule], { webhook: false, webhookUrl: "" })).toBeNull();
    expect(engineStore.getState().availability).toBe("no-proxy");
    vi.stubGlobal("fetch", vi.fn(async () => res(501, { code: "ENGINE_NOT_PORTED", meta: { reason: "not ported" } })));
    const paper = await syncPaperBook({ active: true, slippagePct: 0.5, positions: [], orders: [], ackFillIds: [] });
    expect(paper).toEqual({ ok: false, fills: [], ratchets: [], availability: "not-ported" });
    expect(engineStore.getState().availability).toBe("not-ported");
  });

  it("reads the log page and appends newer entries", async () => {
    const entry = (seq: number) => ({ seq, id: `e${seq}`, kind: "alert", ruleId: "r1", symbol: "NIFTY", ts: seq, title: "t", message: "m", tone: "info", delivery: {} });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => res(200, { data: { entries: url.includes("since=0") ? [entry(1), entry(2)] : [entry(3)], next: null } })));
    await fetchEngineLog(0);
    await fetchEngineLog(2);
    expect(engineStore.getState().log.map((e) => e.seq)).toEqual([1, 2, 3]);
  });
});
