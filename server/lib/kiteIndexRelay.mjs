/**
 * Zerodha (Kite) index feed for the browser relay on /ws (issue #10).
 *
 * The /ws relay speaks Dhan keys ("IDX_I:13"). When the browser has saved Zerodha keys and no Dhan
 * keys, this module streams the index spots (NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, SENSEX, BANKEX,
 * INDIA VIX) from the Kite WebSocket and re-keys every tick to the Dhan index key, so the header
 * ticker, dashboard and every other index consumer work unchanged.
 *
 * Scope: index spots only. Option and futures ticks on /ws are keyed by Dhan security IDs, which
 * have no Kite equivalent without a contract-level map; those pages keep polling the Zerodha REST
 * chain. Ticks from here go to browsers only: never into the server risk engine or the order guard,
 * which act on Dhan data alone.
 *
 * Index instrument tokens are looked up in today's Kite instrument dump (INDICES rows of the NSE and
 * BSE dumps) by tradingsymbol, not hard-coded.
 */

import { getInstrumentMaster, SPOT_TICKER } from "../brokers/zerodhaInstruments.mjs";
import { createFeed as createKiteFeed } from "../brokers/zerodhaFeed.mjs";

/** App index symbol -> "EXCHANGE:tradingsymbol" in the Kite dumps. */
export const KITE_INDEX_TICKERS = { ...SPOT_TICKER, INDIAVIX: "NSE:INDIA VIX" };

/**
 * Resolve the Kite instrument token of each index the relay knows (`dhanIds`: symbol -> Dhan IDX_I id).
 * @returns {Promise<Array<{ token: string, exchange: string, symbol: string, securityId: number }>>}
 */
export async function resolveKiteIndexRefs(creds, dhanIds, { loadMaster = getInstrumentMaster } = {}) {
  const wanted = Object.entries(KITE_INDEX_TICKERS).filter(([symbol]) => dhanIds[symbol] !== undefined);
  const exchanges = [...new Set(wanted.map(([, t]) => t.split(":")[0]))];
  const dumps = new Map();
  for (const ex of exchanges) {
    try {
      dumps.set(ex, await loadMaster(creds, ex));
    } catch {
      dumps.set(ex, []); // one exchange failing (e.g. no BSE access) must not drop the others
    }
  }
  const refs = [];
  for (const [symbol, ticker] of wanted) {
    const [exchange, tradingsymbol] = [ticker.slice(0, ticker.indexOf(":")), ticker.slice(ticker.indexOf(":") + 1)];
    const row = (dumps.get(exchange) || []).find((r) => r.segment === "INDICES" && r.tradingsymbol === tradingsymbol);
    if (row?.instrument_token)
      refs.push({ token: String(row.instrument_token), exchange, symbol, securityId: Number(dhanIds[symbol]) });
  }
  return refs;
}

const round2 = (n) => Math.round(n * 100) / 100;

/** A Kite feed tick re-keyed as a Dhan-shaped index quote for the browser. */
export function toRelayTick(tick, ref, now = Date.now()) {
  const out = {
    type: "quote",
    source: "zerodha",
    exchangeSegment: "IDX_I",
    securityId: ref.securityId,
    key: `IDX_I:${ref.securityId}`,
    symbol: ref.symbol,
    ltp: tick.ltp,
    timestamp: now,
  };
  for (const k of ["open", "high", "low"]) if (Number.isFinite(tick[k]) && tick[k] > 0) out[k] = tick[k];
  // Kite's `close` on a tick is the previous session's close.
  if (Number.isFinite(tick.close) && tick.close > 0) {
    out.close = tick.close;
    out.prevClose = tick.close;
    out.change = round2(tick.ltp - tick.close);
    out.changePercent = round2(((tick.ltp - tick.close) / tick.close) * 100);
  }
  return out;
}

/**
 * createKiteIndexRelay({ dhanIds, onTick, onStatus }) -> { start(creds), stop(), status() }.
 * `start` with the same credentials is a no-op; new credentials replace the running feed.
 */
export function createKiteIndexRelay({
  dhanIds,
  onTick = () => {},
  onStatus = () => {},
  createFeed = createKiteFeed,
  resolveRefs = resolveKiteIndexRefs,
  log = () => {},
} = {}) {
  let feed = null;
  let creds = null;
  let generation = 0;
  let resolving = false; // a token lookup is in flight
  let state = { active: false, connected: false, reason: null };

  const setState = (next) => {
    state = { ...state, ...next };
    onStatus({ ...state });
  };

  const closeFeed = () => {
    if (feed) {
      try {
        feed.close();
      } catch {
        /* ignore */
      }
    }
    feed = null;
  };

  async function start(next) {
    if (!next?.apiKey || !next?.accessToken) return stop();
    // Same keys: a no-op only while a feed is running or a lookup is in flight. After a failed or
    // empty lookup, the browser's next configure (reconnect, saved keys) retries.
    const same = creds && creds.apiKey === next.apiKey && creds.accessToken === next.accessToken;
    if (same && (feed || resolving)) return;
    closeFeed();
    creds = { apiKey: next.apiKey, accessToken: next.accessToken };
    const gen = ++generation;
    setState({ active: true, connected: false, reason: "Looking up Zerodha index tokens…" });
    let refs;
    resolving = true;
    try {
      refs = await resolveRefs(creds, dhanIds);
    } catch (e) {
      if (gen !== generation) return;
      return setState({
        connected: false,
        reason: `Zerodha instrument lookup failed: ${String(e?.message ?? e).slice(0, 100)}`,
      });
    } finally {
      if (gen === generation) resolving = false; // a newer start owns the flag otherwise
    }
    if (gen !== generation) return; // replaced or stopped while resolving
    if (!refs.length)
      return setState({
        connected: false,
        reason: "Zerodha returned no index instruments. Check the API key and access token.",
      });
    const byToken = new Map(refs.map((r) => [r.token, r]));
    try {
      feed = createFeed(creds, {
        onTick: (t) => {
          const ref = byToken.get(String(t.token));
          if (ref && gen === generation) onTick(toRelayTick(t, ref));
        },
        onStatus: (s) => {
          if (gen === generation)
            setState({ connected: !!s.connected, reason: s.connected ? null : (s.reason ?? null) });
        },
      });
      feed.subscribe(refs.map(({ token, exchange }) => ({ token, exchange })));
      log(`  🔌 Zerodha index feed: ${refs.map((r) => r.symbol).join(", ")}`);
    } catch (e) {
      feed = null;
      setState({ connected: false, reason: String(e?.message ?? e).slice(0, 120) });
    }
  }

  function stop() {
    generation++;
    resolving = false;
    closeFeed();
    const wasActive = state.active;
    creds = null;
    state = { active: false, connected: false, reason: null };
    if (wasActive) onStatus({ ...state });
  }

  return { start, stop, status: () => ({ ...state }) };
}
