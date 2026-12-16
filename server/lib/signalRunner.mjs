/**
 * Headless NIFTY Signal & Algo Order Runner (server-side, Node.js).
 *
 * Runs inside `proxy-server.mjs` so signals, 09:15 baseline capture, SL/TSL,
 * Near-Target Protection, 5-Strike OI Extend Target, and Algo Order dispatches
 * keep executing even when every browser tab is closed.
 *
 * Security boundaries preserved:
 *  - Market data uses server-side feeds / memory-armed Upstox read tokens.
 *  - Live Dhan orders go exclusively through the injected `placeDhanOrder` callback
 *    (`validateOrder` + `recordOrder` + `dhanPlaceOrder` + exchange lotSize lookup).
 *  - Upstox/Zerodha browser order paths (`upstox-live`, `zerodha-live`) remain blocked
 *    with `ORDER_PATH_BLOCKED`, consistent with `/api/broker-proxy`.
 *  - Runtime credentials pushed from the browser are held strictly in memory, cleared
 *    on `stop()`, never written to disk, and never echoed in `getStatus()`.
 */

import {
  computeAtr,
  computeBacktestStats,
  computeBasketSummary,
  computeDailyLevels,
  computeSessionVwap,
  computeSuperTrend,
  DEFAULT_SIGNAL_CONFIG,
  evaluateSignals,
  find0915Close,
  findNiftyAutoStrikes,
  getOiStrikeBand,
  isFiveStrikeOiExtendTargetActive,
  scanIntradayTrades,
  toIstParts,
} from "./niftySignalCore.mjs";

export const DEFAULT_RUNNER_ALGO_CONFIG = {
  channel: "paper", // "paper" | "webhook" | "dhan-live" | "upstox-live" | "zerodha-live"
  lots: 1,
  orderType: "MARKET", // "MARKET" | "LIMIT" | "SL"
  productType: "INTRADAY", // "INTRADAY" | "MARGIN"
  executeOn: "fill", // "fill" | "signal"
  exitOnClose: true,
  exitOrderMode: "target-and-sl", // "target-and-sl" | "sl-only" | "target-only" | "on-signal"
  telegramNotify: true,
  allowCalls: true,
  allowPuts: true,
  webhookUrl: "",
};

const VALID_CHANNELS = new Set(["paper", "webhook", "dhan-live", "upstox-live", "zerodha-live"]);
const VALID_ORDER_TYPES = new Set(["MARKET", "LIMIT", "SL"]);
const VALID_PRODUCT_TYPES = new Set(["INTRADAY", "MARGIN"]);
const VALID_TRIGGERS = new Set(["fill", "signal"]);
const VALID_EXIT_MODES = new Set(["target-and-sl", "sl-only", "target-only", "on-signal"]);
const VALID_TIMEFRAMES = new Set(["1m", "3m", "5m"]);
const VALID_TRADE_MODES = new Set(["buy", "sell"]);

export function roundOptionTick(price) {
  if (!Number.isFinite(Number(price)) || Number(price) <= 0) return 0;
  return Number(Math.max(0.05, Math.round(Number(price) * 20) / 20).toFixed(2));
}

function addCalendarDays(isoDate, deltaDays) {
  const ms = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(ms)) return isoDate;
  return new Date(ms + deltaDays * 86_400_000).toISOString().slice(0, 10);
}

/** Validate webhook URL: allow https:, or http://localhost / http://127.0.0.1 only. */
export function validateRunnerWebhookUrl(rawUrl) {
  const trimmed = String(rawUrl ?? "").trim();
  if (!trimmed) return { ok: false, url: "", error: "Webhook URL is required." };
  try {
    const parsed = new URL(trimmed);
    const isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "::1";
    if (parsed.protocol === "https:" || (parsed.protocol === "http:" && isLocal)) {
      return { ok: true, url: parsed.toString() };
    }
    return {
      ok: false,
      url: "",
      error: "Webhook URL must use HTTPS (or http://localhost / 127.0.0.1 for local servers).",
    };
  } catch {
    return { ok: false, url: "", error: "Enter a valid URL (e.g. https://... or http://127.0.0.1:5000/order)." };
  }
}

function sanitiseSignalConfig(cur, patch = {}) {
  if (!patch || typeof patch !== "object") return cur;
  const next = {
    ...cur,
    ...patch,
    timeframe: VALID_TIMEFRAMES.has(patch.timeframe) ? patch.timeframe : cur.timeframe,
    tradeMode: VALID_TRADE_MODES.has(patch.tradeMode) ? patch.tradeMode : cur.tradeMode,
    strikeInterval: Number.isFinite(Number(patch.strikeInterval)) && Number(patch.strikeInterval) >= 50
      ? Number(patch.strikeInterval)
      : cur.strikeInterval,
    strikesEachSide: Number.isFinite(Number(patch.strikesEachSide))
      ? Math.max(1, Math.min(10, Math.round(Number(patch.strikesEachSide))))
      : cur.strikesEachSide,
    extendTargetEnable: typeof patch.extendTargetEnable === "boolean"
      ? patch.extendTargetEnable
      : cur.extendTargetEnable,
    tslEnable: typeof patch.tslEnable === "boolean" ? patch.tslEnable : cur.tslEnable,
    nearTargetEnable: typeof patch.nearTargetEnable === "boolean"
      ? patch.nearTargetEnable
      : cur.nearTargetEnable,
    callSrFilter: typeof patch.callSrFilter === "boolean" ? patch.callSrFilter : cur.callSrFilter,
    putSrFilter: typeof patch.putSrFilter === "boolean" ? patch.putSrFilter : cur.putSrFilter,
    enabledConditions:
      patch.enabledConditions && typeof patch.enabledConditions === "object"
        ? { ...cur.enabledConditions, ...patch.enabledConditions }
        : { ...cur.enabledConditions },
  };
  return next;
}

