import { afterEach, describe, expect, it, vi } from "vitest";
import { createNotifyGate, maskChat, redact, sendTelegram, sendWebhook, validateTelegram } from "./notify.mjs";

const TOKEN = "123456789:AAH-very_secret_token_value_0123456789xyz";
const CHAT = "-1001234567890";

function mockFetch(impl) {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url, init });
    return impl(url, init);
  };
  f.calls = calls;
  return f;
}
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

afterEach(() => vi.restoreAllMocks());

describe("Telegram sender", () => {
  it("posts sendMessage with the chat id and text", async () => {
    const f = mockFetch(() => json(200, { ok: true, result: {} }));
    const out = await sendTelegram({ token: TOKEN, chatId: CHAT, text: "NIFTY crossed above 25,000" }, f);
    expect(out).toEqual({ ok: true });
    expect(f.calls[0].url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(JSON.parse(f.calls[0].init.body)).toMatchObject({ chat_id: CHAT, text: "NIFTY crossed above 25,000" });
  });

  it("explains API errors without ever exposing the token", async () => {
    const f = mockFetch(() => json(401, { ok: false, description: `Unauthorized for bot${TOKEN}` }));
    const spies = ["log", "error", "warn", "info"].map((k) => vi.spyOn(console, k).mockImplementation(() => undefined));
    const out = await sendTelegram({ token: TOKEN, chatId: CHAT, text: "x" }, f);
    expect(out.ok).toBe(false);
    expect(out.status).toBe(401);
    expect(out.error).toContain("Check the bot token");
    expect(out.error).not.toContain(TOKEN);
    expect(out.error).not.toContain(TOKEN.split(":")[1]);
    for (const s of spies) for (const call of s.mock.calls) expect(JSON.stringify(call)).not.toContain(TOKEN.split(":")[1]);
  });

  it("handles a chat-not-found error with a hint", async () => {
    const out = await sendTelegram({ token: TOKEN, chatId: CHAT, text: "x" }, mockFetch(() => json(400, { ok: false, description: "Bad Request: chat not found" })));
    expect(out).toMatchObject({ ok: false, status: 400 });
    expect(out.error).toMatch(/chat not found.*send \/start/);
  });

  it("handles network failures and non-JSON answers", async () => {
    const boom = mockFetch(() => {
      throw new Error(`connect ECONNREFUSED api.telegram.org/bot${TOKEN}`);
    });
    const a = await sendTelegram({ token: TOKEN, chatId: CHAT, text: "x" }, boom);
    expect(a.ok).toBe(false);
    expect(a.error).not.toContain(TOKEN);
    const b = await sendTelegram({ token: TOKEN, chatId: CHAT, text: "x" }, mockFetch(() => ({ ok: false, status: 502, json: async () => { throw new Error("html"); } })));
    expect(b).toMatchObject({ ok: false, status: 502 });
  });

  it("refuses to send with a malformed token or chat id", async () => {
    const f = mockFetch(() => json(200, { ok: true }));
    expect((await sendTelegram({ token: "nope", chatId: CHAT, text: "x" }, f)).ok).toBe(false);
    expect(f.calls).toHaveLength(0);
    expect(validateTelegram({ token: TOKEN, chatId: "@my_channel" })).toBeNull();
    expect(validateTelegram({ token: TOKEN, chatId: "abc" })).toMatch(/chat id/);
  });

  it("masks and redacts", () => {
    expect(maskChat(CHAT)).toBe("…7890");
    expect(redact(`a ${TOKEN} b`, [TOKEN])).toBe("a *** b");
  });
});

describe("webhook sender", () => {
  const event = { id: "p:1", ruleId: "p", type: "price_level", symbol: "NIFTY", ts: Date.parse("2026-12-17T05:00:00Z"), title: "NIFTY crossed above 25,000", message: "Last 25,010.", tone: "bullish" };

  it("sends Discord webhooks a content message", async () => {
    const f = mockFetch(() => ({ ok: true, status: 204 }));
    expect(await sendWebhook("https://discord.com/api/webhooks/1/abc", event, f)).toEqual({ ok: true });
    expect(JSON.parse(f.calls[0].init.body)).toEqual({ content: "NIFTY crossed above 25,000: Last 25,010. (10:30 IST)" });
  });

  it("sends the browser's JSON payload elsewhere and reports HTTP errors", async () => {
    const f = mockFetch(() => ({ ok: false, status: 500 }));
    const out = await sendWebhook("https://hooks.example.com/x", event, f);
    expect(out).toEqual({ ok: false, error: "Webhook answered HTTP 500." });
    expect(JSON.parse(f.calls[0].init.body)).toMatchObject({ source: "mr-chartist-terminal", origin: "server", ruleId: "p", symbol: "NIFTY" });
    expect((await sendWebhook("http://example.com/x", event, f)).ok).toBe(false);
  });
});

describe("notification gate", () => {
  it("dedupes ids, enforces a per-rule floor and a global cap per minute", () => {
    const g = createNotifyGate({ perMinute: 3, perRuleMs: 60_000 });
    const t = 1_000_000;
    expect(g.admit("a:1", "a", t)).toBe("ok");
    expect(g.admit("a:1", "a", t + 120_000)).toBe("duplicate");
    expect(g.admit("a:2", "a", t + 10_000)).toBe("rule-cooldown");
    expect(g.admit("b:1", "b", t + 1)).toBe("ok");
    expect(g.admit("c:1", "c", t + 2)).toBe("ok");
    expect(g.admit("d:1", "d", t + 3)).toBe("rate-limited");
    expect(g.admit("d:1", "d", t + 61_000)).toBe("ok");
  });
});
