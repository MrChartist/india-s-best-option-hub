/**
 * Mr. Chartist API Bridge as a data source (gateway, not a broker).
 *
 * The Bridge (github.com/MrChartist/Api-Bridge) is a separate program on the user's computer that logs in to
 * their broker accounts once and serves every tool from one rate-limited connection. This adapter reads its
 * documented /v1 HTTP API and returns the same normalised shapes as every broker adapter, so the option chain,
 * expiries, quotes and candles work through whichever broker the Bridge is connected to.
 *
 * It is an HTTP client only: no Bridge code is copied here (the Bridge is AGPL-3.0, this project is not).
 *
 * Safety:
 *  - Read only. There are no order methods, and only the fixed GET paths below are ever called.
 *  - The Bridge gives same-computer callers access without a key, so the proxy must not become a way in for
 *    others: the address is limited to this computer (or hosts the owner lists in API_BRIDGE_ALLOWED_HOSTS), and
 *    proxy-server.mjs serves this adapter to trusted clients only.
 *  - A Bridge in demo mode is refused. Its prices are made up, and must never appear here as live.
 *  - Delayed, end-of-day or stale answers are returned with `stale: true` and their real time.
 */
import { BrokerError, BrokerInputError, brokerFetch, redactSecrets } from "./contract.mjs";

export const id = "apibridge";
export const DEFAULT_BRIDGE_URL = "http://127.0.0.1:4300";
/** Neither field is required: on the same computer the Bridge needs no key. */
export const credentialFields = ["baseUrl", "apiKey"];
export const capabilities = {
  auth: { kind: "apiKeyToken" },
  testConnection: true,
  expiries: true,
  optionChain: { greeks: "computed" },
  ltp: true,
  quotes: true,
  historical: true,
};

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const BSE_INDICES = new Set(["SENSEX", "BANKEX"]);
/** The Bridge queues reads behind the broker's own limits, so a chain can take longer than a direct call. */
const CHAIN_TIMEOUT_MS = 20_000;

/** The Bridge origin to call. Throws unless it is this computer or a host the owner allowed. */
export function bridgeOrigin(raw, env = process.env) {
  let u;
  try {
    u = new URL(String(raw || DEFAULT_BRIDGE_URL).trim());
  } catch {
    throw new BrokerInputError(`The Bridge address is not valid. Use ${DEFAULT_BRIDGE_URL}`);
  }
  if ((u.protocol !== "http:" && u.protocol !== "https:") || u.username || u.password || u.search || u.hash || u.pathname !== "/") {
    throw new BrokerInputError(`The Bridge address must look like ${DEFAULT_BRIDGE_URL}, with nothing after the port`);
  }
  const allowed = String(env.API_BRIDGE_ALLOWED_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  if (!LOOPBACK_HOSTS.has(u.hostname) && !allowed.includes(u.hostname)) {
    throw new BrokerInputError(`${u.hostname} is not this computer. The Bridge must run here, or its host must be allowed in the proxy's settings.`);
  }
  return u.origin;
}

/** Authorization header for the Bridge ({} on the same computer without a key). */
export function bridgeHeaders(creds) {
  const key = String(creds?.apiKey ?? "").trim();
  if (!key) return {};
  if (!/^[A-Za-z0-9._-]{8,200}$/.test(key)) throw new BrokerInputError("The Bridge key is not valid. Copy it again from the Bridge.");
  return { Authorization: `Bearer ${key}` };
}

/** App symbol ("NIFTY", "SENSEX", "RELIANCE") -> Bridge symbol ("NSE:NIFTY", "BSE:SENSEX", "NSE:RELIANCE"). */
export function toBridgeSymbol(symbol) {
  const s = String(symbol).toUpperCase();
  return `${BSE_INDICES.has(s) ? "BSE" : "NSE"}:${s}`;
}

const demoError = () =>
  new BrokerError("The API Bridge is in demo mode, so its prices are samples. Connect a broker in the Bridge to use it here.", { code: "BRIDGE_DEMO_MODE", statusCode: 422 });

function failure(status, body, secrets) {
  const code = typeof body?.code === "string" ? body.code : "";
  const detail = redactSecrets(typeof body?.detail === "string" ? body.detail : `HTTP ${status}`, secrets).slice(0, 180);
  if (status === 401) return new BrokerError("The API Bridge needs a valid key. Create a read-only key in the Bridge and paste it here.", { code: "BRIDGE_KEY_REQUIRED", statusCode: 422 });
  if (status === 403) return new BrokerError(`The API Bridge refused this key: ${detail}`, { code: "BRIDGE_FORBIDDEN", statusCode: 422 });
  if (code === "SESSION_EXPIRED") return new BrokerError("Your broker session in the API Bridge has ended. Log in again in the Bridge.", { code: "BRIDGE_SESSION_EXPIRED", statusCode: 422 });
  if (code === "NO_ACCOUNT") return new BrokerError("No broker is connected in the API Bridge yet. Add your account there first.", { code: "BRIDGE_NO_ACCOUNT", statusCode: 422 });
  return new BrokerError(`API Bridge: ${detail}`, { code: status === 429 ? "UPSTREAM_RATE_LIMIT" : "UPSTREAM_ERROR", statusCode: 502 });
}

/** GET one Bridge path. Returns the parsed body; refuses demo data. */
export async function bridgeGet(creds, path, params = {}, { timeoutMs } = {}) {
  const url = new URL(path, bridgeOrigin(creds?.baseUrl));
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  let res;
  try {
    res = await brokerFetch(url, { headers: { Accept: "application/json", ...bridgeHeaders(creds) } }, { label: "The API Bridge", timeoutMs });
  } catch (e) {
    if (e instanceof BrokerError) throw e;
    throw new BrokerError(`The API Bridge is not answering at ${url.origin}. Check that it is running.`, { code: "BRIDGE_UNREACHABLE", statusCode: 502 });
  }
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* handled below */
  }
  if (!res.ok) throw failure(res.status, body, [creds?.apiKey]);
  if (!body || typeof body !== "object") throw new BrokerError(`${url.origin} answered, but not like an API Bridge.`);
  if (body.demo === true || body.meta?.demo === true) throw demoError();
  return body;
}

