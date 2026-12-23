/**
 * Market data fetchers and parsers.
 *
 * All network calls go through src/lib/api/proxyClient.ts. Parsers are pure and accept the
 * loosely-typed upstream DTOs from src/lib/types/market.ts.
 */
import type { ExpiryDate, IndexData } from "./mockData";
import { API_BRIDGE_ID, getActiveBroker, getBrokerInfo } from "./brokerConfig";
import { calendarDaysBetween, formatDateIST, getDividendYield, istDateString, normalizeExpiry, solveChainGreeks } from "@/lib/options";
import { markOIChangeUnknown } from "@/lib/oiUtils";
import {
  PROXY_BASE,
  dhanHeaders,
  markProxyOffline,
  markProxyOnline,
  proxyFetchJSON,
  proxyGet,
  shouldTryProxy,
  type ProxyEnvelope,
} from "@/lib/api/proxyClient";
import type {
  ChainMultiDTO,
  ColumnarCandlesDTO,
  DhanExpiryListDTO,
  DhanOptionChainDTO,
  DhanOptionLegDTO,
  InstrumentMasterDTO,
  LiveOptionChainResult,
  NSEAllIndicesDTO,
  NSEEquityDerivativesDTO,
  NSEFiiDiiRowDTO,
  NSEIndexRowDTO,
  NSEMarketStatusDTO,
  NSEOptionChainDTO,
  NSEOptionLegDTO,
  OptionDataExt,
  OptionLegDataExt,
  ParsedOptionChain,
  ProxyHealthDTO,
} from "@/lib/types/market";

export { PROXY_BASE };

// ── Small numeric helpers ──

function num(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v === "string") {
    const n = parseFloat(v.replace(/,/g, ""));
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function optNum(v: unknown): number | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const n = num(v);
  return Number.isFinite(n) ? n : undefined;
}

const round2 = (x: number) => Math.round(x * 100) / 100;

// ── Expiry helpers ──

/** Build an ExpiryDate with an ISO value, an IST label and calendar days to expiry. */
export function toExpiryDate(raw: string, now: Date = new Date()): ExpiryDate | null {
  const iso = normalizeExpiry(raw, now);
  if (!iso) return null;
  const days = Math.max(0, calendarDaysBetween(istDateString(now), iso));
  return { label: formatDateIST(iso), value: iso, daysToExpiry: Number.isFinite(days) ? days : 0 };
}

export function toExpiryDates(list: string[] | undefined, now: Date = new Date()): ExpiryDate[] {
  const seen = new Set<string>();
  const out: ExpiryDate[] = [];
  for (const raw of list ?? []) {
    const e = toExpiryDate(String(raw), now);
    if (e && !seen.has(e.value)) {
      seen.add(e.value);
      out.push(e);
    }
  }
  return out.sort((a, b) => (a.value < b.value ? -1 : 1));
}

// ── Raw proxy fetchers (legacy, non-envelope routes) ──

function fetchDhanProxy<T>(endpoint: string, params?: Record<string, string>): Promise<T> {
  return proxyFetchJSON<T>("/api/dhan-proxy", { endpoint, ...params });
}

/**
 * NSE through the proxy. 8 s, not the default 15 s: when www.nseindia.com tarpits a network the
 * proxy can take its own warm-up plus API timeout to answer, and every caller has a Dhan or saved
 * fallback that should not wait that long (indices, VIX and F&O quotes sat on skeletons for 15 s).
 */
function fetchNSEProxy<T>(endpoint: string, params?: Record<string, string | undefined>): Promise<T> {
  return proxyFetchJSON<T>("/api/nse-proxy", { endpoint, ...params }, { withDhan: false, timeoutMs: 8000 });
}

/**
 * A legacy-route result with the proxy's last-good flags. On an upstream failure /api/nse-proxy
 * answers 200 with the last saved copy (up to 18 h old) marked
 * `{ stale: true, cachedAt }`; callers must not label that copy live.
 */
export interface Stamped<T> {
  data: T;
  stale: boolean;
  cachedAt: number | null;
}

/** Read the last-good flags from a legacy proxy body. */
export function legacyStamp(raw: unknown): { stale: boolean; cachedAt: number | null } {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as { stale?: unknown; cachedAt?: unknown }) : {};
  const cachedAt = typeof o.cachedAt === "number" && Number.isFinite(o.cachedAt) ? o.cachedAt : null;
  return { stale: o.stale === true, cachedAt };
}

// ── Generic multi-broker proxy (server/brokers/registry.mjs) ──

/** UTF-8 safe base64 of a credential map, for the x-broker-credentials header. */
export function encodeCredsHeader(values: Record<string, string>): string {
  const bytes = new TextEncoder().encode(JSON.stringify(values));
  let binary = "";
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary);
}

/** The active broker when it is an integrated non-Dhan broker (its data goes through /api/broker-proxy). */
function activeOtherBroker(): { brokerId: string; values: Record<string, string> } | null {
  const active = getActiveBroker();
  if (!active || active.brokerId === "dhan") return null;
  return getBrokerInfo(active.brokerId)?.integrated ? active : null;
}

async function fetchBrokerProxy<T>(broker: { brokerId: string; values: Record<string, string> }, endpoint: string, params: Record<string, string>): Promise<T> {
  // proxyFetchJSON only attaches x-dhan-* headers; the broker's own keys travel in x-broker-credentials.
  if (!shouldTryProxy()) throw new Error("Proxy unreachable");
  const qp = new URLSearchParams({ broker: broker.brokerId, endpoint, ...params });
  const res = await fetch(`${PROXY_BASE}/api/broker-proxy?${qp.toString()}`, {
    headers: { Accept: "application/json", "x-broker-credentials": encodeCredsHeader(broker.values) },
  });
  markProxyOnline();
  if (!res.ok) throw new Error(`Broker proxy ${res.status}`);
  return (await res.json()) as T;
}

