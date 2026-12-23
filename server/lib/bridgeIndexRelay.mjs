/**
 * API Bridge index feed for the browser relay on /ws.
 *
 * With the Bridge as the active source and no Dhan keys, this streams the index spots (NIFTY, BANKNIFTY,
 * FINNIFTY, MIDCPNIFTY, SENSEX, BANKEX, INDIA VIX) from the Bridge's WebSocket and re-keys every tick to the
 * Dhan index key the app already uses. Like the Zerodha relay (kiteIndexRelay.mjs), its ticks go to browsers
 * only: never to the server risk engine or the order guard.
 */
import { WebSocket } from "ws";
import { bridgeGet, bridgeHeaders, bridgeOrigin, toBridgeSymbol } from "../brokers/apibridge.mjs";
import { BrokerError } from "../brokers/contract.mjs";

/** A snapshot can hold an old price (market closed, feed just back); only recent ticks are relayed as live. */
export const MAX_TICK_AGE_MS = 10_000;
/** The Bridge sends a heartbeat every 15 s; silence for three of them means the socket is dead. */
const SILENCE_MS = 45_000;
const RETRY_MIN_MS = 1_000;
const RETRY_MAX_MS = 30_000;

const round2 = (n) => Math.round(n * 100) / 100;
const positive = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;

/** A Bridge tick as a Dhan-shaped index quote for the browser, or null when it must not be shown as live. */
export function toRelayTick(tick, ref, now = Date.now()) {
  if (!positive(tick?.ltp) || tick.broker === "demo") return null;
  if (!positive(tick.receivedAt) || now - tick.receivedAt > MAX_TICK_AGE_MS) return null;
  const out = { type: "quote", source: "bridge", exchangeSegment: "IDX_I", securityId: ref.securityId, key: `IDX_I:${ref.securityId}`, symbol: ref.symbol, ltp: tick.ltp, timestamp: now };
  for (const k of ["open", "high", "low"]) if (positive(tick[k])) out[k] = tick[k];
  if (positive(tick.close)) {
    out.close = tick.close;
    out.prevClose = tick.close;
    out.change = round2(tick.ltp - tick.close);
    out.changePercent = round2(((tick.ltp - tick.close) / tick.close) * 100);
  }
  return out;
}

/** createBridgeIndexRelay({ dhanIds, onTick, onStatus }) -> { start(creds), stop(), status() }. */
export function createBridgeIndexRelay({ dhanIds, onTick = () => {}, onStatus = () => {}, log = () => {}, Socket = WebSocket, health = (c) => bridgeGet(c, "/v1/health") } = {}) {
  const refs = new Map(Object.entries(dhanIds).map(([symbol, sid]) => [toBridgeSymbol(symbol), { symbol, securityId: Number(sid) }]));
  let creds = null;
  let socket = null;
  let generation = 0;
  let retryTimer = null;
  let silenceTimer = null;
  let delay = RETRY_MIN_MS;
  let state = { active: false, connected: false, reason: null };

  const setState = (next) => {
    const merged = { ...state, ...next };
    if (merged.active === state.active && merged.connected === state.connected && merged.reason === state.reason) return;
    state = merged;
    onStatus({ ...state });
  };

  function close() {
    generation++;
    clearTimeout(retryTimer);
    clearTimeout(silenceTimer);
    if (socket) {
      socket.removeAllListeners();
      socket.on("error", () => undefined); // terminate() while connecting emits 'error'
      socket.terminate();
    }
    socket = null;
  }

  function retry(reason) {
    close();
    setState({ connected: false, reason });
    retryTimer = setTimeout(() => void connect(), delay);
    retryTimer.unref?.();
    delay = Math.min(delay * 2, RETRY_MAX_MS);
  }

  /** Something only the user can fix (key, address): wait for new settings instead of retrying. */
  function halt(reason) {
    close();
    setState({ connected: false, reason });
  }

  async function connect() {
    const gen = ++generation;
    const current = () => gen === generation;
    let ws;
    try {
      await health(creds); // refuses a Bridge in demo mode: stream ticks do not say so themselves
      if (!current()) return;
      ws = new Socket(`${bridgeOrigin(creds.baseUrl).replace(/^http/, "ws")}/v1/stream`, { headers: bridgeHeaders(creds), handshakeTimeout: 10_000, maxPayload: 1024 * 1024, followRedirects: false });
    } catch (e) {
      if (!current()) return;
      // Demo mode or a broker session can change in the Bridge while we wait, so those are retried too.
      const fixHere = e instanceof BrokerError && (e.code === "BROKER_INPUT_INVALID" || e.code === "BRIDGE_KEY_REQUIRED" || e.code === "BRIDGE_FORBIDDEN");
      return fixHere ? halt(e.message) : retry(String(e?.message ?? e).slice(0, 160));
    }
    socket = ws;
    const accountsUp = new Map(); // broker account in the Bridge → its feed is up
    const onAccount = (m) => {
      if (m.broker === "demo") return;
      accountsUp.set(m.accountId, m.connected === true);
      const up = [...accountsUp.values()].some(Boolean);
      setState({ connected: up, reason: up ? null : "The broker feed in the API Bridge is down" });
    };
    const alive = () => {
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(() => current() && retry("The API Bridge feed went silent. Reconnecting…"), SILENCE_MS);
      silenceTimer.unref?.();
    };
    const relay = (tick) => {
      const ref = refs.get(tick?.symbol);
      const out = ref && toRelayTick(tick, ref);
      if (!out) return;
      delay = RETRY_MIN_MS;
      setState({ connected: true, reason: null });
      onTick(out);
    };
    ws.on("open", () => {
      alive();
      ws.send(JSON.stringify({ op: "subscribe", symbols: [...refs.keys()], mode: "quote", id: "indices" }));
      log("  🔌 API Bridge index feed connected");
    });
    ws.on("message", (raw) => {
      if (!current()) return;
      alive();
      let m;
      try {
        m = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (m?.type === "tick") relay(m);
      else if (m?.type === "snapshot" && Array.isArray(m.ticks)) m.ticks.forEach(relay);
      else if (m?.type === "status" && m.accountId) onAccount(m);
      else if (m?.type === "go_away") retry("The API Bridge closed the feed. Reconnecting…");
    });
    ws.on("unexpected-response", (_req, res) => {
      if (!current()) return;
      if (res.statusCode === 401 || res.statusCode === 403) halt("The API Bridge refused the key for its live feed.");
      else retry(`The API Bridge feed answered HTTP ${res.statusCode}`);
    });
    ws.on("error", () => current() && retry("The API Bridge feed is not reachable. Reconnecting…"));
    ws.on("close", () => current() && retry("The API Bridge feed closed. Reconnecting…"));
  }

  function start(next) {
    const same = creds && creds.baseUrl === next.baseUrl && creds.apiKey === next.apiKey;
    if (same && state.active) return;
    close();
    creds = { baseUrl: next.baseUrl, apiKey: next.apiKey };
    delay = RETRY_MIN_MS;
    setState({ active: true, connected: false, reason: "Connecting to the API Bridge…" });
    void connect();
  }

  function stop() {
    close();
    creds = null;
    setState({ active: false, connected: false, reason: null });
  }

  return { start, stop, status: () => ({ ...state }) };
}
