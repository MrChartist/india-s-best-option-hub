import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEngine, BROWSER_IDLE_MS } from "./engine.mjs";
import { contractQuote, marketFromChain } from "./market.mjs";
import { handleEngineRoute } from "./routes.mjs";
import { createEngineStore, createTriggerLog } from "./store.mjs";

const OPEN = Date.parse("2026-12-17T05:00:00Z"); // Thursday 10:30 IST
const TOKEN = "123456789:AAH-very_secret_token_value_0123456789xyz";
const leg = (ltp, oi = 1000) => ({ ltp, oi, oiChange: 0, iv: 14, bidPrice: ltp - 0.5, askPrice: ltp + 0.5, securityId: "4242" });

const dirs = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function setup({ holidays = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "engine-"));
  dirs.push(dir);
  const clock = { t: OPEN };
  const spot = { NIFTY: 24990 };
  const ce = { v: 100 };
  const sent = [];
  const fetchImpl = vi.fn(async (url, init) => {
    sent.push({ url: String(url), body: JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  });
  const store = createEngineStore(join(dir, "engine"));
  const make = () =>
    createEngine({
      store,
      log: createTriggerLog(store.logDir, { now: () => clock.t }),
      getChain: async (symbol, expiry) => ({
        symbol, expiry: expiry ?? "2026-12-23", spot: spot[symbol], ts: clock.t, source: "dhan", stale: false,
        chain: [{ strikePrice: 25000, ce: leg(ce.v), pe: leg(90) }],
      }),
      getHolidays: async () => holidays,
      marketFromChain,
      quoteFromChain: contractQuote,
      fetchImpl,
      now: () => clock.t,
    });
  return { dir, clock, spot, ce, sent, fetchImpl, store, engine: make(), make };
}

const RULE = { id: "p", type: "price_level", symbol: "NIFTY", direction: "above", level: 25000, cooldownMin: 0 };

describe("background engine", () => {
  it("fires a crossing to Telegram and the webhook while the browser is closed, and logs it", async () => {
    const { engine, clock, spot, sent } = setup();
    engine.setTelegram({ token: TOKEN, chatId: "-1001234567890" });
    engine.syncAlerts({ rules: [RULE], channels: { webhook: true, webhookUrl: "https://discord.com/api/webhooks/1/abc" }, heartbeat: false });
    expect((await engine.tick()).events).toBe(0);
    clock.t += 30_000;
    spot.NIFTY = 25010;
    const r = await engine.tick();
    expect(r.events).toBe(1);
    expect(sent.map((s) => new URL(s.url).host).sort()).toEqual(["api.telegram.org", "discord.com"]);
    expect(sent.find((s) => s.url.includes("telegram")).body.text).toContain("NIFTY crossed above 25,000");
    const { entries } = await engine.readLog({ since: 0 });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: "alert", ruleId: "p", delivery: { telegram: "sent", webhook: "sent" }, browserOpen: false });
  });

  it("leaves the webhook to an open browser but still sends Telegram", async () => {
    const { engine, clock, spot, sent } = setup();
    engine.setTelegram({ token: TOKEN, chatId: "42" });
    engine.syncAlerts({ rules: [RULE], channels: { webhook: true, webhookUrl: "https://hooks.example.com/a" } });
    await engine.tick();
    clock.t += 30_000;
    spot.NIFTY = 25010;
    await engine.tick();
    expect(sent.map((s) => new URL(s.url).host)).toEqual(["api.telegram.org"]);
    const { entries } = await engine.readLog({});
    expect(entries[0].delivery).toEqual({ telegram: "sent", webhook: "browser" });
    // Once the browser has been quiet for BROWSER_IDLE_MS it counts as closed.
    expect(engine.status().alerts.browserOpen).toBe(true);
    clock.t += BROWSER_IDLE_MS;
    expect(engine.status().alerts.browserOpen).toBe(false);
  });

  it("does nothing outside market hours, on holidays, or when switched off", async () => {
    const a = setup();
    a.engine.syncAlerts({ rules: [RULE] });
    a.clock.t = Date.parse("2026-12-17T11:00:00Z"); // 16:30 IST
    expect(await a.engine.tick()).toMatchObject({ ran: false });
    const b = setup({ holidays: ["2026-12-17"] });
    expect(await b.engine.tick()).toEqual({ ran: false, reason: "idle" }); // nothing to watch: no upstream call
    b.engine.syncAlerts({ rules: [RULE] });
    expect(await b.engine.tick()).toEqual({ ran: false, reason: "Exchange holiday" });
    const c = setup();
    c.engine.setEnabled(false);
    c.engine.stop();
    expect(await c.engine.tick()).toEqual({ ran: false, reason: "off" });
    expect(c.engine.status().enabled).toBe(false);
  });

  it("never returns the token in status, and keeps it only in the 0600 secrets file", () => {
    const { engine, store } = setup();
    const st = engine.setTelegram({ token: TOKEN, chatId: "-1001234567890" });
    expect(st.telegram).toEqual({ configured: true, chat: "…7890" });
    expect(JSON.stringify(engine.status())).not.toContain(TOKEN.split(":")[1]);
    expect(readFileSync(store.secretsFile, "utf8")).toContain(TOKEN);
    expect(() => engine.setTelegram({ token: "bad", chatId: "1" })).toThrow(/bot token/);
    expect(engine.setTelegram({ clear: true }).telegram).toEqual({ configured: false });
  });

  it("fills a paper stop once, only while the Paper page is closed, and survives a restart", async () => {
    const { engine, ce, make } = setup();
    const position = { key: "NIFTY|2026-12-23|25000|CE", symbol: "NIFTY", expiry: "2026-12-23", strike: 25000, type: "CE", netLots: 1, lotSize: 75, avgPrice: 100, sl: 80 };
    engine.syncPaper({ active: true, positions: [position] });
    ce.v = 75;
    expect((await engine.tick()).fills).toBe(0); // the page is open: the browser fills it
    engine.syncPaper({ active: false, positions: [position] });
    const r = await engine.tick();
    expect(r.fills).toBe(1);
    expect(await engine.tick()).toEqual({ ran: false, reason: "idle" }); // the filled position is no longer watched
    // A restarted proxy still holds the pending fill and hands it over.
    const again = make();
    const reply = again.syncPaper({ active: true, positions: [position] });
    expect(reply.pendingFills).toHaveLength(1);
    expect(reply.pendingFills[0]).toMatchObject({ kind: "sl", origin: "server", price: 74.6 });
    const ack = again.syncPaper({ active: true, positions: [], ackFillIds: [reply.pendingFills[0].id] });
    expect(ack.pendingFills).toHaveLength(0);
    const log = await again.readLog({});
    expect(log.entries.map((e) => e.kind)).toEqual(["paper"]);
  });
});

describe("engine routes", () => {
  it("routes, validates and checks methods", async () => {
    const { engine } = setup();
    const p = new URLSearchParams();
    expect((await handleEngineRoute(engine, { method: "GET", route: "status", params: p })).status).toBe(200);
    expect((await handleEngineRoute(engine, { method: "GET", route: "alerts", params: p })).status).toBe(405);
    expect((await handleEngineRoute(engine, { method: "POST", route: "alerts", params: p, body: { rules: "x" } }))).toMatchObject({ status: 400, body: { code: "INVALID" } });
    expect((await handleEngineRoute(engine, { method: "GET", route: "log", params: new URLSearchParams("since=-1") })).status).toBe(400);
    expect((await handleEngineRoute(engine, { method: "GET", route: "nope", params: p })).status).toBe(404);
    expect((await handleEngineRoute(null, { method: "GET", route: "status", params: p })).body.code).toBe("ENGINE_OFF");
    const tg = await handleEngineRoute(engine, { method: "POST", route: "telegram/test", params: p, body: {} });
    expect(tg.body.data).toEqual({ ok: false, error: "Save a bot token and chat id first." });
  });
});
