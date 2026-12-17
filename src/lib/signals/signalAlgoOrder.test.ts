import { afterEach, describe, expect, it, vi } from "vitest";
import type { IntradayTradeEvent } from "./niftySignalEngine";

vi.mock("@/lib/brokerConfig", () => ({
  getActiveBroker: vi.fn(),
  getSavedBrokers: vi.fn(() => []),
  getServerCredsStatus: vi.fn(() => ({
    upstox: { configured: false, apiKeyMasked: "", hasApiSecret: false, hasAccessToken: false },
    dhan: { configured: false, clientIdMasked: "", hasAccessToken: false },
    telegram: { configured: false, chatIdMasked: "" },
  })),
  hasConfiguredCredentials: vi.fn((creds: { brokerId?: string; values?: Record<string, string> } | null | undefined) => {
    if (!creds?.values) return false;
    if (creds.brokerId === "dhan") return Boolean(creds.values.clientId && creds.values.accessToken);
    if (creds.brokerId === "upstox") return Boolean(creds.values.accessToken);
    return Object.values(creds.values).some((v) => typeof v === "string" && v.trim().length > 0);
  }),
  isLiveTradingEnabled: vi.fn(),
}));

vi.mock("@/lib/liveArm", () => ({
  armLive: vi.fn(),
  tokenSessionId: vi.fn(() => "arm-sess-1"),
}));

vi.mock("@/lib/dhanOrderApi", () => ({
  placeOrder: vi.fn(),
  cancelOrder: vi.fn(),
  fetchOrders: vi.fn(),
}));

import { getActiveBroker, getSavedBrokers } from "@/lib/brokerConfig";
import { placeOrder } from "@/lib/dhanOrderApi";
import { armLive } from "@/lib/liveArm";
import {
  buildAlgoOrderPayload,
  buildProtectiveExitPayloads,
  DEFAULT_ALGO_ORDER_CONFIG,
  dispatchAlgoOrder,
  getBrokerConnectionStatus,
  loadAlgoOrderConfig,
  saveAlgoOrderConfig,
  shouldDispatchSignalEvent,
  type AlgoOrderConfig,
} from "./signalAlgoOrder";

const FILL_EVENT: IntradayTradeEvent = {
  id: "CE-FILL-1764647400",
  time: 1764647400,
  timeIst: "09:30",
  side: "CE",
  action: "FILL",
  eventType: "FILL",
  positionDirection: "LONG",
  triggeredBy: "CE",
  strike: 24800,
  price: 152.5,
  initialSl: 138,
  target: 185,
  tsl: 138,
  reason: "Filled at OPEN",
};

const EXIT_EVENT: IntradayTradeEvent = {
  id: "CE-TG-1764648000",
  time: 1764648000,
  timeIst: "09:40",
  side: "CE",
  action: "SELL",
  eventType: "EXIT",
  positionDirection: "LONG",
  triggeredBy: "CE",
  exitType: "TG",
  strike: 24800,
  price: 185,
  pnlPoints: 32.5,
  pnlPct: 21.31,
  reason: "Target hit",
};