function sanitiseAlgoConfig(cur, patch = {}) {
  if (!patch || typeof patch !== "object") return cur;
  const lotsRaw = Number(patch.lots);
  return {
    ...cur,
    channel: VALID_CHANNELS.has(patch.channel) ? patch.channel : cur.channel,
    lots: Number.isFinite(lotsRaw) ? Math.max(1, Math.min(10, Math.round(lotsRaw))) : cur.lots,
    orderType: VALID_ORDER_TYPES.has(patch.orderType) ? patch.orderType : cur.orderType,
    productType: VALID_PRODUCT_TYPES.has(patch.productType) ? patch.productType : cur.productType,
    executeOn: VALID_TRIGGERS.has(patch.executeOn) ? patch.executeOn : cur.executeOn,
    exitOnClose: typeof patch.exitOnClose === "boolean" ? patch.exitOnClose : cur.exitOnClose,
    exitOrderMode: VALID_EXIT_MODES.has(patch.exitOrderMode) ? patch.exitOrderMode : (cur.exitOrderMode || "target-and-sl"),
    telegramNotify: typeof patch.telegramNotify === "boolean" ? patch.telegramNotify : (cur.telegramNotify !== false),
    allowCalls: typeof patch.allowCalls === "boolean" ? patch.allowCalls : cur.allowCalls,
    allowPuts: typeof patch.allowPuts === "boolean" ? patch.allowPuts : cur.allowPuts,
    webhookUrl: typeof patch.webhookUrl === "string" ? patch.webhookUrl.trim().slice(0, 512) : cur.webhookUrl,
  };
}

function sanitiseUpstoxCreds(raw) {
  if (!raw || typeof raw !== "object") return null;
  const accessToken = typeof raw.accessToken === "string" ? raw.accessToken.trim() : "";
  if (!accessToken) return null;
  return {
    apiKey: typeof raw.apiKey === "string" ? raw.apiKey.trim() : "",
    apiSecret: typeof raw.apiSecret === "string" ? raw.apiSecret.trim() : "",
    accessToken,
  };
}

function sanitiseDhanCreds(raw) {
  if (!raw || typeof raw !== "object") return null;
  const clientId = typeof raw.clientId === "string" ? raw.clientId.trim() : "";
  const accessToken = typeof raw.accessToken === "string" ? raw.accessToken.trim() : "";
  if (!clientId || !accessToken) return null;
  return { clientId, accessToken };
}

function sanitiseTelegramCreds(raw) {
  if (!raw || typeof raw !== "object") return null;
  const botToken = typeof raw.botToken === "string" ? raw.botToken.trim() : "";
  const chatId = typeof raw.chatId === "string" ? raw.chatId.trim() : "";
  if (!botToken || !chatId) return null;
  return { botToken, chatId };
}

export function shouldRunnerDispatchEvent(ev, algoConfig) {
  const kind = ev.eventType ?? (ev.action === "FILL" ? "FILL" : ev.action === "SELL" ? "EXIT" : "SIGNAL");
  const leg = ev.triggeredBy ?? ev.side;
  if (leg === "CE" && !algoConfig.allowCalls) return false;
  if (leg === "PE" && !algoConfig.allowPuts) return false;
  if (kind === "EXIT") return algoConfig.exitOnClose;
  return algoConfig.executeOn === "fill" ? kind === "FILL" : kind === "SIGNAL";
}

export function buildRunnerOrderPayload({ event, expiry, tradeMode, algoConfig, securityId, quoteLtp }) {
  const kind = event.eventType ?? (event.action === "FILL" ? "FILL" : event.action === "SELL" ? "EXIT" : "SIGNAL");
  const eventKind = kind === "EXIT" ? "EXIT" : "ENTRY";
  const isShort = event.positionDirection === "SHORT" || (eventKind === "ENTRY" && tradeMode === "sell");
  const transactionType =
    eventKind === "EXIT"
      ? isShort
        ? "BUY"
        : "SELL"
      : isShort
        ? "SELL"
        : "BUY";

  let orderType = algoConfig.orderType === "SL" ? "MARKET" : algoConfig.orderType;
  let orderRole = eventKind === "EXIT" ? "EXIT" : "ENTRY";
  let triggerPrice;
  let rawPrice = quoteLtp && Number.isFinite(quoteLtp) && quoteLtp > 0 ? quoteLtp : event.price;

  if (eventKind === "EXIT") {
    if (event.exitType === "TG" && event.target !== undefined && event.target > 0) {
      rawPrice = event.target;
      orderType = "LIMIT";
      orderRole = "TARGET";
    } else if (event.exitType === "SL" && event.initialSl !== undefined && event.initialSl > 0) {
      const trig = roundOptionTick(event.initialSl);
      const buf = Math.max(0.5, roundOptionTick(trig * 0.02));
      triggerPrice = trig;
      rawPrice = transactionType === "SELL" ? Math.max(0.05, trig - buf) : trig + buf;
      orderType = "SL";
      orderRole = "SL";
    } else if (event.exitType === "TSL" && event.tsl !== undefined && event.tsl > 0) {
      rawPrice = event.price > 0 ? event.price : quoteLtp && quoteLtp > 0 ? quoteLtp : event.tsl;
      orderType = algoConfig.orderType === "SL" ? "MARKET" : algoConfig.orderType;
      orderRole = "EXIT";
    } else {
      rawPrice = event.price > 0 ? event.price : quoteLtp && quoteLtp > 0 ? quoteLtp : 0;
      orderType = "MARKET";
      orderRole = "EXIT";
    }
  }

  const price = roundOptionTick(rawPrice);
  const correlationId = `MC-SRV-${event.side}-${kind}-${event.time}`.slice(0, 38);
  return {
    correlationId,
    symbol: "NIFTY",
    expiry: expiry || "CURRENT",
    strike: event.strike,
    optionType: event.side,
    transactionType,
    lots: Math.max(1, Math.min(10, Math.round(algoConfig.lots || 1))),
    orderType,
    productType: algoConfig.productType,
    price,
    ...(triggerPrice !== undefined ? { triggerPrice } : {}),
    orderRole,
    ...(securityId ? { securityId } : {}),
    eventKind,
    sourceEventId: event.id,
    sourceAction: event.action,
    sourceTimeIst: event.timeIst,
    ...(event.exitType ? { exitType: event.exitType } : {}),
    ...(event.initialSl !== undefined ? { initialSl: roundOptionTick(event.initialSl) } : {}),
    ...(event.target !== undefined ? { target: roundOptionTick(event.target) } : {}),
    ...(event.tsl !== undefined ? { tsl: roundOptionTick(event.tsl) } : {}),
    reason: event.reason,
  };
}