/** The API Bridge when it is the active source, else null. */
function activeBridge(): { brokerId: string; values: Record<string, string> } | null {
  const active = activeOtherBroker();
  return active?.brokerId === API_BRIDGE_ID ? active : null;
}

/** Test a broker connection with arbitrary (possibly unsaved) credential values (Broker settings). */
export async function testBrokerConnection(brokerId: string, values: Record<string, string>): Promise<{ status: string; message: string }> {
  let res: Response;
  try {
    const signal = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(20000) : undefined;
    res = await fetch(`${PROXY_BASE}/api/broker-test-connection?${new URLSearchParams({ broker: brokerId })}`, {
      headers: { "x-broker-credentials": encodeCredsHeader(values) },
      signal,
    });
  } catch {
    markProxyOffline("offline");
    return { status: "error", message: "Proxy not reachable. Run the Option Hub proxy on this computer (see Setup)." };
  }
  markProxyOnline();
  try {
    const body = (await res.json()) as { status?: string; message?: string; reason?: string };
    return { status: body.status || (res.ok ? "success" : "error"), message: body.message || body.reason || "" };
  } catch {
    return { status: "error", message: `The proxy answered with HTTP ${res.status} but no readable result.` };
  }
}

export type BrokerSessionLoginResult =
  | { status: "success"; session: Record<string, string>; expiresAt: number }
  | { status: "error"; message: string; code?: string };

/**
 * Open a session for a session-login broker. `secrets` (password/PIN + the current 6-digit TOTP code)
 * are sent once in a POST body to the local proxy and never stored; only the returned session is.
 */