describe("signalAlgoOrder", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("always starts disabled on reload even if preferences were saved while enabled", () => {
    const enabledCfg: AlgoOrderConfig = {
      ...DEFAULT_ALGO_ORDER_CONFIG,
      enabled: true,
      lots: 3,
      channel: "webhook",
      webhookUrl: "https://example.com/hook",
    };
    saveAlgoOrderConfig(enabledCfg);
    const loaded = loadAlgoOrderConfig();
    expect(loaded.enabled).toBe(false);
    expect(loaded.lots).toBe(3);
    expect(loaded.channel).toBe("webhook");
    expect(loaded.webhookUrl).toBe("https://example.com/hook");
  });

  it("filters events by enabled state, trigger timing, exitOnClose, and CALL/PUT toggles", () => {
    expect(shouldDispatchSignalEvent(FILL_EVENT, DEFAULT_ALGO_ORDER_CONFIG)).toBe(false);

    const enabledFill: AlgoOrderConfig = { ...DEFAULT_ALGO_ORDER_CONFIG, enabled: true, executeOn: "fill" };
    expect(shouldDispatchSignalEvent(FILL_EVENT, enabledFill)).toBe(true);
    expect(shouldDispatchSignalEvent(EXIT_EVENT, enabledFill)).toBe(true);
    expect(
      shouldDispatchSignalEvent({ ...FILL_EVENT, eventType: "SIGNAL", action: "BUY" }, enabledFill),
    ).toBe(false);

    expect(
      shouldDispatchSignalEvent(FILL_EVENT, { ...enabledFill, allowCalls: false }),
    ).toBe(false);
    expect(
      shouldDispatchSignalEvent(EXIT_EVENT, { ...enabledFill, exitOnClose: false }),
    ).toBe(false);
  });

  it("builds BUY/SELL payloads correctly for both Option Buy and Option Sell modes", () => {
    const buyPayload = buildAlgoOrderPayload({
      event: FILL_EVENT,
      expiry: "2026-12-10",
      tradeMode: "buy",
      algoConfig: { ...DEFAULT_ALGO_ORDER_CONFIG, enabled: true, lots: 2 },
      securityId: "51440",
      quoteLtp: 154.25,
    });
    expect(buyPayload.transactionType).toBe("BUY");
    expect(buyPayload.lots).toBe(2);
    expect(buyPayload.price).toBe(154.25);
    expect(buyPayload.securityId).toBe("51440");

    const sellEntryPayload = buildAlgoOrderPayload({
      event: { ...FILL_EVENT, side: "PE", positionDirection: "SHORT", triggeredBy: "CE" },
      expiry: "2026-12-10",
      tradeMode: "sell",
      algoConfig: { ...DEFAULT_ALGO_ORDER_CONFIG, enabled: true, lots: 1 },
    });
    expect(sellEntryPayload.transactionType).toBe("SELL");

    const shortExitPayload = buildAlgoOrderPayload({
      event: { ...EXIT_EVENT, side: "PE", action: "BUY", positionDirection: "SHORT", triggeredBy: "CE" },
      expiry: "2026-12-10",
      tradeMode: "sell",
      algoConfig: { ...DEFAULT_ALGO_ORDER_CONFIG, enabled: true, lots: 1 },
    });
    expect(shortExitPayload.transactionType).toBe("BUY");
  });

  it("uses target/SL levels on EXIT instead of entry quoteLtp and builds protective Target & SL SELL orders on entry", () => {
    const cfg: AlgoOrderConfig = { ...DEFAULT_ALGO_ORDER_CONFIG, enabled: true, orderType: "LIMIT" };
    const entryPayload = buildAlgoOrderPayload({
      event: FILL_EVENT,
      expiry: "2026-12-10",
      tradeMode: "buy",
      algoConfig: cfg,
      securityId: "NSE_FO|51440",
      quoteLtp: 152.5,
    });
    expect(entryPayload.transactionType).toBe("BUY");
    expect(entryPayload.price).toBe(152.5);

    // Even if stale quoteLtp === 152.5 (same as BUY), TG EXIT must use target (185) and SL EXIT must use initialSl (138)
    const tgExitPayload = buildAlgoOrderPayload({
      event: { ...EXIT_EVENT, target: 185 },
      expiry: "2026-12-10",
      tradeMode: "buy",
      algoConfig: cfg,
      securityId: "NSE_FO|51440",
      quoteLtp: 152.5,
    });
    expect(tgExitPayload.orderType).toBe("LIMIT");
    expect(tgExitPayload.price).toBe(185);
    expect(tgExitPayload.orderRole).toBe("TARGET");

    const slExitPayload = buildAlgoOrderPayload({
      event: { ...EXIT_EVENT, exitType: "SL", price: 138, initialSl: 138 },
      expiry: "2026-12-10",
      tradeMode: "buy",
      algoConfig: cfg,
      securityId: "NSE_FO|51440",
      quoteLtp: 152.5,
    });
    expect(slExitPayload.orderType).toBe("SL");
    expect(slExitPayload.triggerPrice).toBe(138);
    expect(slExitPayload.price).toBeLessThan(138);
    expect(slExitPayload.orderRole).toBe("SL");

    const bracket = buildProtectiveExitPayloads(entryPayload, "target-and-sl");
    expect(bracket).toHaveLength(2);
    expect(bracket[0]).toMatchObject({
      transactionType: "SELL",
      orderType: "SL",
      orderRole: "SL",
      triggerPrice: 138,
    });
    expect(bracket[1]).toMatchObject({
      transactionType: "SELL",
      orderType: "LIMIT",
      orderRole: "TARGET",
      price: 185,
    });
    expect(buildProtectiveExitPayloads(entryPayload, "sl-only")).toHaveLength(1);
    expect(buildProtectiveExitPayloads(entryPayload, "on-signal")).toHaveLength(0);
  });

  it("blocks auto-dispatch when disabled or in Replay / Historical mode", async () => {
    const payload = buildAlgoOrderPayload({
      event: FILL_EVENT,
      expiry: "2026-12-10",
      tradeMode: "buy",
      algoConfig: { ...DEFAULT_ALGO_ORDER_CONFIG, enabled: true },
    });

    const disabledRes = await dispatchAlgoOrder({
      payload,
      algoConfig: { ...DEFAULT_ALGO_ORDER_CONFIG, enabled: false },
      isLiveMode: true,
      isReplaying: false,
      isHistoricalDate: false,
    });
    expect(disabledRes.status).toBe("BLOCKED");

    const replayRes = await dispatchAlgoOrder({
      payload,
      algoConfig: { ...DEFAULT_ALGO_ORDER_CONFIG, enabled: true },
      isLiveMode: false,
      isReplaying: true,
      isHistoricalDate: false,
    });
    expect(replayRes.status).toBe("BLOCKED");
  });

  it("dispatches Paper, Webhook, and Dhan Live orders through sanctioned gates", async () => {
    const baseCfg: AlgoOrderConfig = { ...DEFAULT_ALGO_ORDER_CONFIG, enabled: true };
    const payload = buildAlgoOrderPayload({
      event: FILL_EVENT,
      expiry: "2026-12-10",
      tradeMode: "buy",
      algoConfig: baseCfg,
      securityId: "51440",
    });

    // 1. Paper channel
    const paperRes = await dispatchAlgoOrder({
      payload,
      algoConfig: baseCfg,
      isLiveMode: true,
      isReplaying: false,
      isHistoricalDate: false,
    });
    expect(paperRes.status).toBe("PAPER");
    expect(paperRes.orderId).toMatch(/^PAPER-/);

    // 2. Webhook channel
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ orderId: "WH-991" }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const webhookRes = await dispatchAlgoOrder({
      payload,
      algoConfig: { ...baseCfg, channel: "webhook", webhookUrl: "https://algo.example.com/order" },
      bearerToken: "tok-123",
      isLiveMode: true,
      isReplaying: false,
      isHistoricalDate: false,
    });
    expect(webhookRes.status).toBe("SENT");
    expect(webhookRes.orderId).toBe("WH-991");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 3. Dhan Live blocked if Live Trading gate is OFF
    vi.mocked(getActiveBroker).mockReturnValue({ brokerId: "dhan", values: {}, addedAt: "", isActive: true });
    vi.mocked(armLive).mockReturnValue({
      token: null,
      reason: "LIVE_TRADING_OFF",
      message: "Live Trading is off — enable Live Trading first.",
    });
    const dhanBlocked = await dispatchAlgoOrder({
      payload,
      algoConfig: { ...baseCfg, channel: "dhan-live" },
      isLiveMode: true,
      isReplaying: false,
      isHistoricalDate: false,
    });
    expect(dhanBlocked.status).toBe("BLOCKED");
    expect(placeOrder).not.toHaveBeenCalled();

    // 4. Dhan Live succeeds when armed and securityId is present
    const fakeToken = {} as NonNullable<ReturnType<typeof armLive>["token"]>;
    vi.mocked(armLive).mockReturnValue({ token: fakeToken, reason: null, message: null });
    vi.mocked(placeOrder).mockResolvedValue({ orderId: "DH-777", orderStatus: "TRADED" });
    const dhanSent = await dispatchAlgoOrder({
      payload,
      algoConfig: { ...baseCfg, channel: "dhan-live" },
      isLiveMode: true,
      isReplaying: false,
      isHistoricalDate: false,
    });
    expect(dhanSent.status).toBe("SENT");
    expect(dhanSent.orderId).toBe("DH-777");
    expect(placeOrder).toHaveBeenCalledTimes(1);
  });

  it("supports Upstox Connection and Zerodha Trade API channels with connection checks and proxy gate handling", async () => {
    const baseCfg: AlgoOrderConfig = { ...DEFAULT_ALGO_ORDER_CONFIG, enabled: true };
    const payload = buildAlgoOrderPayload({
      event: FILL_EVENT,
      expiry: "2026-12-10",
      tradeMode: "buy",
      algoConfig: baseCfg,
      securityId: "51440",
    });

    // 1. Blocked when Upstox or Zerodha credentials are not saved
    vi.mocked(getActiveBroker).mockReturnValue({ brokerId: "dhan", values: {}, addedAt: "", isActive: true });
    vi.mocked(getSavedBrokers).mockReturnValue([]);
    expect(getBrokerConnectionStatus("upstox").configured).toBe(false);

    const upstoxUnconfigured = await dispatchAlgoOrder({
      payload,
      algoConfig: { ...baseCfg, channel: "upstox-live" },
      isLiveMode: true,
      isReplaying: false,
      isHistoricalDate: false,
    });
    expect(upstoxUnconfigured.status).toBe("BLOCKED");
    expect(upstoxUnconfigured.message).toMatch(/Upstox Connection is not configured/i);

    // 2. Zerodha requires both apiKey & accessToken
    vi.mocked(getSavedBrokers).mockReturnValue([
      { brokerId: "upstox", values: { accessToken: "upx-tok-1" }, addedAt: "2026-12-10", isActive: true },
      { brokerId: "zerodha", values: { apiKey: "kite-key" }, addedAt: "2026-12-10", isActive: false },
    ]);
    expect(getBrokerConnectionStatus("upstox").configured).toBe(true);
    expect(getBrokerConnectionStatus("zerodha").configured).toBe(false);

    const zerodhaIncomplete = await dispatchAlgoOrder({
      payload,
      algoConfig: { ...baseCfg, channel: "zerodha-live" },
      isLiveMode: true,
      isReplaying: false,
      isHistoricalDate: false,
    });
    expect(zerodhaIncomplete.status).toBe("BLOCKED");

    // 3. Armed Upstox request hits gated /api/upstox-proxy?endpoint=place-order and returns SENT
    vi.mocked(getSavedBrokers).mockReturnValue([
      { brokerId: "upstox", values: { accessToken: "upx-tok-1" }, addedAt: "2026-12-10", isActive: true },
      {
        brokerId: "zerodha",
        values: { apiKey: "kite-key", accessToken: "kite-tok-1" },
        addedAt: "2026-12-10",
        isActive: false,
      },
    ]);
    const fakeToken = {} as NonNullable<ReturnType<typeof armLive>["token"]>;
    vi.mocked(armLive).mockReturnValue({ token: fakeToken, reason: null, message: null });

    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ orderId: "UPX-551", orderStatus: "UNKNOWN" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const upstoxSent = await dispatchAlgoOrder({
      payload: { ...payload, securityId: "NSE_FO|51440" },
      algoConfig: { ...baseCfg, channel: "upstox-live" },
      isLiveMode: true,
      isReplaying: false,
      isHistoricalDate: false,
    });
    expect(upstoxSent.status).toBe("SENT");
    expect(upstoxSent.orderId).toBe("UPX-551");
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/upstox-proxy?endpoint=place-order"),
      expect.objectContaining({ method: "POST" }),
    );

    // 4. Armed Zerodha request calls /api/broker-proxy?broker=zerodha&endpoint=place-order and surfaces ORDER_PATH_BLOCKED
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 403,
      json: async () => ({
        status: "error",
        code: "ORDER_PATH_BLOCKED",
        reason: "Orders for zerodha are not available through the browser yet: this path is blocked pending review.",
      }),
    });
    const zerodhaBlocked = await dispatchAlgoOrder({
      payload,
      algoConfig: { ...baseCfg, channel: "zerodha-live" },
      isLiveMode: true,
      isReplaying: false,
      isHistoricalDate: false,
    });
    expect(zerodhaBlocked.status).toBe("BLOCKED");
    expect(zerodhaBlocked.message).toMatch(/Orders for zerodha are not available/i);
    expect(fetchMock).toHaveBeenLastCalledWith(
      expect.stringContaining("/api/broker-proxy?broker=zerodha&endpoint=place-order"),
      expect.objectContaining({ method: "POST" }),
    );
  });
});