export function buildRunnerProtectiveExitPayloads(entryPayload, exitOrderMode = "target-and-sl") {
  if (!entryPayload || entryPayload.eventKind !== "ENTRY" || exitOrderMode === "on-signal") return [];
  const exitSide = entryPayload.transactionType === "BUY" ? "SELL" : "BUY";
  const out = [];

  if ((exitOrderMode === "target-and-sl" || exitOrderMode === "sl-only") && entryPayload.initialSl > 0) {
    const trig = roundOptionTick(entryPayload.initialSl);
    const buf = Math.max(0.5, roundOptionTick(trig * 0.02));
    const slLimit = exitSide === "SELL" ? roundOptionTick(Math.max(0.05, trig - buf)) : roundOptionTick(trig + buf);
    out.push({
      ...entryPayload,
      correlationId: `${entryPayload.correlationId}-SL`.slice(0, 38),
      transactionType: exitSide,
      orderType: "SL",
      orderRole: "SL",
      eventKind: "EXIT",
      exitType: "SL",
      triggerPrice: trig,
      price: slLimit,
      reason: `Protective SL @ ₹${trig.toFixed(2)} (Limit ₹${slLimit.toFixed(2)})`,
    });
  }

  if ((exitOrderMode === "target-and-sl" || exitOrderMode === "target-only") && entryPayload.target > 0) {
    const tg = roundOptionTick(entryPayload.target);
    out.push({
      ...entryPayload,
      correlationId: `${entryPayload.correlationId}-TG`.slice(0, 38),
      transactionType: exitSide,
      orderType: "LIMIT",
      orderRole: "TARGET",
      eventKind: "EXIT",
      exitType: "TG",
      price: tg,
      reason: `Protective Target LIMIT @ ₹${tg.toFixed(2)}`,
    });
  }

  return out;
}

/**
 * Create an isolated headless signal runner instance.
 * `deps` injects market fetches and broker order calls so unit tests run cleanly offline.
 */