export async function loginBrokerSession(
  brokerId: string,
  values: Record<string, string>,
  secrets: Record<string, string>,
): Promise<BrokerSessionLoginResult> {
  let res: Response;
  try {
    const signal = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(30000) : undefined;
    res = await fetch(`${PROXY_BASE}/api/broker-session-login?${new URLSearchParams({ broker: brokerId })}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ values, secrets }),
      cache: "no-store",
      signal,
    });
  } catch {
    markProxyOffline("offline");
    return { status: "error", message: "Proxy not reachable. Run the Option Hub proxy on this computer (see Setup)." };
  }
  markProxyOnline();
  try {
    const body = (await res.json()) as { status?: string; session?: Record<string, string>; expiresAt?: number; message?: string; reason?: string; code?: string };
    if (res.ok && body.status === "success" && body.session && typeof body.expiresAt === "number") {
      return { status: "success", session: body.session, expiresAt: body.expiresAt };
    }
    return { status: "error", message: body.message || body.reason || `Login failed (HTTP ${res.status})`, code: body.code };
  } catch {
    return { status: "error", message: `The proxy answered with HTTP ${res.status} but no readable result.` };
  }
}

// ── Parse Dhan Option Chain ──

const EMPTY_LEG: OptionLegDataExt = { ltp: 0, oi: 0, oiChange: 0, volume: 0, iv: 0, delta: 0, gamma: 0, theta: 0, vega: 0, bidPrice: 0, askPrice: 0 };

function parseDhanLeg(leg: DhanOptionLegDTO | undefined): OptionLegDataExt {
  if (!leg) return { ...EMPTY_LEG };
  const g = leg.greeks ?? {};
  const ltp = num(leg.last_price ?? leg.ltp);
  const oi = num(leg.oi);
  const prevClose = optNum(leg.previous_close_price ?? leg.close);
  const out: OptionLegDataExt = {
    ltp,
    oi,
    oiChange: 0,
    volume: num(leg.volume),
    iv: num(leg.implied_volatility ?? leg.iv),
    delta: num(g.delta ?? leg.delta),
    gamma: num(g.gamma ?? leg.gamma),
    theta: num(g.theta ?? leg.theta),
    vega: num(g.vega ?? leg.vega),
    bidPrice: num(leg.top_bid_price ?? leg.best_bid_price ?? leg.bid_price),
    askPrice: num(leg.top_ask_price ?? leg.best_ask_price ?? leg.ask_price),
  };
  // Missing is not zero: without oi_chg or previous_oi the OI change is unknown (shown as "—").
  const oiChg = optNum(leg.oi_chg);
  const prevOi = optNum(leg.previous_oi);
  if (oiChg !== undefined) out.oiChange = oiChg;
  else if (prevOi !== undefined) out.oiChange = oi - prevOi;
  else markOIChangeUnknown(out);
  if (prevClose !== undefined && prevClose > 0) {
    out.prevClose = prevClose;
    if (ltp > 0) {
      out.change = round2(ltp - prevClose);
      out.pChange = round2(((ltp - prevClose) / prevClose) * 100);
    }
  }
  const bq = optNum(leg.top_bid_quantity);
  const aq = optNum(leg.top_ask_quantity);
  if (bq !== undefined) out.bidQty = bq;
  if (aq !== undefined) out.askQty = aq;
  if (leg.security_id !== undefined && leg.security_id !== null && String(leg.security_id) !== "") out.securityId = String(leg.security_id);
  return out;
}

export function parseDhanOptionChain(raw: DhanOptionChainDTO | null | undefined): ParsedOptionChain {
  const oc = raw?.data?.oc ?? {};
  const spotPrice = num(raw?.data?.last_price);
  let totalCEOI = 0;
  let totalPEOI = 0;
  const chain: OptionDataExt[] = [];
  for (const strikeStr of Object.keys(oc)) {
    const strike = parseFloat(strikeStr);
    if (!Number.isFinite(strike) || strike <= 0) continue;
    const legs = oc[strikeStr] ?? {};
    const ce = parseDhanLeg(legs.ce);
    const pe = parseDhanLeg(legs.pe);
    totalCEOI += ce.oi;
    totalPEOI += pe.oi;
    chain.push({ strikePrice: strike, ce, pe });
  }
  chain.sort((a, b) => a.strikePrice - b.strikePrice);
  return { chain, spotPrice, totalCEOI, totalPEOI };
}

// ── Parse NSE Indices ──

const INDEX_SYMBOL_MAP: Record<string, string> = {
  "NIFTY 50": "NIFTY",
  "NIFTY BANK": "BANKNIFTY",
  "NIFTY FINANCIAL SERVICES": "FINNIFTY",
  "NIFTY FIN SERVICE": "FINNIFTY",
  "NIFTY MIDCAP SELECT": "MIDCPNIFTY",
  "NIFTY MID SELECT": "MIDCPNIFTY",
};

export function parseNSEIndices(raw: NSEAllIndicesDTO | null | undefined): IndexData[] {
  if (!raw?.data || !Array.isArray(raw.data)) return [];
  const out: IndexData[] = [];
  const seen = new Set<string>();
  for (const d of raw.data) {
    const name = d.index ?? "";
    const symbol = INDEX_SYMBOL_MAP[name];
    if (!symbol || seen.has(symbol)) continue;
    seen.add(symbol);
    const last = num(d.last);
    out.push({
      name,
      symbol,
      ltp: last,
      change: num(d.variation),
      changePercent: num(d.percentChange),
      high: num(d.high) || last,
      low: num(d.low) || last,
      open: num(d.open) || last,
      prevClose: num(d.previousClose) || last,
    });
  }
  return out;
}

// ── Parse NSE Option Chain (legacy and v3 shapes) ──

function parseNSELeg(leg: NSEOptionLegDTO | undefined): OptionLegDataExt {
  if (!leg) return { ...EMPTY_LEG };
  const ltp = num(leg.lastPrice);
  const change = optNum(leg.change);
  const pChange = optNum(leg.pChange ?? leg.pchange);
  const out: OptionLegDataExt = {
    ltp,
    oi: num(leg.openInterest),
    oiChange: num(leg.changeinOpenInterest),
    volume: num(leg.totalTradedVolume),
    iv: num(leg.impliedVolatility),
    delta: 0,
    gamma: 0,
    theta: 0,
    vega: 0,
    bidPrice: num(leg.bidprice),
    askPrice: num(leg.askPrice),
  };
  if (change !== undefined) {
    out.change = round2(change);
    if (ltp > 0) out.prevClose = round2(ltp - change);
  }
  if (pChange !== undefined) out.pChange = round2(pChange);
  const bq = optNum(leg.bidQty);
  const aq = optNum(leg.askQty);
  if (bq !== undefined) out.bidQty = bq;
  if (aq !== undefined) out.askQty = aq;
  if (leg.identifier) out.securityId = leg.identifier;
  return out;
}

export function parseNSEOptionChain(
  raw: NSEOptionChainDTO | null | undefined,
  selectedExpiry?: string,
): ParsedOptionChain & { expiries: ExpiryDate[]; expiry: string } {
  const records = raw?.records;
  if (!records?.data || !Array.isArray(records.data)) {
    return { chain: [], spotPrice: 0, expiries: [], expiry: "", totalCEOI: 0, totalPEOI: 0 };
  }
  const rowExpiry = (r: { expiryDate?: string; expiryDates?: string }) => normalizeExpiry(r.expiryDate ?? r.expiryDates ?? "");
  const expiryRaw = records.expiryDates && records.expiryDates.length > 0 ? records.expiryDates : records.data.map((r) => r.expiryDate ?? r.expiryDates ?? "");
  const expiries = toExpiryDates(expiryRaw);
  const wanted = selectedExpiry ? normalizeExpiry(selectedExpiry) : "";
  const expiry = wanted && expiries.some((e) => e.value === wanted) ? wanted : expiries[0]?.value ?? "";

  let spotPrice = num(records.underlyingValue);
  let totalCEOI = 0;
  let totalPEOI = 0;
  const byStrike = new Map<number, OptionDataExt>();
  for (const item of records.data) {
    if (expiry && rowExpiry(item) !== expiry) continue;
    const strike = num(item.strikePrice);
    if (!(strike > 0)) continue;
    if (!spotPrice) spotPrice = num(item.CE?.underlyingValue) || num(item.PE?.underlyingValue);
    const ce = parseNSELeg(item.CE);
    const pe = parseNSELeg(item.PE);
    totalCEOI += ce.oi;
    totalPEOI += pe.oi;
    byStrike.set(strike, { strikePrice: strike, ce, pe });
  }
  const chain = [...byStrike.values()].sort((a, b) => a.strikePrice - b.strikePrice);
  // Prefer NSE's own filtered totals only when they describe the same expiry we parsed.
  const ftCE = num(raw?.filtered?.CE?.totOI);
  const ftPE = num(raw?.filtered?.PE?.totOI);
  const useFiltered = (!selectedExpiry || expiry === expiries[0]?.value) && ftCE > 0 && ftPE > 0;
  return {
    chain,
    spotPrice,
    expiries,
    expiry,
    totalCEOI: useFiltered ? ftCE : totalCEOI,
    totalPEOI: useFiltered ? ftPE : totalPEOI,
  };
}

// ── Option chain: Dhan (primary) → NSE (fallback) ──

async function fetchDhanChain(symbol: string, expiry?: string, priority: ChainPriority = "focus"): Promise<LiveOptionChainResult | null> {
  const params: Record<string, string> = { symbol };
  if (expiry) params.expiry = expiry;
  // Only the non-default lane is sent, as a query value: no extra CORS header for either proxy.
  if (priority === "background") params.priority = "background";
  const raw = await fetchDhanProxy<DhanOptionChainDTO>("option-chain", params);
  if (raw?.status !== "success") return null;
  const parsed = parseDhanOptionChain(raw);
  if (parsed.chain.length === 0) return null; // empty "success" is not a result
  let expiries: ExpiryDate[] = [];
  try {
    expiries = (await fetchExpiryList(symbol)).list;
  } catch {
    /* chain is still useful without the list */
  }
  const stale = !!(raw.stale || raw.afterHours);
  const chainExpiry = normalizeExpiry(raw.expiry ?? expiry ?? "") || expiries[0]?.value || "";
  return {
    ...parsed,
    // One IV model everywhere: Dhan's spot-based IVs split calls from puts at the same strike.
    chain: solveChainGreeks(parsed.chain, { spot: parsed.spotPrice, expiry: chainExpiry, q: getDividendYield(symbol) }),
    expiries,
    expiry: chainExpiry,
    source: "dhan",
    afterHours: !!raw.afterHours,
    stale,
    cachedAt: raw.cachedAt ?? null,
    asOf: stale && raw.cachedAt ? raw.cachedAt : Date.now(),
  };
}

async function fetchNSEChain(symbol: string, expiry?: string): Promise<LiveOptionChainResult | null> {
  const raw = await fetchNSEProxy<NSEOptionChainDTO>("option-chain", { symbol, expiry: expiry ? normalizeExpiry(expiry) || expiry : undefined });
  const parsed = parseNSEOptionChain(raw, expiry);
  if (parsed.chain.length === 0) return null;
  const stale = !!raw?.stale;
  return {
    ...parsed,
    source: "nse",
    afterHours: stale,
    stale,
    cachedAt: raw?.cachedAt ?? null,
    asOf: stale && raw?.cachedAt ? raw.cachedAt : Date.now(),
  };
}

/** Option chain from the active non-Dhan broker. Every broker module normalises to Dhan's shape. */
async function fetchOtherBrokerChain(
  broker: { brokerId: string; values: Record<string, string> },
  symbol: string,
  expiry?: string,
): Promise<LiveOptionChainResult | null> {
  const params: Record<string, string> = { symbol };
  if (expiry) params.expiry = expiry;
  const raw = await fetchBrokerProxy<DhanOptionChainDTO>(broker, "option-chain", params);
  if (raw?.status !== "success") return null;
  const parsed = parseDhanOptionChain(raw);
  if (parsed.chain.length === 0) return null;
  let expiries: ExpiryDate[] = [];
  try {
    const list = await fetchBrokerProxy<DhanExpiryListDTO>(broker, "expiry-list", { symbol });
    expiries = toExpiryDates(list?.data);
  } catch {
    /* chain is still useful without the list */
  }
  const stale = !!(raw.stale || raw.afterHours);
  const chainExpiry = normalizeExpiry(raw.expiry ?? expiry ?? "") || expiries[0]?.value || "";
  const isBridge = broker.brokerId === API_BRIDGE_ID;
  return {
    ...parsed,
    // The Bridge's IVs come from whichever broker it reads: solve them like Dhan's and NSE's.
    ...(isBridge && parsed.spotPrice > 0 ? { chain: solveChainGreeks(parsed.chain, { spot: parsed.spotPrice, expiry: chainExpiry, q: getDividendYield(symbol) }) } : {}),
    expiries,
    expiry: chainExpiry,
    // Other brokers' chains are Dhan-shaped and labelled so; the API Bridge has its own label.
    source: isBridge ? "bridge" : "dhan",
    afterHours: !!raw.afterHours,
    stale,
    cachedAt: raw.cachedAt ?? null,
    asOf: stale && raw.cachedAt ? raw.cachedAt : Date.now(),
  };
}

/**
 * Live option chain. An active, integrated non-Dhan broker is tried first (that is the point of
 * connecting your own broker). Dhan is accepted only when it returns a non-empty chain. Stale
 * (last-good / after-hours) copies from the broker, Dhan and NSE are kept as fallbacks, and the
 * newest of them is returned (still marked stale) when no source answers fresh. Throws when every
 * source fails.
 */
/**
 * Queue lane on the proxy's Dhan option-chain queue (1 request per 3 s): "focus" for the chain the
 * user is looking at, "background" for summary tiles and other off-screen consumers.
 */
export type ChainPriority = "focus" | "background";

export async function fetchLiveOptionChain(symbol: string, expiry?: string, opts: { priority?: ChainPriority } = {}): Promise<LiveOptionChainResult> {
  const sym = symbol.toUpperCase();
  const other = activeOtherBroker();
  let broker: LiveOptionChainResult | null = null;
  if (other) {
    try {
      broker = await fetchOtherBrokerChain(other, sym, expiry);
      if (broker && !broker.stale) return broker;
    } catch {
      /* fall through to Dhan / NSE */
    }
  }
  let dhan: LiveOptionChainResult | null = null;
  try {
    dhan = await fetchDhanChain(sym, expiry, opts.priority);
    if (dhan && !dhan.stale) return dhan;
  } catch {
    /* fall through to NSE */
  }
  let nse: LiveOptionChainResult | null = null;
  let nseError: unknown = null;
  try {
    nse = await fetchNSEChain(sym, expiry);
    if (nse && !nse.stale) return nse;
  } catch (e) {
    nseError = e;
  }
  const newest = newestStaleChain([broker, dhan, nse]);
  if (newest) return newest;
  throw nseError instanceof Error ? nseError : new Error(`No option chain available for ${sym}`);
}

/** Newest of the stale chain copies (by cachedAt, else asOf); earlier entries win ties. */
function newestStaleChain(candidates: Array<LiveOptionChainResult | null>): LiveOptionChainResult | null {
  const time = (c: LiveOptionChainResult) => c.cachedAt ?? c.asOf ?? 0;
  let best: LiveOptionChainResult | null = null;
  for (const c of candidates) {
    if (!c) continue;
    if (!best || time(c) > time(best)) best = c;
  }
  return best ? { ...best, stale: true } : null;
}

export interface ExpiryListResult {
  list: ExpiryDate[];
  /** Which source answered: the API Bridge when active, then Dhan, then the NSE option chain. */
  source: "dhan" | "bridge" | "nse";
}

/** Expiry list from the API Bridge (when active) or Dhan, normalised to ISO. Falls back to the NSE chain's list. */
export async function fetchExpiryList(symbol: string): Promise<ExpiryListResult> {
  const sym = symbol.toUpperCase();
  const bridge = activeBridge();
  if (bridge) {
    try {
      const raw = await fetchBrokerProxy<DhanExpiryListDTO>(bridge, "expiry-list", { symbol: sym });
      const list = toExpiryDates(raw?.data);
      if (list.length > 0) return { list, source: "bridge" };
    } catch {
      /* try Dhan */
    }
  }
  try {
    const raw = await fetchDhanProxy<DhanExpiryListDTO>("expiry-list", { symbol: sym });
    const list = toExpiryDates(raw?.data);
    if (list.length > 0) return { list, source: "dhan" };
  } catch {
    /* try NSE */
  }
  try {
    const raw = await fetchNSEProxy<NSEOptionChainDTO>("option-chain", { symbol: sym });
    return { list: toExpiryDates(raw?.records?.expiryDates), source: "nse" };
  } catch {
    return { list: [], source: "nse" };
  }
}

// ── Multi-expiry chain ──

export interface ChainMultiResult {
  symbol: string;
  spot: number;
  expiries: Array<{ expiry: string; chain: OptionDataExt[] }>;
  /** Requested expiries the proxy could not fetch this time (rate limit, upstream error). */
  missing?: string[];
}

/** One chain-multi leg; the proxy sends `oiChange: null` when the previous OI is unknown. */
function multiLeg(raw: Partial<OptionLegDataExt> | null | undefined): OptionLegDataExt {
  const leg: OptionLegDataExt = { ...EMPTY_LEG, ...(raw ?? {}) };
  if (raw && (raw as { oiChange?: unknown }).oiChange === null) markOIChangeUnknown(leg);
  else if (!Number.isFinite(leg.oiChange)) leg.oiChange = 0;
  return leg;
}

/** Validate the /api/x/chain-multi payload (rows already normalised by the proxy). */
export function parseChainMulti(data: ChainMultiDTO | null | undefined): ChainMultiResult | null {
  if (!data || !Array.isArray(data.expiries)) return null;
  const expiries = data.expiries
    .map((e) => ({
      expiry: normalizeExpiry(String(e?.expiry ?? "")),
      chain: (Array.isArray(e?.chain) ? e.chain : [])
        .filter((r) => r && num(r.strikePrice) > 0)
        .map((r) => ({ strikePrice: num(r.strikePrice), ce: multiLeg(r.ce), pe: multiLeg(r.pe) }))
        .sort((a, b) => a.strikePrice - b.strikePrice),
    }))
    .filter((e) => e.expiry && e.chain.length > 0)
    .sort((a, b) => (a.expiry < b.expiry ? -1 : 1));
  if (expiries.length === 0) return null;
  const rawMissing = (data as { missing?: unknown }).missing;
  const missing = Array.isArray(rawMissing) ? rawMissing.map((e) => normalizeExpiry(String(e ?? ""))).filter(Boolean) : [];
  const out: ChainMultiResult = { symbol: String(data.symbol || "").toUpperCase(), spot: num(data.spot), expiries };
  if (missing.length > 0) out.missing = missing;
  return out;
}

/** Most expiries one multi-expiry request reads through the API Bridge, which queues them per broker. */
const BRIDGE_MAX_EXPIRIES = 8;

/** The multi-expiry chain through the API Bridge, or null when it has nothing (the proxy's own route is next). */
async function fetchBridgeChainMulti(symbol: string, expiries: string[] | "next3" | "all"): Promise<ProxyEnvelope<ChainMultiResult> | null> {
  const bridge = activeBridge();
  if (!bridge) return null;
  let wanted: string[];
  if (Array.isArray(expiries)) wanted = expiries.map((e) => normalizeExpiry(e)).filter(Boolean);
  else {
    const { list, source } = await fetchExpiryList(symbol);
    if (source !== "bridge") return null; // the Bridge is not answering: do not wait for it again
    wanted = list.map((e) => e.value).slice(0, expiries === "next3" ? 3 : BRIDGE_MAX_EXPIRIES);
  }
  const missing = wanted.slice(BRIDGE_MAX_EXPIRIES);
  wanted = wanted.slice(0, BRIDGE_MAX_EXPIRIES);
  const results = await Promise.allSettled(wanted.map((expiry) => fetchBrokerProxy<DhanOptionChainDTO>(bridge, "option-chain", { symbol, expiry })));
  const out: ChainMultiResult = { symbol, spot: 0, expiries: [] };
  let stale = false;
  let asOf = Date.now();
  results.forEach((r, i) => {
    const raw = r.status === "fulfilled" && r.value?.status === "success" ? r.value : null;
    const parsed = raw ? parseDhanOptionChain(raw) : null;
    if (!raw || !parsed || parsed.chain.length === 0) return void missing.push(wanted[i]);
    if (raw.stale) {
      stale = true;
      asOf = Math.min(asOf, raw.cachedAt ?? asOf);
    }
    if (!out.spot) out.spot = parsed.spotPrice;
    out.expiries.push({ expiry: wanted[i], chain: parsed.chain });
  });
  if (out.expiries.length === 0 || !(out.spot > 0)) return null;
  if (missing.length > 0) out.missing = missing;
  return { data: out, meta: { source: "bridge", asOf, stale } };
}

export async function fetchChainMulti(
  symbol: string,
  expiries: string[] | "next3" | "all",
  signal?: AbortSignal,
): Promise<ProxyEnvelope<ChainMultiResult>> {
  const exp = Array.isArray(expiries) ? expiries.map((e) => normalizeExpiry(e)).filter(Boolean).join(",") : expiries;
  let env: ProxyEnvelope<ChainMultiResult> | null = await fetchBridgeChainMulti(symbol.toUpperCase(), exp ? expiries : "next3").catch(() => null);
  if (!env) {
    const own = await proxyGet<ChainMultiDTO>("/api/x/chain-multi", { symbol: symbol.toUpperCase(), expiries: exp || "next3" }, { timeoutMs: 30000, signal });
    env = { data: parseChainMulti(own.data), meta: own.meta };
  }
  const data = env.data;
  if (data && data.spot > 0) {
    // Same IV model as the single-chain path (Dhan's and NSE's IVs are solved on spot).
    const q = getDividendYield(data.symbol || symbol);
    data.expiries = data.expiries.map((e) => ({ ...e, chain: solveChainGreeks(e.chain, { spot: data.spot, expiry: e.expiry, q }) }));
  }
  return { data, meta: env.meta };
}

// ── Indices, status, F&O lists ──

export async function fetchLiveIndices(): Promise<Stamped<IndexData[]>> {
  const raw = await fetchNSEProxy<NSEAllIndicesDTO>("indices");
  return { data: parseNSEIndices(raw), ...legacyStamp(raw) };
}

/** Display names for Dhan index quotes, matching the names NSE's indices feed uses. */
const DHAN_INDEX_NAMES: Record<string, string> = {
  NIFTY: "NIFTY 50",
  BANKNIFTY: "NIFTY BANK",
  FINNIFTY: "NIFTY FIN SERVICE",
  MIDCPNIFTY: "NIFTY MID SELECT",
  SENSEX: "SENSEX",
  BANKEX: "BANKEX",
};

interface DhanIndexQuoteDTO {
  symbol: string;
  ltp: number;
  open: number | null;
  high: number | null;
  low: number | null;
  prevClose: number | null;
  change: number | null;
  changePercent: number | null;
}

/**
 * Index quotes from Dhan (the proxy's index-quotes endpoint): the fallback when NSE's indices feed
 * is unavailable. India VIX is left out (it is not a tradable index card). A change the proxy could
 * not compute stays NaN, which the UI shows as "—", never as a made-up 0.00%.
 */
export function parseDhanIndexQuotes(raw: { data?: DhanIndexQuoteDTO[] } | null | undefined): IndexData[] {
  if (!raw || !Array.isArray(raw.data)) return [];
  const fin = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : NaN);
  return raw.data
    .filter((q) => DHAN_INDEX_NAMES[q.symbol] && Number.isFinite(q.ltp) && q.ltp > 0)
    .map((q) => ({
      name: DHAN_INDEX_NAMES[q.symbol],
      symbol: q.symbol,
      ltp: q.ltp,
      change: fin(q.change),
      changePercent: fin(q.changePercent),
      high: fin(q.high) || q.ltp,
      low: fin(q.low) || q.ltp,
      open: fin(q.open) || q.ltp,
      prevClose: fin(q.prevClose),
    }));
}

/** India VIX from the same Dhan index-quotes response (null when it is missing). */
export function parseDhanVix(raw: { data?: DhanIndexQuoteDTO[] } | null | undefined): VixSnapshot | null {
  const q = Array.isArray(raw?.data) ? raw.data.find((r) => r.symbol === "INDIAVIX") : undefined;
  if (!q || !Number.isFinite(q.ltp) || q.ltp <= 0) return null;
  const fin = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : NaN);
  return { value: q.ltp, change: fin(q.change), changePercent: fin(q.changePercent), high: fin(q.high) || q.ltp, low: fin(q.low) || q.ltp };
}

export async function fetchDhanVix(): Promise<Stamped<VixSnapshot | null>> {
  const raw = await fetchDhanProxy<{ data?: DhanIndexQuoteDTO[] }>("index-quotes");
  return { data: parseDhanVix(raw), ...legacyStamp(raw) };
}

export async function fetchDhanIndexQuotes(): Promise<Stamped<IndexData[]>> {
  const raw = await fetchDhanProxy<{ data?: DhanIndexQuoteDTO[] }>("index-quotes");
  return { data: parseDhanIndexQuotes(raw), ...legacyStamp(raw) };
}

interface BrokerQuoteDTO {
  token: string;
  ltp: number;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  stale?: boolean;
  cachedAt?: number | null;
}

export interface BridgeIndexQuotes {
  indices: IndexData[];
  vix: VixSnapshot | null;
  /** True when any quote is not a fresh real-time price; asOf is then the oldest one's time. */
  stale: boolean;
  asOf: number;
}

/** Index and India VIX quotes through the API Bridge, or null when it is not the active source. */
export async function fetchBridgeIndexQuotes(): Promise<BridgeIndexQuotes | null> {
  const bridge = activeBridge();
  if (!bridge) return null;
  const symbols = [...Object.keys(DHAN_INDEX_NAMES), "INDIAVIX"];
  const refs = symbols.map((s) => {
    const exchange = s === "SENSEX" || s === "BANKEX" ? "BSE" : "NSE";
    return { token: `${exchange}:${s}`, exchange };
  });
  const raw = await fetchBrokerProxy<{ data?: BrokerQuoteDTO[] }>(bridge, "quotes", { refs: JSON.stringify(refs) });
  const rows = Array.isArray(raw?.data) ? raw.data : [];
  const quotes: DhanIndexQuoteDTO[] = rows.map((q) => {
    const change = q.close && q.close > 0 ? round2(q.ltp - q.close) : null;
    return {
      symbol: q.token.slice(q.token.indexOf(":") + 1),
      ltp: q.ltp,
      open: q.open,
      high: q.high,
      low: q.low,
      prevClose: q.close,
      change,
      changePercent: change !== null && q.close ? round2((change / q.close) * 100) : null,
    };
  });
  const old = rows.filter((q) => q.stale);
  return {
    indices: parseDhanIndexQuotes({ data: quotes }),
    vix: parseDhanVix({ data: quotes }),
    stale: old.length > 0,
    asOf: old.reduce((min, q) => Math.min(min, q.cachedAt ?? min), Date.now()),
  };
}

const BRIDGE_INTERVALS: Record<string, string> = { "15": "15m", "60": "60m", D: "1d" };

/** Candles for an index or NSE stock through the API Bridge ([] when it is not the active source). */
export async function fetchBridgeCandles(symbol: string, interval: string, fromDate: string, toDate: string) {
  const bridge = activeBridge();
  const bridgeInterval = BRIDGE_INTERVALS[interval];
  if (!bridge || !bridgeInterval) return [];
  const sym = symbol.toUpperCase();
  const exchange = sym === "SENSEX" || sym === "BANKEX" ? "BSE" : "NSE";
  const raw = await fetchBrokerProxy<{ data?: Array<{ time: number; open: number; high: number; low: number; close: number; volume: number }> }>(bridge, "historical", {
    token: `${exchange}:${sym}`,
    exchange,
    interval: bridgeInterval,
    from: fromDate,
    to: toDate,
  });
  return (Array.isArray(raw?.data) ? raw.data : []).filter((c) => Number.isFinite(c.time) && c.close > 0);
}

export async function fetchMarketStatus(): Promise<Stamped<NSEMarketStatusDTO>> {
  const raw = await fetchNSEProxy<NSEMarketStatusDTO>("market-status");
  return { data: raw, ...legacyStamp(raw) };
}

export async function fetchFnOStocks(): Promise<NSEEquityDerivativesDTO> {
  return fetchNSEProxy<NSEEquityDerivativesDTO>("equity-derivatives");
}

const SECTOR_INDEX_MAP: Record<string, string> = {
  "NIFTY IT": "IT",
  "NIFTY BANK": "Banking",
  "NIFTY AUTO": "Auto",
  "NIFTY PHARMA": "Pharma",
  "NIFTY METAL": "Metal",
  "NIFTY ENERGY": "Energy",
  "NIFTY FMCG": "FMCG",
  "NIFTY REALTY": "Realty",
  "NIFTY MEDIA": "Media",
  "NIFTY PSU BANK": "PSU Bank",
  "NIFTY FIN SERVICE": "Fin Svc",
  "NIFTY FINANCIAL SERVICES": "Fin Svc",
  "NIFTY INFRA": "Infra",
  "NIFTY HEALTHCARE INDEX": "Health",
  "NIFTY CONSUMER DURABLES": "Consumer",
};

export interface VixSnapshot {
  value: number;
  change: number;
  changePercent: number;
  high: number;
  low: number;
}

export interface SectorSnapshot {
  name: string;
  fullName: string;
  change: number;
  ltp: number;
  open: number;
  high: number;
  low: number;
}

export interface AllIndicesSnapshot {
  vix: VixSnapshot | null;
  sectors: SectorSnapshot[];
  advances: number;
  declines: number;
  unchanged: number;
}

export function parseAllIndices(raw: NSEAllIndicesDTO | null | undefined): AllIndicesSnapshot | null {
  if (!raw?.data || !Array.isArray(raw.data) || raw.data.length === 0) return null;
  const rows: NSEIndexRowDTO[] = raw.data;
  const vixEntry = rows.find((d) => d.index === "INDIA VIX");
  const vix = vixEntry
    ? {
        value: num(vixEntry.last),
        change: num(vixEntry.variation),
        changePercent: num(vixEntry.percentChange),
        high: num(vixEntry.high) || num(vixEntry.last),
        low: num(vixEntry.low) || num(vixEntry.last),
      }
    : null;
  const seen = new Set<string>();
  const sectors: SectorSnapshot[] = [];
  for (const d of rows) {
    const name = SECTOR_INDEX_MAP[d.index ?? ""];
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const last = num(d.last);
    sectors.push({ name, fullName: d.index ?? name, change: num(d.percentChange), ltp: last, open: num(d.open) || last, high: num(d.high) || last, low: num(d.low) || last });
  }
  const nifty50 = rows.find((d) => d.index === "NIFTY 50");
  return { vix, sectors, advances: num(nifty50?.advances), declines: num(nifty50?.declines), unchanged: num(nifty50?.unchanged) };
}

export async function fetchAllIndices(): Promise<Stamped<AllIndicesSnapshot | null>> {
  const raw = await fetchNSEProxy<NSEAllIndicesDTO>("indices");
  return { data: parseAllIndices(raw), ...legacyStamp(raw) };
}

export interface FnOStockData {
  symbol: string;
  ltp: number;
  change: number;
  changePercent: number;
  open: number;
  high: number;
  low: number;
  previousClose: number;
  volume: number;
  totalTradedVolume?: number;
  openInterest?: number;
  oiChange?: number;
  sector?: string;
}

export function parseNSEFnOStocks(raw: NSEEquityDerivativesDTO | null | undefined): FnOStockData[] {
  if (!raw?.data || !Array.isArray(raw.data)) return [];
  return raw.data
    .filter((d) => d.symbol && d.symbol !== "NIFTY 50" && num(d.lastPrice) > 0)
    .map((d) => {
      const ltp = num(d.lastPrice);
      return {
        symbol: d.symbol as string,
        ltp,
        change: num(d.change),
        changePercent: num(d.pChange),
        open: num(d.open) || ltp,
        high: num(d.dayHigh) || ltp,
        low: num(d.dayLow) || ltp,
        previousClose: num(d.previousClose) || ltp,
        volume: num(d.totalTradedVolume),
        totalTradedVolume: num(d.totalTradedVolume),
        openInterest: num(d.openInterest),
        oiChange: num(d.changeinOpenInterest),
        sector: d.meta?.industry || "",
      };
    });
}

/**
 * F&O stock quotes from NSE (equity-derivatives). When NSE is down the proxy answers with its last
 * saved copy marked stale. If that also fails this throws, and the caller falls back to the local
 * database and then to labelled sample data (see useFnOStocks).
 */
export async function fetchLiveFnOStocks(): Promise<Stamped<FnOStockData[]>> {
  const raw = await fetchNSEProxy<NSEEquityDerivativesDTO>("equity-derivatives");
  return { data: parseNSEFnOStocks(raw), ...legacyStamp(raw) };
}

/**
 * Every NSE F&O stock's quote from Dhan (the proxy's /api/x/fno-quotes): the fallback when NSE's
 * equity-derivatives list is blocked or slow. Empty list on any failure.
 */
export async function fetchDhanFnOStocks(signal?: AbortSignal): Promise<{ data: FnOStockData[]; stale: boolean; asOf: number }> {
  const env = await proxyGet<{ stocks?: FnOStockData[] }>("/api/x/fno-quotes", undefined, { signal, timeoutMs: 20000 });
  const list = Array.isArray(env.data?.stocks) ? env.data.stocks : [];
  const data = list.filter((s) => s && typeof s.symbol === "string" && num(s.ltp) > 0);
  return { data, stale: env.meta.stale, asOf: env.meta.asOf };
}

// ── FII/DII cash activity ──

export interface FIIDIIData {
  category: string;
  date: string;
  buyValue: number;
  sellValue: number;
  netValue: number;
}

export function parseFIIDII(raw: { data?: NSEFiiDiiRowDTO[] } | NSEFiiDiiRowDTO[] | null | undefined): FIIDIIData[] {
  const rows = Array.isArray(raw) ? raw : raw?.data;
  if (!Array.isArray(rows)) return [];
  return rows.map((d) => ({
    category: d.category || "",
    date: d.date || "",
    buyValue: num(d.buyValue),
    sellValue: num(d.sellValue),
    netValue: num(d.netValue),
  }));
}

export async function fetchFIIDII(): Promise<FIIDIIData[]> {
  const raw = await fetchNSEProxy<{ data?: NSEFiiDiiRowDTO[] } | NSEFiiDiiRowDTO[]>("fii-dii");
  return parseFIIDII(raw);
}

// ── Connection and health ──

export async function testDhanConnection(): Promise<{ status: string; message: string }> {
  // User-initiated, so it ignores the reachability backoff, but its outcome still updates the gate.
  let res: Response;
  try {
    const signal = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(15000) : undefined;
    res = await fetch(`${PROXY_BASE}/api/test-connection`, { headers: dhanHeaders(), signal });
  } catch {
    markProxyOffline("offline");
    return { status: "error", message: "Proxy not reachable. Run the Option Hub proxy on this computer (see Setup)." };
  }
  markProxyOnline();
  try {
    const body = (await res.json()) as { status?: string; message?: string; reason?: string };
    return { status: body.status || (res.ok ? "success" : "error"), message: body.message || body.reason || "" };
  } catch {
    return { status: "error", message: `The proxy answered with HTTP ${res.status} but no readable result.` };
  }
}

export async function fetchProxyHealth(): Promise<ProxyHealthDTO> {
  // A /health call is itself a probe: skip it inside the backoff window, otherwise send it straight
  // through (no second probe in front of it) and let its outcome reset or extend the backoff.
  if (!shouldTryProxy()) throw new Error("Proxy unreachable");
  return proxyFetchJSON<ProxyHealthDTO>("/health", undefined, { withDhan: false, timeoutMs: 5000, bypassGate: true });
}

// ── Instrument master ──

export async function fetchInstrumentMaster(): Promise<InstrumentMasterDTO> {
  const result = await proxyFetchJSON<InstrumentMasterDTO>("/api/dhan-proxy", { endpoint: "instruments" }, { timeoutMs: 120000, withDhan: false });
  return { instruments: Array.isArray(result?.instruments) ? result.instruments : [], count: num(result?.count) };
}

// ── Historical candles ──

export interface HistoricalCandleResponse {
  status: string;
  source?: string;
  data: ColumnarCandlesDTO;
  remarks?: string;
}

export async function fetchHistoricalCandles(
  securityId: string,
  exchangeSegment: string = "IDX_I",
  instrument: string = "INDEX",
  interval: string = "5",
  fromDate?: string,
  toDate?: string,
): Promise<HistoricalCandleResponse> {
  const params: Record<string, string> = { securityId, exchangeSegment, instrument, interval };
  if (fromDate) params.fromDate = fromDate;
  if (toDate) params.toDate = toDate;
  const raw = await fetchDhanProxy<HistoricalCandleResponse | ColumnarCandlesDTO>("historical", params);
  if (raw && typeof raw === "object" && "data" in raw && raw.data && typeof raw.data === "object") return raw as HistoricalCandleResponse;
  return { status: "success", source: "dhan", data: raw as ColumnarCandlesDTO };
}

export async function fetchYahooChart(symbol: string, interval: string = "D", fromDate?: string, toDate?: string): Promise<HistoricalCandleResponse> {
  return proxyFetchJSON<HistoricalCandleResponse>("/api/yahoo-chart", { symbol, interval, fromDate, toDate }, { withDhan: false });
}

// ── Order placement (Dhan only, real money): see dhanOrderApi.ts ──
export { placeOrder, fetchOrders, cancelOrder } from "./dhanOrderApi";
export type { PlaceOrderParams, DhanOrderResult } from "./dhanOrderApi";
