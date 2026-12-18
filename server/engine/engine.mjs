/**
 * The proxy's background engine: alert rules and paper stops/targets that keep working with no
 * browser tab open.
 *
 *   browser ──POST /api/x/engine/alerts──►  rule set (validated, ≤ 200)       ┐
 *   browser ──POST /api/x/engine/paper───►  open paper book + acks           ├─ state.json (0600)
 *   every 30 s in session (IST, holidays) ─► chains from the proxy's caches   ┘
 *        evaluate rules ─► Telegram / webhook (rate-limited, deduped) ─► trigger log (ndjson, 30 d)
 *        check SL / target / limits (only while the Paper page is closed) ─► pending fills
 *   browser ◄──GET /api/x/engine/log?since= ── what fired while it was closed
 *   browser ◄──POST /api/x/engine/paper (reply) ── pending fills, applied once by id
 *
 * The engine has no order path: it never calls a broker's order API. Paper fills are numbers the
 * browser books into its own paper ledger.
 */
import { evaluateServerRules } from "./evaluate.mjs";
import { describeFill, evaluatePaper, mergePaperSync, paperRatchets, validatePaperSync } from "./paper.mjs";
import { EngineInputError, chainSymbolsFor, validateRuleSet } from "./rules.mjs";
import { engineWindow } from "./schedule.mjs";
import { createNotifyGate, eventText, maskChat, sendTelegram, sendWebhook, validateTelegram, validateWebhookUrl } from "./notify.mjs";

export const DEFAULT_INTERVAL_MS = 30_000;
/** A browser that has not synced for this long is treated as closed. */
export const BROWSER_IDLE_MS = 90_000;

const ruleSignature = (r) => JSON.stringify({ ...r, label: undefined, snoozeUntil: undefined, channels: undefined });

/**
 * @param {object} o
 * @param {ReturnType<import("./store.mjs").createEngineStore>} o.store
 * @param {ReturnType<import("./store.mjs").createTriggerLog>} o.log
 * @param {(symbol: string, expiry: string|null) => Promise<null|{symbol,expiry,spot,chain,ts,source,stale}>} o.getChain
 * @param {() => Promise<string[]|null>} [o.getBanList]
 * @param {() => Promise<string[]|null>} [o.getHolidays]
 * @param {(securityId: string) => null|{ltp,bid?,ask?}} [o.tickFor]
 * @param {(symbol: string) => number|null} [o.spotTick]
 */