export function createSignalRunner(deps = {}) {
  const pollIntervalMs = Number.isFinite(deps.pollIntervalMs) && deps.pollIntervalMs >= 1000
    ? deps.pollIntervalMs
    : 15_000;
  const nowFn = typeof deps.nowFn === "function" ? deps.nowFn : () => Date.now();

  let enabled = false;
  let timer = null;
  let inFlightTick = null;
  let seedExistingOnNextTick = false;

  let signalConfig = {
    ...DEFAULT_SIGNAL_CONFIG,
    enabledConditions: { ...DEFAULT_SIGNAL_CONFIG.enabledConditions },
  };
  let algoConfig = { ...DEFAULT_RUNNER_ALGO_CONFIG };
  let manualCenter = null;
  let selectedStrikeOverride = null;
  let selectedExpiry = "";

  // Memory-only secrets (cleared on stop, never serialised in getStatus())
  let runtimeCreds = { upstox: null, dhan: null, bearerToken: "", telegram: null };

  const baseOiByDate = new Map();
  const dispatchedIds = new Set();
  const activeExits = new Map();
  let logs = [];

  let snapshot = {
    sessionDateIst: toIstParts(Math.floor(nowFn() / 1000)).date,
    expiry: "",
    vix: null,
    spotPrice: 0,
    strikeInfo: null,
    evalCeStrike: 0,
    evalPeStrike: 0,
    baseCaptured: false,
    baseCaptureSource: "none",
    extendOiConditionLive: false,
    basketSummary: null,
    callEvalSummary: null,
    putEvalSummary: null,
    activeCall: null,
    activePut: null,
    recentEvents: [],
    dataSources: { index: "none", chain: "none", candles: "none" },
    lastTickAt: null,
    tickCount: 0,
    lastError: null,
  };

  function effectiveUpstoxCreds() {
    return runtimeCreds.upstox || (typeof deps.getEnvUpstoxCreds === "function" ? deps.getEnvUpstoxCreds() : null);
  }

  function effectiveDhanCreds() {
    return runtimeCreds.dhan || (typeof deps.getEnvDhanCreds === "function" ? deps.getEnvDhanCreds() : null);
  }

  function effectiveTelegramCreds() {
    return runtimeCreds.telegram || (typeof deps.getEnvTelegramCreds === "function" ? deps.getEnvTelegramCreds() : null);
  }

  function formatRunnerTelegramText(entry) {
    const p = entry?.payload;
    if (!p) return entry?.message || "NIFTY Signal update";
    const statusIcon =
      entry.status === "SENT" ? "✅" : entry.status === "PAPER" ? "📝" : entry.status === "FAILED" ? "❌" : "⚠️";
    const priceStr =
      p.triggerPrice !== undefined
        ? `${p.orderType} trig ₹${Number(p.triggerPrice).toFixed(2)} / ₹${Number(p.price).toFixed(2)}`
        : `${p.orderType} @ ₹${Number(p.price).toFixed(2)}`;
    const lines = [
      `${statusIcon} NIFTY ${p.strike} ${p.optionType} — ${p.transactionType} ${p.lots}L (${priceStr})`,
      `Status: ${entry.status}${entry.orderId ? ` | ID: ${entry.orderId}` : ""}`,
      `Time: ${entry.timeIst} IST | Channel: ${entry.channel}`,
    ];
    if (p.target || p.initialSl) {
      lines.push(`Target: ${p.target ? `₹${Number(p.target).toFixed(2)}` : "—"} | Initial SL: ${p.initialSl ? `₹${Number(p.initialSl).toFixed(2)}` : "—"}`);
    }
    if (entry.message) lines.push(entry.message);
    return lines.join("\n");
  }

  function appendLog(entry) {
    logs = [entry, ...logs].slice(0, 100);
    if (algoConfig.telegramNotify !== false && typeof deps.sendTelegram === "function") {
      const tg = effectiveTelegramCreds();
      if (tg?.botToken && tg?.chatId) {
        void Promise.resolve(
          deps.sendTelegram({
            botToken: tg.botToken,
            chatId: tg.chatId,
            text: formatRunnerTelegramText(entry),
          }),
        ).catch(() => undefined);
      }
    }
  }

  async function dispatchOrder(payload) {
    const ts = nowFn();
    const ist = toIstParts(Math.floor(ts / 1000));
    const timeIst = `${String(ist.hh).padStart(2, "0")}:${String(ist.mm).padStart(2, "0")}`;
    const makeEntry = (status, message, orderId) => ({
      id: `srv-algo-${ts}-${Math.random().toString(36).slice(2, 7)}`,
      timestampMs: ts,
      timeIst,
      channel: algoConfig.channel,
      status,
      payload,
      ...(orderId ? { orderId } : {}),
      message,
    });

    if (algoConfig.channel === "paper") {
      const orderId = `PAPER-SRV-${ts.toString(36).toUpperCase()}`;
      const priceNote =
        payload.triggerPrice !== undefined
          ? `${payload.orderType} trig ₹${payload.triggerPrice.toFixed(2)} / ₹${payload.price.toFixed(2)}`
          : `${payload.orderType} @ ₹${payload.price.toFixed(2)}`;
      return makeEntry(
        "PAPER",
        `[Server] Paper ${payload.transactionType} ${payload.lots}× NIFTY ${payload.strike} ${payload.optionType} (${priceNote})`,
        orderId,
      );
    }

    if (algoConfig.channel === "webhook") {
      const check = validateRunnerWebhookUrl(algoConfig.webhookUrl);
      if (!check.ok) return makeEntry("BLOCKED", check.error);
      try {
        const res = await deps.postWebhook({
          url: check.url,
          bearerToken: runtimeCreds.bearerToken,
          body: { ...payload, source: "headless-server", sentAt: new Date(ts).toISOString() },
        });
        if (!res.ok) {
          return makeEntry("FAILED", `[Server] Webhook HTTP ${res.status}${res.bodyText ? `: ${res.bodyText.slice(0, 140)}` : ""}`);
        }
        return makeEntry(
          "SENT",
          `[Server] Webhook ${payload.transactionType} ${payload.lots}× NIFTY ${payload.strike} ${payload.optionType} (${res.status})`,
          res.orderId,
        );
      } catch (err) {
        return makeEntry("FAILED", err instanceof Error ? err.message : "Server webhook request failed");
      }
    }

    if (algoConfig.channel === "dhan-live") {
      const dhanCreds = effectiveDhanCreds();
      if (!dhanCreds) {
        return makeEntry("BLOCKED", "Dhan credentials missing on server (.env or armed session).");
      }
      if (!payload.securityId) {
        return makeEntry("BLOCKED", `Missing Dhan securityId for NIFTY ${payload.strike} ${payload.optionType}.`);
      }
      try {
        const result = await deps.placeDhanOrder({
          dhanCreds,
          order: {
            transactionType: payload.transactionType,
            exchangeSegment: "NSE_FNO",
            productType: payload.productType,
            orderType: payload.orderType,
            validity: "DAY",
            securityId: payload.securityId,
            symbol: payload.symbol,
            expiry: payload.expiry,
            strike: payload.strike,
            optionType: payload.optionType,
            lots: payload.lots,
            price: payload.orderType === "MARKET" ? 0 : payload.price,
            ...(payload.triggerPrice !== undefined ? { triggerPrice: payload.triggerPrice } : {}),
            ...(payload.orderRole ? { orderRole: payload.orderRole } : {}),
            correlationId: payload.correlationId,
          },
        });
        return makeEntry(
          "SENT",
          `[Server] Dhan ${result?.orderStatus ?? "SUBMITTED"}: ${payload.transactionType} ${payload.lots}× NIFTY ${payload.strike} ${payload.optionType}${payload.orderRole && payload.orderRole !== "ENTRY" ? ` [${payload.orderRole}]` : ""}`,
          result?.orderId,
        );
      } catch (err) {
        return makeEntry("FAILED", err instanceof Error ? err.message : "Server Dhan order failed");
      }
    }

    if (algoConfig.channel === "upstox-live") {
      const upstoxCreds = effectiveUpstoxCreds();
      if (!upstoxCreds) {
        return makeEntry("BLOCKED", "Upstox credentials missing on server (.env or armed session).");
      }
      if (!payload.securityId) {
        return makeEntry("BLOCKED", `Missing instrument key/securityId for NIFTY ${payload.strike} ${payload.optionType}.`);
      }
      try {
        const result = await deps.placeUpstoxOrder({
          upstoxCreds,
          order: {
            transactionType: payload.transactionType,
            exchangeSegment: "NSE_FNO",
            productType: payload.productType,
            orderType: payload.orderType,
            validity: "DAY",
            securityId: payload.securityId,
            instrumentKey: String(payload.securityId).includes("|") ? payload.securityId : undefined,
            symbol: payload.symbol,
            expiry: payload.expiry,
            strike: payload.strike,
            optionType: payload.optionType,
            lots: payload.lots,
            price: payload.orderType === "MARKET" ? 0 : payload.price,
            ...(payload.triggerPrice !== undefined ? { triggerPrice: payload.triggerPrice } : {}),
            ...(payload.orderRole ? { orderRole: payload.orderRole } : {}),
            correlationId: payload.correlationId,
          },
        });
        return makeEntry(
          "SENT",
          `[Server] Upstox ${result?.orderStatus ?? "SUBMITTED"}: ${payload.transactionType} ${payload.lots}× NIFTY ${payload.strike} ${payload.optionType}${payload.orderRole && payload.orderRole !== "ENTRY" ? ` [${payload.orderRole}]` : ""}`,
          result?.orderId,
        );
      } catch (err) {
        return makeEntry("FAILED", err instanceof Error ? err.message : "Server Upstox order failed");
      }
    }

    return makeEntry(
      "BLOCKED",
      "Zerodha Trade API browser/direct order execution is blocked (ORDER_PATH_BLOCKED). Use Upstox Connection, Dhan Connection, Custom Webhook API, or Paper Dry-Run.",
    );
  }

  async function fetchChannelOrderBook() {
    try {
      if (algoConfig.channel === "dhan-live" && typeof deps.getDhanOrders === "function") {
        const dhanCreds = effectiveDhanCreds();
        if (!dhanCreds) return [];
        const res = await deps.getDhanOrders({ dhanCreds });
        return Array.isArray(res) ? res : [];
      }
      if (algoConfig.channel === "upstox-live" && typeof deps.getUpstoxOrders === "function") {
        const upstoxCreds = effectiveUpstoxCreds();
        if (!upstoxCreds) return [];
        const res = await deps.getUpstoxOrders({ upstoxCreds });
        return Array.isArray(res) ? res : [];
      }
    } catch {
      /* order book read failure should not abort exit fallback */
    }
    return [];
  }

  async function cancelChannelOrder(orderId) {
    if (!orderId) return false;
    try {
      if (algoConfig.channel === "dhan-live" && typeof deps.cancelDhanOrder === "function") {
        const dhanCreds = effectiveDhanCreds();
        if (!dhanCreds) return false;
        await deps.cancelDhanOrder({ dhanCreds, orderId });
        return true;
      }
      if (algoConfig.channel === "upstox-live" && typeof deps.cancelUpstoxOrder === "function") {
        const upstoxCreds = effectiveUpstoxCreds();
        if (!upstoxCreds) return false;
        await deps.cancelUpstoxOrder({ upstoxCreds, orderId });
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }

  async function runTick() {
    if (inFlightTick) return inFlightTick;
    inFlightTick = (async () => {
      const tickTs = nowFn();
      const todayIst = toIstParts(Math.floor(tickTs / 1000)).date;
      const fromIso = addCalendarDays(todayIst, -10);
      const upstoxCreds = effectiveUpstoxCreds();
      const dhanCreds = effectiveDhanCreds();

      try {
        const [indexRes, chainRes, vixRes] = await Promise.allSettled([
          deps.fetchIndexCandles({ upstoxCreds, fromIso, toIso: todayIst }),
          deps.fetchOptionChain({ upstoxCreds, dhanCreds, expiry: selectedExpiry }),
          typeof deps.fetchVix === "function" ? deps.fetchVix() : Promise.resolve(null),
        ]);

        const indexCandles = indexRes.status === "fulfilled" && Array.isArray(indexRes.value?.candles)
          ? indexRes.value.candles
          : [];
        const indexSource = indexRes.status === "fulfilled" ? (indexRes.value?.source || "none") : "none";

        const chainObj = chainRes.status === "fulfilled" ? chainRes.value : null;
        const chainRows = Array.isArray(chainObj?.chain) ? chainObj.chain : [];
        const spotPrice = Number(chainObj?.spotPrice) || indexCandles[indexCandles.length - 1]?.close || 0;
        const activeExpiry = chainObj?.expiry || selectedExpiry || "";
        const chainSource = chainObj?.source || "none";
        const vix = vixRes.status === "fulfilled" && Number.isFinite(Number(vixRes.value)) && Number(vixRes.value) > 0
          ? Number(vixRes.value)
          : null;

        if (chainRows.length === 0) {
          snapshot = {
            ...snapshot,
            sessionDateIst: todayIst,
            expiry: activeExpiry,
            vix,
            spotPrice,
            dataSources: { index: indexSource, chain: chainSource, candles: "none" },
            lastTickAt: tickTs,
            tickCount: snapshot.tickCount + 1,
            lastError: "Option chain unavailable (no rows returned).",
          };
          return getStatus();
        }

        const chainByStrike = new Map();
        for (const r of chainRows) chainByStrike.set(r.strikePrice, r);

        const prelimStrikeInfo = findNiftyAutoStrikes(
          indexCandles,
          todayIst,
          spotPrice,
          signalConfig.strikeInterval,
        );

        let ce0915 = null;
        let pe0915 = null;
        const rawAtmRow = chainByStrike.get(prelimStrikeInfo.rawAtmStrike);
        if (upstoxCreds && rawAtmRow?.ce?.securityId && rawAtmRow?.pe?.securityId) {
          const basisFrom = addCalendarDays(todayIst, -1);
          const [ceBasisRes, peBasisRes] = await Promise.allSettled([
            deps.fetchOptionCandles({
              upstoxCreds,
              token: rawAtmRow.ce.securityId,
              interval: "5m",
              fromIso: basisFrom,
              toIso: todayIst,
            }),
            deps.fetchOptionCandles({
              upstoxCreds,
              token: rawAtmRow.pe.securityId,
              interval: "5m",
              fromIso: basisFrom,
              toIso: todayIst,
            }),
          ]);
          if (ceBasisRes.status === "fulfilled") ce0915 = find0915Close(ceBasisRes.value, todayIst);
          if (peBasisRes.status === "fulfilled") pe0915 = find0915Close(peBasisRes.value, todayIst);
        }

        const autoStrike = findNiftyAutoStrikes(
          indexCandles,
          todayIst,
          spotPrice,
          signalConfig.strikeInterval,
          ce0915,
          pe0915,
        );
        const strikeInfo = manualCenter && manualCenter > 0
          ? { ...autoStrike, centerStrike: manualCenter, source: "manual" }
          : autoStrike;

        const basketStrikes = getOiStrikeBand(
          strikeInfo.centerStrike,
          signalConfig.strikesEachSide,
          signalConfig.exclude50StrikesInOi,
          signalConfig.strikeInterval,
        );
        const evalCeStrike = selectedStrikeOverride ?? (strikeInfo.ceStrike || strikeInfo.centerStrike);
        const evalPeStrike = selectedStrikeOverride ?? (strikeInfo.peStrike || strikeInfo.centerStrike);
        const pairedSrCallStrike =
          selectedStrikeOverride ??
          (strikeInfo.putSrCallStrike || Math.max(0, evalPeStrike - signalConfig.strikeInterval));

        const strikesToFetch = [...new Set([
          ...basketStrikes,
          ...(evalCeStrike > 0 ? [evalCeStrike] : []),
          ...(evalPeStrike > 0 ? [evalPeStrike] : []),
          ...(pairedSrCallStrike > 0 ? [pairedSrCallStrike] : []),
        ])].sort((a, b) => a - b);

        async function loadCandlesForInterval(interval) {
          const byStrike = {};
          let hits = 0;
          if (!upstoxCreds && typeof deps.fetchOptionCandles !== "function") {
            return { byStrike, source: "none" };
          }
          for (let i = 0; i < strikesToFetch.length; i += 4) {
            const chunk = strikesToFetch.slice(i, i + 4);
            const resList = await Promise.all(
              chunk.map(async (strike) => {
                const row = chainByStrike.get(strike);
                const ceTok = row?.ce?.securityId || "";
                const peTok = row?.pe?.securityId || "";
                const [ceR, peR] = await Promise.allSettled([
                  ceTok
                    ? deps.fetchOptionCandles({ upstoxCreds, token: ceTok, interval, fromIso, toIso: todayIst })
                    : Promise.resolve([]),
                  peTok
                    ? deps.fetchOptionCandles({ upstoxCreds, token: peTok, interval, fromIso, toIso: todayIst })
                    : Promise.resolve([]),
                ]);
                const ce = ceR.status === "fulfilled" && Array.isArray(ceR.value) ? ceR.value : [];
                const pe = peR.status === "fulfilled" && Array.isArray(peR.value) ? peR.value : [];
                if (ce.length > 0 || pe.length > 0) hits += 1;
                return { strike, ce, pe };
              }),
            );
            for (const r of resList) byStrike[r.strike] = { ce: r.ce, pe: r.pe };
          }
          return { byStrike, source: hits > 0 ? "upstox" : "none" };
        }

        const mainRes = await loadCandlesForInterval(signalConfig.timeframe);
        const baseRes =
          signalConfig.timeframe === "5m"
            ? mainRes
            : await loadCandlesForInterval("5m");

        const candlesByStrike = mainRes.byStrike;
        const baseCandlesByStrike = baseRes.byStrike;

        // Capture / reuse 09:15 baseline for todayIst
        let storedBase = baseOiByDate.get(todayIst) ?? null;
        if (!storedBase && basketStrikes.length > 0) {
          const baseOi = {};
          let candleHits = 0;
          for (const s of basketStrikes) {
            const opt = chainByStrike.get(s);
            const candleSet = baseCandlesByStrike[s] ?? candlesByStrike[s];
            const cePrice0915 = candleSet ? find0915Close(candleSet.ce, todayIst) : null;
            const pePrice0915 = candleSet ? find0915Close(candleSet.pe, todayIst) : null;
            const ceDay0915 = candleSet?.ce?.find((c) => toIstParts(c.time).date === todayIst && (c.oi ?? 0) > 0);
            const peDay0915 = candleSet?.pe?.find((c) => toIstParts(c.time).date === todayIst && (c.oi ?? 0) > 0);
            if ((cePrice0915 && cePrice0915 > 0) || (pePrice0915 && pePrice0915 > 0)) candleHits += 1;
            const ceOiVal = ceDay0915?.oi ?? (opt?.ce?.oi || 0);
            const peOiVal = peDay0915?.oi ?? (opt?.pe?.oi || 0);
            baseOi[s] = {
              ceBaseOi: ceOiVal,
              peBaseOi: peOiVal,
              ...(cePrice0915 && cePrice0915 > 0 ? { ceBasePrice: cePrice0915 } : opt?.ce?.ltp ? { ceBasePrice: opt.ce.ltp } : {}),
              ...(pePrice0915 && pePrice0915 > 0 ? { peBasePrice: pePrice0915 } : opt?.pe?.ltp ? { peBasePrice: opt.pe.ltp } : {}),
            };
          }
          storedBase = {
            baseOi,
            captureSource: candleHits > 0 ? "09:15-candles" : "snapshot",
            capturedAt: tickTs,
          };
          if (candleHits > 0) {
            baseOiByDate.set(todayIst, storedBase);
          }
        }

        const basketSummary = computeBasketSummary({
          strikes: basketStrikes,
          centerStrike: strikeInfo.centerStrike,
          sessionDateIst: todayIst,
          candlesByStrike,
          baseCandlesByStrike,
          baseOi: storedBase?.baseOi ?? null,
          chain: chainRows,
          useLiveChain: true,
        });

        const sortCandles = (arr) => (arr ? [...arr].sort((a, b) => a.time - b.time) : []);
        const ceSorted = sortCandles(candlesByStrike[evalCeStrike]?.ce);
        const peSorted = sortCandles(candlesByStrike[evalPeStrike]?.pe);
        const pairedSorted = sortCandles(candlesByStrike[pairedSrCallStrike]?.ce ?? candlesByStrike[evalCeStrike]?.ce);
        const ceStrikePeSorted = sortCandles(candlesByStrike[evalCeStrike]?.pe);
        const peStrikeCeSorted = sortCandles(candlesByStrike[evalPeStrike]?.ce);

        const ceIdx = ceSorted.length - 1;
        const peIdx = peSorted.length - 1;
        const pairedIdx = pairedSorted.length - 1;
        const latestBasket = basketSummary.series[basketSummary.series.length - 1];

        const evaluated = evaluateSignals({
          ceStrike: evalCeStrike,
          peStrike: evalPeStrike,
          ceCandle: ceIdx >= 0 ? ceSorted[ceIdx] : null,
          peCandle: peIdx >= 0 ? peSorted[peIdx] : null,
          pairedCallCandle: pairedIdx >= 0 ? pairedSorted[pairedIdx] : null,
          cePrevCandleHigh: ceIdx >= 1 ? ceSorted[ceIdx - 1].high : null,
          pePrevCandleHigh: peIdx >= 1 ? peSorted[peIdx - 1].high : null,
          ceAtr: ceIdx >= 0 ? computeAtr(ceSorted, signalConfig.atrPeriod)[ceIdx] : null,
          peAtr: peIdx >= 0 ? computeAtr(peSorted, signalConfig.atrPeriod)[peIdx] : null,
          ceSt: ceIdx >= 0 ? computeSuperTrend(ceSorted, signalConfig.stPeriod, signalConfig.stMultiplier)[ceIdx] : null,
          peSt: peIdx >= 0 ? computeSuperTrend(peSorted, signalConfig.stPeriod, signalConfig.stMultiplier)[peIdx] : null,
          ceVwap: ceIdx >= 0 ? computeSessionVwap(ceSorted, todayIst)[ceIdx] : null,
          peVwap: peIdx >= 0 ? computeSessionVwap(peSorted, todayIst)[peIdx] : null,
          ceLevels: computeDailyLevels(ceSorted, todayIst, signalConfig.srCandlesBack),
          peLevels: computeDailyLevels(peSorted, todayIst, signalConfig.srCandlesBack),
          pairedCallLevels: computeDailyLevels(pairedSorted, todayIst, signalConfig.srCandlesBack),
          ceBasketPct: basketSummary.cePriceChangePct,
          peBasketPct: basketSummary.pePriceChangePct,
          ce2Up: latestBasket?.ce2Up ?? false,
          pe2Dn: latestBasket?.pe2Dn ?? false,
          pe2Up: latestBasket?.pe2Up ?? false,
          ce2Dn: latestBasket?.ce2Dn ?? false,
          ceUpCount3: latestBasket?.ceUpCount3 ?? 0,
          peDnCount3: latestBasket?.peDnCount3 ?? 0,
          peUpCount3: latestBasket?.peUpCount3 ?? 0,
          ceDnCount3: latestBasket?.ceDnCount3 ?? 0,
          ceOiChange: basketSummary.ceOiChange,
          peOiChange: basketSummary.peOiChange,
          hasBaseData: basketSummary.hasBaseData,
          vix,
          config: signalConfig,
        });

        const tradeScan = scanIntradayTrades({
          ceStrike: evalCeStrike,
          peStrike: evalPeStrike,
          sessionDateIst: todayIst,
          ceCandles: ceSorted,
          peCandles: peSorted,
          pairedCallCandles: pairedSorted,
          ceStrikePeCandles: ceStrikePeSorted,
          peStrikeCeCandles: peStrikeCeSorted,
          basketSeries: basketSummary.series,
          vix,
          config: signalConfig,
        });

        const backtestStats = computeBacktestStats(tradeScan.events, tradeScan.activeCall, tradeScan.activePut);
        const extendOiConditionLive =
          basketSummary.series.length >= 3 &&
          isFiveStrikeOiExtendTargetActive(basketSummary.series, basketSummary.series.length - 1);

        // Seed existing today events on initial arm/start once candles load so historical bars never fire orders
        const chronoEvents = [...tradeScan.events].sort((a, b) => a.time - b.time);
        const hasLoadedCandles = ceSorted.length > 0 || peSorted.length > 0 || mainRes.source !== "none";
        if (seedExistingOnNextTick) {
          if (hasLoadedCandles) {
            for (const ev of chronoEvents) dispatchedIds.add(ev.id);
            seedExistingOnNextTick = false;
          }
        } else if (enabled) {
          const sameTickEntries = new Set();
          const exitMode = algoConfig.exitOrderMode || "target-and-sl";

          for (const ev of chronoEvents) {
            if (dispatchedIds.has(ev.id)) continue;
            dispatchedIds.add(ev.id);
            if (!shouldRunnerDispatchEvent(ev, algoConfig)) continue;

            const legKey = `${ev.strike}:${ev.side}`;
            const row = chainByStrike.get(ev.strike);
            const secId = ev.side === "CE" ? row?.ce?.securityId : row?.pe?.securityId;
            const ltp = ev.side === "CE" ? row?.ce?.ltp : row?.pe?.ltp;
            const payload = buildRunnerOrderPayload({
              event: ev,
              expiry: activeExpiry,
              tradeMode: signalConfig.tradeMode,
              algoConfig,
              securityId: secId,
              quoteLtp: ltp,
            });

            if (payload.eventKind === "ENTRY") {
              sameTickEntries.add(legKey);
              const entry = await dispatchOrder(payload);
              appendLog(entry);

              if ((entry.status === "SENT" || entry.status === "PAPER") && algoConfig.exitOnClose && exitMode !== "on-signal") {
                const protectiveOrders = buildRunnerProtectiveExitPayloads(payload, exitMode);
                if (protectiveOrders.length > 0) {
                  const tracked = {
                    entryOrderId: entry.orderId,
                    isPaper: entry.status === "PAPER",
                  };
                  for (const prot of protectiveOrders) {
                    const protEntry = await dispatchOrder(prot);
                    appendLog(protEntry);
                    if (protEntry.status === "SENT" || protEntry.status === "PAPER") {
                      if (prot.orderRole === "SL") tracked.slOrderId = protEntry.orderId;
                      if (prot.orderRole === "TARGET") tracked.targetOrderId = protEntry.orderId;
                    }
                  }
                  if (tracked.slOrderId || tracked.targetOrderId) {
                    activeExits.set(legKey, tracked);
                  }
                }
              }
              continue;
            }

            // Never fire an EXIT in the same tick batch right alongside a freshly revealed ENTRY
            if (sameTickEntries.has(legKey)) {
              continue;
            }

            // OCO check if protective Target/SL orders were placed on entry
            const tracked = activeExits.get(legKey);
            if (tracked) {
              activeExits.delete(legKey);
              if (tracked.isPaper) {
                const matchId =
                  ev.exitType === "TG"
                    ? tracked.targetOrderId
                    : ev.exitType === "SL"
                      ? tracked.slOrderId
                      : undefined;
                if (matchId) continue;
              } else {
                const orders = await fetchChannelOrderBook();
                const findOrder = (id) => (id ? orders.find((o) => String(o.orderId) === String(id)) : undefined);
                const slOrd = findOrder(tracked.slOrderId);
                const tgOrd = findOrder(tracked.targetOrderId);
                const isFilled = (st) => {
                  const s = String(st || "").toUpperCase();
                  return s === "COMPLETE" || s === "TRADED";
                };
                const isOpen = (st) => {
                  const s = String(st || "").toUpperCase();
                  return s === "OPEN" || s === "PENDING" || s === "TRIGGER_PENDING" || s === "TRANSIT" || s === "PARTIALLY_FILLED";
                };
                if (isFilled(tgOrd?.orderStatus || tgOrd?.status) || isFilled(slOrd?.orderStatus || slOrd?.status)) {
                  const siblingId = isFilled(tgOrd?.orderStatus || tgOrd?.status) ? tracked.slOrderId : tracked.targetOrderId;
                  if (siblingId) await cancelChannelOrder(siblingId);
                  continue;
                }
                if (tracked.slOrderId && (!slOrd || isOpen(slOrd.orderStatus || slOrd.status))) {
                  await cancelChannelOrder(tracked.slOrderId);
                }
                if (tracked.targetOrderId && (!tgOrd || isOpen(tgOrd.orderStatus || tgOrd.status))) {
                  await cancelChannelOrder(tracked.targetOrderId);
                }
              }
            }

            const entry = await dispatchOrder(payload);
            appendLog(entry);
          }
        }

        snapshot = {
          sessionDateIst: todayIst,
          expiry: activeExpiry,
          vix,
          spotPrice,
          strikeInfo,
          evalCeStrike,
          evalPeStrike,
          baseCaptured: Boolean(storedBase),
          baseCaptureSource: storedBase?.captureSource ?? "none",
          extendOiConditionLive,
          basketSummary: {
            strikes: basketSummary.strikes,
            cePriceChangePct: basketSummary.cePriceChangePct,
            pePriceChangePct: basketSummary.pePriceChangePct,
            priceChangeDiff: basketSummary.priceChangeDiff,
            ceOiChange: basketSummary.ceOiChange,
            peOiChange: basketSummary.peOiChange,
            hasBaseData: basketSummary.hasBaseData,
          },
          callEvalSummary: {
            action: evaluated.call.action,
            passedCount: evaluated.call.passedCount,
            totalCount: evaluated.call.totalCount,
          },
          putEvalSummary: {
            action: evaluated.put.action,
            passedCount: evaluated.put.passedCount,
            totalCount: evaluated.put.totalCount,
          },
          activeCall: tradeScan.activeCall,
          activePut: tradeScan.activePut,
          backtestStats,
          recentEvents: tradeScan.events.slice(0, 40),
          dataSources: { index: indexSource, chain: chainSource, candles: mainRes.source },
          lastTickAt: tickTs,
          tickCount: snapshot.tickCount + 1,
          lastError: null,
        };
      } catch (err) {
        snapshot = {
          ...snapshot,
          lastTickAt: tickTs,
          tickCount: snapshot.tickCount + 1,
          lastError: err instanceof Error ? err.message : "Headless runner tick failed",
        };
      } finally {
        inFlightTick = null;
      }
      return getStatus();
    })();
    return inFlightTick;
  }

  function applyPayloadConfig(body = {}) {
    if (body.signalConfig) signalConfig = sanitiseSignalConfig(signalConfig, body.signalConfig);
    if (body.algoConfig) algoConfig = sanitiseAlgoConfig(algoConfig, body.algoConfig);
    if (body.manualCenter !== undefined) {
      manualCenter = Number(body.manualCenter) > 0 ? Number(body.manualCenter) : null;
    }
    if (body.selectedStrikeOverride !== undefined) {
      selectedStrikeOverride = Number(body.selectedStrikeOverride) > 0 ? Number(body.selectedStrikeOverride) : null;
    }
    if (typeof body.selectedExpiry === "string") selectedExpiry = body.selectedExpiry.trim();
    if (typeof body.bearerToken === "string") runtimeCreds.bearerToken = body.bearerToken.trim().slice(0, 4096);
    if (body.brokerCreds && typeof body.brokerCreds === "object") {
      if (body.brokerCreds.upstox !== undefined) {
        runtimeCreds.upstox = sanitiseUpstoxCreds(body.brokerCreds.upstox);
      }
      if (body.brokerCreds.dhan !== undefined) {
        runtimeCreds.dhan = sanitiseDhanCreds(body.brokerCreds.dhan);
      }
    }
    if (body.telegramCreds !== undefined) {
      runtimeCreds.telegram = sanitiseTelegramCreds(body.telegramCreds);
    }
  }

  async function start(body = {}) {
    applyPayloadConfig(body);
    enabled = true;
    seedExistingOnNextTick = true;
    if (!timer) {
      timer = setInterval(() => {
        if (enabled) void runTick();
      }, pollIntervalMs);
      if (typeof timer.unref === "function") timer.unref();
    }
    if (!body?.skipInitialTick) {
      await runTick();
    }
    return getStatus();
  }

  function stop() {
    enabled = false;
    seedExistingOnNextTick = false;
    activeExits.clear();
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    // Clear browser-pushed runtime secrets on stop
    runtimeCreds = { upstox: null, dhan: null, bearerToken: "", telegram: null };
    return getStatus();
  }

  function updateConfig(body = {}) {
    applyPayloadConfig(body);
    return getStatus();
  }

  async function sendTestOrder(body = {}) {
    if (body?.algoConfig) algoConfig = sanitiseAlgoConfig(algoConfig, body.algoConfig);
    if (typeof body?.bearerToken === "string") runtimeCreds.bearerToken = body.bearerToken.trim().slice(0, 4096);
    if (algoConfig.channel === "dhan-live" || algoConfig.channel === "upstox-live" || algoConfig.channel === "zerodha-live") {
      return {
        status: 422,
        entry: null,
        error: "Test click is disabled for live broker channels to avoid accidental real-money orders.",
      };
    }
    const strike = snapshot.evalCeStrike || 24800;
    const ts = Math.floor(nowFn() / 1000);
    const payload = buildRunnerOrderPayload({
      event: {
        id: `SRV-TEST-${ts}`,
        time: ts,
        timeIst: "TEST",
        side: "CE",
        action: signalConfig.tradeMode === "sell" ? "SELL" : "BUY",
        eventType: "FILL",
        strike,
        price: 100,
        reason: "Manual Headless Server API test call",
      },
      expiry: snapshot.expiry || selectedExpiry || "CURRENT",
      tradeMode: signalConfig.tradeMode,
      algoConfig,
      quoteLtp: 100,
    });
    const entry = await dispatchOrder(payload);
    appendLog(entry);
    return { status: 200, entry };
  }

  function clearLogs() {
    logs = [];
    return getStatus();
  }

  function getStatus() {
    return {
      enabled,
      running: Boolean(enabled && timer),
      pollIntervalMs,
      signalConfig: { ...signalConfig, enabledConditions: { ...signalConfig.enabledConditions } },
      algoConfig: { ...algoConfig },
      manualCenter,
      selectedStrikeOverride,
      selectedExpiry,
      credentials: {
        hasUpstoxCreds: Boolean(effectiveUpstoxCreds()),
        hasDhanCreds: Boolean(effectiveDhanCreds()),
        hasWebhookBearer: Boolean(runtimeCreds.bearerToken),
        hasTelegramCreds: Boolean(effectiveTelegramCreds()),
      },
      snapshot,
      logs,
    };
  }

  function getSummary() {
    return {
      enabled,
      running: Boolean(enabled && timer),
      channel: algoConfig.channel,
      timeframe: signalConfig.timeframe,
      tradeMode: signalConfig.tradeMode,
      extendTargetEnable: signalConfig.extendTargetEnable,
      lastTickAt: snapshot.lastTickAt,
      tickCount: snapshot.tickCount,
      logsCount: logs.length,
    };
  }

  return {
    start,
    stop,
    tick: runTick,
    updateConfig,
    sendTestOrder,
    clearLogs,
    getStatus,
    getSummary,
  };
}
