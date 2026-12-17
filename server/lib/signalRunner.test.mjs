import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSimulatedSession } from "./niftySignalCore.mjs";
import { createSignalRunner, validateRunnerWebhookUrl } from "./signalRunner.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function freePort() {
  return new Promise((res, rej) => {
    const s = createServer();
    s.once("error", rej);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => res(port));
    });
  });
}

describe("headless signalRunner core", () => {
  it("validates webhook URLs cleanly", () => {
    expect(validateRunnerWebhookUrl("https://algo.example.com/order").ok).toBe(true);
    expect(validateRunnerWebhookUrl("http://127.0.0.1:5000/order").ok).toBe(true);
    expect(validateRunnerWebhookUrl("http://evil.example.com/order").ok).toBe(false);
    expect(validateRunnerWebhookUrl("javascript:alert(1)").ok).toBe(false);
  });

  it("seeds existing events on start, dispatches only brand-new live fills/exits, and redacts secrets", async () => {
    const sim = buildSimulatedSession("sell-exit", "2026-12-02", "5m");
    const rawCe = sim.candlesByStrike[sim.ceStrike].ce;
    const rawPe = sim.candlesByStrike[sim.peStrike].pe;
    // In sell-exit, BUY happens at index -4 (09:45) and FILL at -3 (09:50). Start on slice(0, -3)
    // so only 09:45 BUY has fired at start(); next tick reveals 09:50 FILL!
    let cutoff = rawCe.length - 3;

    const placeDhanOrder = vi.fn().mockResolvedValue({ orderId: "DH-SRV-101", orderStatus: "TRADED" });
    const postWebhook = vi.fn().mockResolvedValue({ ok: true, status: 200, bodyText: '{"orderId":"WH-SRV-202"}', orderId: "WH-SRV-202" });
    const sendTelegram = vi.fn().mockResolvedValue({ ok: true, messageId: 101 });

    const chainWithTokens = sim.chain.map((r) => ({
      ...r,
      ce: { ...r.ce, securityId: `CE_${r.strikePrice}` },
      pe: { ...r.pe, securityId: `PE_${r.strikePrice}` },
    }));

    const runner = createSignalRunner({
      pollIntervalMs: 60_000,
      nowFn: () => Date.parse("2026-12-02T10:00:00+05:30"),
      fetchIndexCandles: async () => ({ candles: sim.indexCandles, source: "upstox" }),
      fetchOptionChain: async () => ({ chain: chainWithTokens, expiry: "2026-12-10", spotPrice: 24835, source: "upstox" }),
      fetchOptionCandles: async ({ token }) => {
        const [, strikeStr] = token.split("_");
        const strike = Number(strikeStr);
        const side = token.startsWith("CE_") ? "ce" : "pe";
        const full = sim.candlesByStrike[strike]?.[side] ?? (side === "ce" ? rawCe : rawPe);
        return full.slice(0, cutoff);
      },
      fetchVix: async () => sim.vix,
      placeDhanOrder,
      postWebhook,
      sendTelegram,
    });

    const stStart = await runner.start({
      algoConfig: { channel: "dhan-live", lots: 2, executeOn: "fill" },
      bearerToken: "super-secret-bearer",
      telegramCreds: { botToken: "123456789:AAHfakeBotToken_1234567890abcd", chatId: "987654321" },
      brokerCreds: {
        upstox: { accessToken: "secret-upx-tok" },
        dhan: { clientId: "1001", accessToken: "secret-dhan-tok" },
      },
    });

    expect(stStart.enabled).toBe(true);
    expect(stStart.running).toBe(true);
    expect(stStart.credentials.hasUpstoxCreds).toBe(true);
    expect(stStart.credentials.hasDhanCreds).toBe(true);
    expect(stStart.credentials.hasWebhookBearer).toBe(true);
    expect(stStart.credentials.hasTelegramCreds).toBe(true);
    // Secrets never leak in public status payload
    const serialised = JSON.stringify(stStart);
    expect(serialised).not.toContain("secret-upx-tok");
    expect(serialised).not.toContain("secret-dhan-tok");
    expect(serialised).not.toContain("super-secret-bearer");
    expect(serialised).not.toContain("AAHfakeBotToken");
    // Prior events at start() were seeded without placing historical orders
    expect(placeDhanOrder).not.toHaveBeenCalled();

    // Advance candles to include FILL and EXIT -> headless runner dispatches live Dhan orders & Telegram notification
    cutoff = rawCe.length;
    await runner.tick();
    expect(placeDhanOrder).toHaveBeenCalled();
    expect(sendTelegram).toHaveBeenCalledWith(
      expect.objectContaining({
        botToken: "123456789:AAHfakeBotToken_1234567890abcd",
        chatId: "987654321",
        text: expect.stringContaining("NIFTY"),
      }),
    );
    expect(runner.getStatus().logs.some((l) => l.status === "SENT" && l.orderId === "DH-SRV-101")).toBe(true);

    // Repeat tick on same candles must NOT duplicate any order
    const callCountAfterTick = placeDhanOrder.mock.calls.length;
    await runner.tick();
    expect(placeDhanOrder).toHaveBeenCalledTimes(callCountAfterTick);

    // Switch to webhook test API & verify test call hits postWebhook with Bearer token
    runner.updateConfig({ algoConfig: { channel: "webhook", webhookUrl: "https://algo.example.com/hook" } });
    const testRes = await runner.sendTestOrder();
    expect(testRes.status).toBe(200);
    expect(testRes.entry?.status).toBe("SENT");
    expect(testRes.entry?.orderId).toBe("WH-SRV-202");
    expect(postWebhook).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "https://algo.example.com/hook",
        bearerToken: "super-secret-bearer",
      }),
    );

    // Stop clears runtime credentials
    const stopped = runner.stop();
    expect(stopped.running).toBe(false);
    expect(stopped.credentials.hasUpstoxCreds).toBe(false);
    expect(stopped.credentials.hasDhanCreds).toBe(false);
    expect(stopped.credentials.hasWebhookBearer).toBe(false);
  });

  it("dispatches Upstox live orders via placeUpstoxOrder when armed and disables manual test clicks", async () => {
    const sim = buildSimulatedSession("sell-exit", "2026-12-02", "5m");
    const rawCe = sim.candlesByStrike[sim.ceStrike].ce;
    const rawPe = sim.candlesByStrike[sim.peStrike].pe;
    let cutoff = rawCe.length - 3;
    const placeUpstoxOrder = vi.fn().mockResolvedValue({ orderId: "UPX-SRV-99", orderStatus: "UNKNOWN" });
    const chainWithTokens = sim.chain.map((r) => ({
      ...r,
      ce: { ...r.ce, securityId: `NSE_FO|${100000 + r.strikePrice}` },
      pe: { ...r.pe, securityId: `NSE_FO|${200000 + r.strikePrice}` },
    }));

    const runner = createSignalRunner({
      pollIntervalMs: 60_000,
      nowFn: () => Date.parse("2026-12-02T10:00:00+05:30"),
      fetchIndexCandles: async () => ({ candles: sim.indexCandles, source: "upstox" }),
      fetchOptionChain: async () => ({ chain: chainWithTokens, expiry: "2026-12-10", spotPrice: 24835, source: "upstox" }),
      fetchOptionCandles: async ({ token }) => {
        const numeric = Number(token.split("|")[1]);
        const strike = numeric >= 200000 ? numeric - 200000 : numeric - 100000;
        const side = numeric >= 200000 ? "pe" : "ce";
        return (sim.candlesByStrike[strike]?.[side] ?? (side === "ce" ? rawCe : rawPe)).slice(0, cutoff);
      },
      fetchVix: async () => sim.vix,
      placeUpstoxOrder,
    });

    await runner.start({
      algoConfig: { channel: "upstox-live", lots: 1, executeOn: "fill" },
      brokerCreds: { upstox: { accessToken: "upx-live-secret" } },
    });
    expect(placeUpstoxOrder).not.toHaveBeenCalled();

    const testBlocked = await runner.sendTestOrder();
    expect(testBlocked.status).toBe(422);

    cutoff = rawCe.length;
    await runner.tick();
    expect(placeUpstoxOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        upstoxCreds: expect.objectContaining({ accessToken: "upx-live-secret" }),
        order: expect.objectContaining({
          instrumentKey: expect.stringMatching(/^NSE_FO\|/),
          transactionType: "BUY",
          orderType: "MARKET",
        }),
      }),
    );
    expect(placeUpstoxOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        upstoxCreds: expect.objectContaining({ accessToken: "upx-live-secret" }),
        order: expect.objectContaining({
          instrumentKey: expect.stringMatching(/^NSE_FO\|/),
          transactionType: "SELL",
          orderType: "SL",
          orderRole: "SL",
          triggerPrice: expect.any(Number),
        }),
      }),
    );
    expect(placeUpstoxOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        upstoxCreds: expect.objectContaining({ accessToken: "upx-live-secret" }),
        order: expect.objectContaining({
          instrumentKey: expect.stringMatching(/^NSE_FO\|/),
          transactionType: "SELL",
          orderType: "LIMIT",
          orderRole: "TARGET",
          price: expect.any(Number),
        }),
      }),
    );
    expect(runner.getStatus().logs.some((l) => l.status === "SENT" && l.orderId === "UPX-SRV-99")).toBe(true);
    runner.stop();
  });

  it("does not drop initial historical seeding when first tick returns empty candles", async () => {
    const sim = buildSimulatedSession("sell-exit", "2026-12-02", "5m");
    const rawCe = sim.candlesByStrike[sim.ceStrike].ce;
    const rawPe = sim.candlesByStrike[sim.peStrike].pe;
    let ready = false;
    const placeDhanOrder = vi.fn().mockResolvedValue({ orderId: "DH-SHOULD-NOT-FIRE", orderStatus: "TRADED" });
    const chainWithTokens = sim.chain.map((r) => ({
      ...r,
      ce: { ...r.ce, securityId: `CE_${r.strikePrice}` },
      pe: { ...r.pe, securityId: `PE_${r.strikePrice}` },
    }));

    const runner = createSignalRunner({
      pollIntervalMs: 60_000,
      nowFn: () => Date.parse("2026-12-02T10:00:00+05:30"),
      fetchIndexCandles: async () => ({ candles: ready ? sim.indexCandles : [], source: ready ? "upstox" : "none" }),
      fetchOptionChain: async () => ({ chain: ready ? chainWithTokens : [], expiry: "2026-12-10", spotPrice: 24835, source: ready ? "upstox" : "none" }),
      fetchOptionCandles: async ({ token }) => {
        if (!ready) return [];
        const [, strikeStr] = token.split("_");
        const strike = Number(strikeStr);
        const side = token.startsWith("CE_") ? "ce" : "pe";
        return sim.candlesByStrike[strike]?.[side] ?? (side === "ce" ? rawCe : rawPe);
      },
      fetchVix: async () => sim.vix,
      placeDhanOrder,
    });

    await runner.start({
      algoConfig: { channel: "dhan-live", lots: 1, executeOn: "fill" },
      brokerCreds: { dhan: { clientId: "1001", accessToken: "secret-dhan-tok" } },
    });
    expect(placeDhanOrder).not.toHaveBeenCalled();

    ready = true;
    await runner.tick();
    expect(placeDhanOrder).not.toHaveBeenCalled();
    runner.stop();
  });
});