export function createEngine({
  store,
  log,
  getChain,
  getBanList = async () => null,
  getHolidays = async () => null,
  quoteFromChain,
  marketFromChain,
  tickFor = () => null,
  spotTick = () => null,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  intervalMs = DEFAULT_INTERVAL_MS,
  disabled = false,
  logger = () => undefined,
}) {
  const saved = store.loadState() ?? {};
  const state = {
    enabled: saved.enabled !== false,
    webhookEnabled: saved.webhookEnabled === true,
    rules: Array.isArray(saved.rules) ? saved.rules : [],
    browserOnly: Array.isArray(saved.browserOnly) ? saved.browserOnly : [],
    paper: saved.paper ?? { positions: [], orders: [], pending: [], slippagePct: 0.5, syncedAt: null },
    alertsSyncedAt: saved.alertsSyncedAt ?? null,
  };
  const runtime = {
    memory: {},
    alertsSeenAt: null,
    paperActiveAt: null,
    lastEvalAt: null,
    lastWindow: null,
    lastError: null,
    lastFireAt: null,
    timer: null,
    running: false,
    busy: false,
  };
  const gate = createNotifyGate();

  const persist = () => {
    try {
      store.saveState({
        enabled: state.enabled, webhookEnabled: state.webhookEnabled, rules: state.rules, browserOnly: state.browserOnly,
        paper: state.paper, alertsSyncedAt: state.alertsSyncedAt,
      });
    } catch (e) {
      runtime.lastError = `Could not save engine state: ${String(e?.message || e).slice(0, 120)}`;
    }
  };

  const alertsBrowserOpen = (t = now()) => runtime.alertsSeenAt !== null && t - runtime.alertsSeenAt < BROWSER_IDLE_MS;
  const paperBrowserOpen = (t = now()) => runtime.paperActiveAt !== null && t - runtime.paperActiveAt < BROWSER_IDLE_MS;

  // ── Sync from the browser ──

  function syncAlerts(body) {
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new EngineInputError("body must be a JSON object");
    const res = validateRuleSet(body.rules);
    const ch = body.channels;
    if (ch && typeof ch === "object") {
      if (typeof ch.webhook === "boolean") state.webhookEnabled = ch.webhook;
      if (typeof ch.webhookUrl === "string") {
        if (ch.webhookUrl.trim() === "") store.setSecrets({ webhookUrl: null });
        else {
          const v = validateWebhookUrl(ch.webhookUrl);
          if (!v.ok) throw new EngineInputError(v.error);
          if (store.secrets().webhookUrl !== v.url) store.setSecrets({ webhookUrl: v.url });
        }
      }
    }
    // Re-arm crossing memory for rules that were edited, so they start from a fresh baseline.
    const before = new Map(state.rules.map((r) => [r.id, ruleSignature(r)]));
    const memory = {};
    for (const r of res.rules) if (before.get(r.id) === ruleSignature(r) && runtime.memory[r.id]) memory[r.id] = runtime.memory[r.id];
    runtime.memory = memory;
    state.rules = res.rules;
    state.browserOnly = res.browserOnly;
    const t = now();
    state.alertsSyncedAt = t;
    if (body.heartbeat !== false) runtime.alertsSeenAt = t;
    persist();
    return { accepted: res.rules.length, evaluated: res.evaluated, browserOnly: res.browserOnly, rejected: res.rejected, syncedAt: t };
  }

  function syncPaper(body) {
    const sync = validatePaperSync(body);
    const t = now();
    state.paper = mergePaperSync(state.paper, sync, t);
    runtime.paperActiveAt = sync.active ? t : null;
    persist();
    return { pendingFills: state.paper.pending, ratchets: paperRatchets(state.paper), watching: { positions: state.paper.positions.length, orders: state.paper.orders.length }, syncedAt: t };
  }

  function setEnabled(on) {
    state.enabled = !!on;
    persist();
    if (state.enabled) start();
    else stop();
    return status();
  }

  function setTelegram(body) {
    if (body?.clear === true) {
      store.setSecrets({ telegramToken: null, telegramChatId: null });
      return status();
    }
    const token = typeof body?.token === "string" ? body.token.trim() : "";
    const chatId = body?.chatId === undefined || body?.chatId === null ? "" : String(body.chatId).trim();
    const problem = validateTelegram({ token, chatId });
    if (problem) throw new EngineInputError(problem);
    store.setSecrets({ telegramToken: token, telegramChatId: chatId });
    return status();
  }

  async function testTelegram() {
    const s = store.secrets();
    if (!s.telegramToken || !s.telegramChatId) return { ok: false, error: "Save a bot token and chat id first." };
    const t = now();
    const event = { ts: t, title: "Option Hub test", message: "Background alerts are connected. Alerts will arrive here while the app is closed.", kind: "test" };
    const out = await sendTelegram({ token: s.telegramToken, chatId: s.telegramChatId, text: eventText(event, true) }, fetchImpl);
    await log.append({ id: `test:${t}`, kind: "test", ruleId: "test", symbol: "", ts: t, title: event.title, message: event.message, tone: "info", delivery: { telegram: out.ok ? "sent" : "failed" }, error: out.ok ? undefined : out.error }).catch(() => undefined);
    return out;
  }

  // ── Delivery ──

  async function deliver(event, { channels = {}, browserOpen = false } = {}) {
    const s = store.secrets();
    const wantTelegram = !!(s.telegramToken && s.telegramChatId) && channels.telegram !== false;
    const wantWebhook = !!(s.webhookUrl && state.webhookEnabled) && channels.webhook !== false && !browserOpen;
    const delivery = {
      telegram: wantTelegram ? "pending" : "off",
      webhook: !(s.webhookUrl && state.webhookEnabled) || channels.webhook === false ? "off" : browserOpen ? "browser" : "pending",
    };
    let error;
    if (wantTelegram || wantWebhook) {
      const verdict = gate.admit(event.id, event.ruleId, now());
      if (verdict !== "ok") {
        if (wantTelegram) delivery.telegram = verdict;
        if (wantWebhook) delivery.webhook = verdict;
      } else {
        const text = eventText(event);
        const [tg, wh] = await Promise.all([
          wantTelegram ? sendTelegram({ token: s.telegramToken, chatId: s.telegramChatId, text }, fetchImpl) : null,
          wantWebhook ? sendWebhook(s.webhookUrl, event, fetchImpl) : null,
        ]);
        if (tg) delivery.telegram = tg.ok ? "sent" : "failed";
        if (wh) delivery.webhook = wh.ok ? "sent" : "failed";
        error = [tg?.ok === false ? tg.error : null, wh?.ok === false ? wh.error : null].filter(Boolean).join(" ") || undefined;
      }
    }
    runtime.lastFireAt = event.ts;
    return log.append({ ...event, delivery, browserOpen, ...(error ? { error } : {}) });
  }

  // ── One evaluation cycle ──

  async function cycle() {
    const t = now();
    if (!state.enabled || disabled) return { ran: false, reason: disabled ? "disabled" : "off" };
    // Nothing to watch: no upstream call at all (not even the holiday calendar).
    if (!state.rules.some((r) => r.enabled) && !state.paper.positions.length && !state.paper.orders.length) return { ran: false, reason: "idle" };
    const holidays = await getHolidays().catch(() => null);
    const win = engineWindow(new Date(t), holidays);
    runtime.lastWindow = win;
    if (!win.open) return { ran: false, reason: win.reason };

    const enabledRules = state.rules.filter((r) => r.enabled);
    const paperActive = paperBrowserOpen(t);
    const needPaper = !paperActive && (state.paper.positions.length > 0 || state.paper.orders.length > 0);
    // Chains to read: nearest expiry for alert symbols, plus the expiries strike rules and the
    // paper book name. All come through the proxy's caches and queues (getChain).
    const wanted = new Map();
    for (const sym of chainSymbolsFor(enabledRules)) wanted.set(`${sym}@`, [sym, null]);
    for (const r of enabledRules) if (r.type === "strike_level") wanted.set(`${r.symbol}@${r.expiry}`, [r.symbol, r.expiry]);
    if (needPaper) for (const c of [...state.paper.positions, ...state.paper.orders]) wanted.set(`${c.symbol}@${c.expiry}`, [c.symbol, c.expiry]);

    const chains = new Map();
    const markets = {};
    for (const [key, [symbol, expiry]] of wanted) {
      try {
        const c = await getChain(symbol, expiry);
        if (!c) continue;
        chains.set(key, c);
        const live = spotTick(symbol);
        const spot = live && live > 0 ? live : c.spot;
        // A saved (stale) copy is never turned into alert context or a fill price.
        const m = c.stale ? null : marketFromChain({ symbol, expiry: c.expiry, spot, chain: c.chain, ts: c.ts });
        if (!m) continue;
        if (expiry === null) markets[symbol] = m;
        markets[`${symbol}@${c.expiry}`] = m;
        if (expiry !== null && !markets[symbol] && !wanted.has(`${symbol}@`)) markets[symbol] = m;
      } catch (e) {
        runtime.lastError = `${symbol}: ${String(e?.message || "chain unavailable").slice(0, 140)}`;
      }
    }
    const banList = enabledRules.some((r) => r.type === "ban_entry") ? await getBanList().catch(() => null) : null;

    const { events, state: memory } = evaluateServerRules(state.rules, { now: t, markets, banList }, runtime.memory);
    runtime.memory = memory;
    const browserOpen = alertsBrowserOpen(t);
    const byId = new Map(state.rules.map((r) => [r.id, r]));
    const fired = [];
    for (const e of events) fired.push(await deliver({ ...e, kind: "alert" }, { channels: byId.get(e.ruleId)?.channels, browserOpen }));

    let fills = [];
    if (needPaper) {
      const quoteFor = (c) => {
        const ch = chains.get(`${c.symbol}@${c.expiry}`);
        if (!ch || ch.stale) return null;
        return quoteFromChain(ch.chain, c.strike, c.type, ch.source, tickFor);
      };
      const res = evaluatePaper(state.paper, quoteFor, t);
      fills = res.fills;
      // Trailing stops move without a fill, so the advanced book is kept (and saved) either way.
      if (res.changed) {
        state.paper = res.book;
        persist();
      }
      if (fills.length) {
        for (const f of fills) {
          const d = describeFill(f);
          fired.push(await deliver({ id: f.id, kind: "paper", ruleId: `paper:${f.key}`, type: `paper_${f.kind}`, symbol: f.symbol, ts: t, ...d, fill: f }));
        }
      }
    }
    runtime.lastEvalAt = t;
    runtime.lastError = chains.size || wanted.size === 0 ? null : runtime.lastError;
    return { ran: true, markets: Object.keys(markets).length, events: events.length, fills: fills.length, fired };
  }

  async function tick() {
    if (runtime.busy) return { ran: false, reason: "busy" };
    runtime.busy = true;
    try {
      return await cycle();
    } catch (e) {
      runtime.lastError = String(e?.message || e).slice(0, 160);
      logger(`[engine] ${runtime.lastError}`);
      return { ran: false, reason: "error" };
    } finally {
      runtime.busy = false;
    }
  }

  function start() {
    if (runtime.running || disabled) return false;
    runtime.running = true;
    const loop = async () => {
      await tick();
      if (runtime.running) {
        runtime.timer = setTimeout(loop, intervalMs);
        runtime.timer.unref?.();
      }
    };
    runtime.timer = setTimeout(loop, 3000);
    runtime.timer.unref?.();
    return true;
  }

  function stop() {
    runtime.running = false;
    if (runtime.timer) clearTimeout(runtime.timer);
    runtime.timer = null;
  }

  function status() {
    const s = store.secrets();
    const t = now();
    let webhookHost = null;
    try { webhookHost = s.webhookUrl ? new URL(s.webhookUrl).host : null; } catch { webhookHost = null; }
    return {
      available: !disabled,
      enabled: state.enabled && !disabled,
      running: runtime.running,
      intervalSec: Math.round(intervalMs / 1000),
      window: runtime.lastWindow ?? engineWindow(new Date(t), null),
      lastEvalAt: runtime.lastEvalAt,
      lastFireAt: runtime.lastFireAt,
      lastError: runtime.lastError,
      alerts: {
        syncedAt: state.alertsSyncedAt,
        rules: state.rules.length,
        evaluated: state.rules.length - state.browserOnly.length,
        browserOnly: state.browserOnly.length,
        browserOpen: alertsBrowserOpen(t),
      },
      paper: {
        syncedAt: state.paper.syncedAt,
        positions: state.paper.positions.length,
        orders: state.paper.orders.length,
        pendingFills: state.paper.pending.length,
        browserOpen: paperBrowserOpen(t),
      },
      telegram: s.telegramToken && s.telegramChatId ? { configured: true, chat: maskChat(s.telegramChatId) } : { configured: false },
      webhook: { configured: !!s.webhookUrl, enabled: state.webhookEnabled, host: webhookHost },
    };
  }

  return { syncAlerts, syncPaper, setEnabled, setTelegram, testTelegram, tick, start, stop, status, readLog: (q) => log.read(q) };
}