/** `{ stale, cachedAt }` for an answer that is not a fresh real-time read, else {}. */
export function staleFlags(freshness) {
  const stale = !!freshness && (freshness.stale === true || (typeof freshness.class === "string" && freshness.class !== "realtime"));
  if (!stale) return {};
  const at = Date.parse(freshness.asOf);
  return { stale: true, cachedAt: Number.isFinite(at) ? at : null };
}

const numOrNull = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** One Bridge chain leg in the app's (Dhan-shaped) leg. Unknown values are left out, never sent as 0. */
function toLeg(leg) {
  if (!leg) return undefined;
  const out = {};
  const put = (k, v) => {
    if (numOrNull(v) !== null) out[k] = v;
  };
  put("last_price", leg.ltp);
  put("oi", leg.oi);
  put("oi_chg", leg.oiChange);
  put("volume", leg.volume);
  put("iv", leg.iv);
  for (const g of ["delta", "gamma", "theta", "vega"]) put(g, leg[g]);
  put("top_bid_price", leg.bid);
  put("top_ask_price", leg.ask);
  put("top_bid_quantity", leg.bidQty);
  put("top_ask_quantity", leg.askQty);
  put("previous_close_price", leg.close);
  return out;
}

export async function testConnection(creds) {
  try {
    const health = await bridgeGet(creds, "/v1/health");
    if (health.apiVersion !== "v1") return { status: "error", message: "Something answered at this address, but it is not an API Bridge." };
    // /v1/health needs no key and no broker, so also make one real read.
    const quote = await fetchLTP(creds, "NIFTY");
    return { status: "success", message: `API Bridge ${health.version} connected${quote.broker ? ` through ${quote.broker}` : ""}` };
  } catch (e) {
    return { status: "error", message: redactSecrets(e?.message ?? "Connection failed", [creds?.apiKey]).slice(0, 240) };
  }
}

// `backup: false` everywhere: only the user's own broker answers. The app has its own labelled NSE and Yahoo fallbacks.

export async function fetchExpiryList(creds, symbol) {
  const { data } = await bridgeGet(creds, "/v1/expiries", { underlying: symbol, backup: false });
  return { status: "success", data: [...(data?.expiries ?? [])].sort() };
}

export async function fetchOptionChain(creds, symbol, expiry) {
  const exp = expiry || (await fetchExpiryList(creds, symbol)).data[0];
  if (!exp) throw new BrokerError(`The API Bridge lists no expiries for ${symbol}`);
  const { data } = await bridgeGet(creds, "/v1/optionchain", { underlying: symbol, expiry: exp, backup: false }, { timeoutMs: CHAIN_TIMEOUT_MS });
  const oc = {};
  for (const r of data?.rows ?? []) if (r?.strike > 0) oc[String(r.strike)] = { ce: toLeg(r.ce), pe: toLeg(r.pe) };
  return { status: "success", data: { oc, last_price: numOrNull(data?.underlyingLtp) ?? 0 }, expiry: data?.expiry ?? exp, ...staleFlags(data?.freshness) };
}

export async function fetchLTP(creds, symbol) {
  const { data, errors } = await bridgeGet(creds, "/v1/ltp", { symbols: toBridgeSymbol(symbol), backup: false });
  const row = data?.[0];
  if (!(row?.ltp > 0)) throw new BrokerError(`API Bridge: ${String(errors?.[0]?.message ?? `no price for ${symbol}`).slice(0, 180)}`);
  return { status: "success", data: { last_price: row.ltp }, broker: row.freshness?.broker ?? null, ...staleFlags(row.freshness) };
}

const refSymbol = (ref) => (ref.token.includes(":") ? ref.token : `${ref.exchange}:${ref.token}`);

export async function fetchQuotes(creds, refs) {
  const bySymbol = new Map(refs.map((r) => [refSymbol(r), r]));
  const { data } = await bridgeGet(creds, "/v1/quotes", { symbols: [...bySymbol.keys()].join(","), backup: false });
  const out = [];
  for (const q of data ?? []) {
    const ref = bySymbol.get(q.symbol);
    if (!ref || !(q.ltp > 0)) continue;
    const row = { token: ref.token, exchange: ref.exchange, ltp: q.ltp };
    for (const k of ["open", "high", "low", "close", "volume", "oi", "bid", "ask"]) row[k] = numOrNull(q[k]);
    out.push({ ...row, ...staleFlags(q.freshness) });
  }
  return { status: "success", data: out };
}

export async function fetchHistorical(creds, { instrument, interval, from, to }) {
  const { data } = await bridgeGet(
    creds,
    "/v1/history",
    { symbol: refSymbol(instrument), interval, from: from.replace(" ", "T"), to: to.replace(" ", "T"), backup: false },
    { timeoutMs: CHAIN_TIMEOUT_MS },
  );
  const candles = (data?.candles ?? []).map((c) => ({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close, volume: numOrNull(c.volume) ?? 0 }));
  return { status: "success", data: candles, ...staleFlags(data?.freshness) };
}