describe("HTTP endpoints /api/signal-runner/* on proxy-server.mjs", () => {
  let proc;
  let base;
  let recordDir;

  beforeAll(async () => {
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    recordDir = mkdtempSync(join(tmpdir(), "proxy-runner-test-"));
    const env = { ...process.env, PROXY_PORT: String(port), PROXY_HOST: "127.0.0.1", RECORD_DIR: recordDir };
    delete env.DHAN_CLIENT_ID;
    delete env.DHAN_ACCESS_TOKEN;
    delete env.UPSTOX_ACCESS_TOKEN;
    delete env.RECORD_SYMBOLS;
    delete env.HEADLESS_ALGO_ENABLED;
    proc = spawn(process.execPath, ["proxy-server.mjs"], { cwd: ROOT, env, stdio: "ignore" });
    for (let i = 0; i < 100; i++) {
      try {
        const r = await fetch(`${base}/health`);
        if (r.ok) return;
      } catch {
        /* waiting for proxy */
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("proxy did not start");
  }, 20000);

  afterAll(() => {
    proc?.kill();
    if (recordDir) rmSync(recordDir, { recursive: true, force: true });
  });

  it("reports signalRunner in /health and supports start, paper test, status, and stop", async () => {
    const health = await (await fetch(`${base}/health`)).json();
    expect(health.signalRunner).toEqual(expect.objectContaining({ enabled: false, running: false }));

    expect((await fetch(`${base}/api/signal-runner/start`)).status).toBe(405);
    expect((await fetch(`${base}/api/signal-runner/status`, { method: "POST", body: "{}" })).status).toBe(405);

    const started = await (
      await fetch(`${base}/api/signal-runner/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          skipInitialTick: true,
          signalConfig: { extendTargetEnable: true },
          algoConfig: { channel: "paper", lots: 2 },
        }),
      })
    ).json();
    expect(started.enabled).toBe(true);
    expect(started.running).toBe(true);
    expect(started.signalConfig.extendTargetEnable).toBe(true);
    expect(started.algoConfig.lots).toBe(2);

    const testOut = await (
      await fetch(`${base}/api/signal-runner/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ algoConfig: { channel: "paper", lots: 2 } }),
      })
    ).json();
    expect(testOut.entry?.status).toBe("PAPER");
    expect(testOut.entry?.orderId).toMatch(/^PAPER-SRV-/);

    const stopped = await (
      await fetch(`${base}/api/signal-runner/stop`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      })
    ).json();
    expect(stopped.enabled).toBe(false);
    expect(stopped.running).toBe(false);
  });

  it("enforces method, credentials, and liveArmed on /api/upstox-proxy?endpoint=place-order while keeping /api/broker-proxy blocked", async () => {
    expect((await fetch(`${base}/api/upstox-proxy?endpoint=place-order`)).status).toBe(405);
    expect(
      (await fetch(`${base}/api/upstox-proxy?endpoint=place-order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ securityId: "NSE_FO|52819", lots: 1, transactionType: "BUY", orderType: "MARKET" }),
      })).status,
    ).toBe(401);

    const upxCreds = Buffer.from(JSON.stringify({ accessToken: "upx-test-token" })).toString("base64");
    const notArmed = await fetch(`${base}/api/upstox-proxy?endpoint=place-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-broker-credentials": upxCreds },
      body: JSON.stringify({
        securityId: "NSE_FO|52819",
        strike: 26000,
        optionType: "PE",
        lots: 1,
        transactionType: "BUY",
        orderType: "MARKET",
        liveArmed: false,
      }),
    });
    expect(notArmed.status).toBe(422);
    expect((await notArmed.json()).code).toBe("NOT_ARMED");

    // Upstox cancel & orders endpoints enforce auth + liveArmed too
    expect((await fetch(`${base}/api/upstox-proxy?endpoint=orders`)).status).toBe(401);
    const cancelNotArmed = await fetch(`${base}/api/upstox-proxy?endpoint=cancel-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-broker-credentials": upxCreds },
      body: JSON.stringify({ orderId: "240001122", liveArmed: false }),
    });
    expect(cancelNotArmed.status).toBe(422);
    expect((await cancelNotArmed.json()).code).toBe("NOT_ARMED");

    // Generic /api/broker-proxy stays blocked on order endpoints
    const blocked = await fetch(`${base}/api/broker-proxy?broker=upstox&endpoint=place-order`, {
      headers: { "x-broker-credentials": upxCreds },
    });
    expect(blocked.status).toBe(403);
    expect((await blocked.json()).code).toBe("ORDER_PATH_BLOCKED");

    // /api/telegram-status and /api/telegram-notify enforce method, credentials, and token/chat validation
    const tgStat = await fetch(`${base}/api/telegram-status`);
    expect(tgStat.status).toBe(200);
    expect((await tgStat.json()).configuredViaEnv).toBe(false);

    expect(
      (
        await fetch(`${base}/api/telegram-notify`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: "hello" }),
        })
      ).status,
    ).toBe(401);

    expect(
      (
        await fetch(`${base}/api/telegram-notify`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ botToken: "bad", chatId: "123", text: "hello" }),
        })
      ).status,
    ).toBe(422);

    // /api/server-creds/save persists Upstox credentials cleanly and /status never leaks secrets
    const saveRes = await fetch(`${base}/api/server-creds/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        upstox: { apiKey: "upx-srv-key-9876", apiSecret: "upx-srv-sec", accessToken: "upx-srv-tok-5555" },
      }),
    });
    expect(saveRes.status).toBe(200);
    const saveBody = await saveRes.json();
    expect(saveBody.status.upstox).toMatchObject({
      configured: true,
      apiKeyMasked: "••••9876",
      hasApiSecret: true,
      hasAccessToken: true,
    });
    expect(JSON.stringify(saveBody)).not.toContain("upx-srv-tok-5555");
    expect(JSON.stringify(saveBody)).not.toContain("upx-srv-sec");

    const statBody = await (await fetch(`${base}/api/server-creds/status`)).json();
    expect(statBody.upstox.configured).toBe(true);

    const clrRes = await fetch(`${base}/api/server-creds/clear`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ section: "upstox" }),
    });
    expect(clrRes.status).toBe(200);
    expect((await clrRes.json()).status.upstox.configured).toBe(false);
  });
});
