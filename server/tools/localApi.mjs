/**
 * Local data API (/api/v1/*): read-only option data for Excel, scripts and AI assistants on this computer.
 *
 * GET only, for trusted clients only (proxy-server.mjs checks both before calling handle()). It reads the same
 * cached chains the background engine uses, so other tools add no second broker login and share one request
 * limit. There is no order, portfolio or key endpoint, and sample data is never served: no data is an error.
 */
import { chainAtmIv, chainMaxPain, chainPcr } from "../engine/market.mjs";

export class LocalApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const LOCAL_API_ROUTES = ["expiries", "option-chain", "summary", "value"];
const LEG_FIELDS = ["ltp", "oi", "oiChange", "volume", "iv", "bidPrice", "askPrice", "delta", "gamma", "theta", "vega"];
const PRICED_ONLY = new Set(["ltp", "iv", "bidPrice", "askPrice"]);
const SUMMARY_FIELDS = ["spot", "atmStrike", "atmIv", "pcr", "maxPain", "callOi", "putOi"];

const finite = (v) => typeof v === "number" && Number.isFinite(v);
const round = (v, dp) => (finite(v) ? Number(v.toFixed(dp)) : null);
const bad = (message) => new LocalApiError(400, "INVALID_INPUT", message);

/** One leg with unknown values as null: a price, bid, ask or IV of 0 means "none", and NSE sends no Greeks. */
function legOut(leg) {
  const hasGreeks = finite(leg?.delta) && leg.delta !== 0;
  const out = {};
  for (const f of LEG_FIELDS) {
    const v = leg?.[f];
    const greek = f === "delta" || f === "gamma" || f === "theta" || f === "vega";
    out[f] = finite(v) && !(PRICED_ONLY.has(f) && v <= 0) && !(greek && !hasGreeks) ? v : null;
  }
  return out;
}

const atmStrikeOf = (chain, spot) => chain.reduce((b, r) => (Math.abs(r.strikePrice - spot) < Math.abs(b - spot) ? r.strikePrice : b), chain[0].strikePrice);

function summaryOf(c) {
  const sum = (side) => c.chain.reduce((t, r) => t + (finite(r[side]?.oi) ? r[side].oi : 0), 0);
  const callOi = sum("ce");
  const putOi = sum("pe");
  return {
    spot: c.spot,
    atmStrike: atmStrikeOf(c.chain, c.spot),
    atmIv: round(chainAtmIv(c.chain, c.spot), 2),
    pcr: round(chainPcr(c.chain), 3),
    maxPain: callOi + putOi > 0 ? round(chainMaxPain(c.chain), 2) : null,
    callOi,
    putOi,
  };
}

function toCsv(head, rows) {
  return [head, ...rows].map((r) => r.map((v) => v ?? "").join(",")).join("\r\n") + "\r\n";
}

/**
 * @param {{ loadChain: (symbol: string, expiry?: string) => Promise<object|null>, loadExpiries: (symbol: string) => Promise<string[]>,
 *   parseSymbol: (v: unknown) => string, parseExpiry: (v: unknown) => string|undefined, isOpen: () => boolean }} deps
 */
export function createLocalApi({ loadChain, loadExpiries, parseSymbol, parseExpiry, isOpen }) {
  async function chainFor(params) {
    const symbol = parseSymbol(params.get("symbol"));
    const expiry = parseExpiry(params.get("expiry"));
    const c = await loadChain(symbol, expiry);
    if (!c || !(c.spot > 0) || !c.chain?.length) throw new LocalApiError(502, "NO_DATA", `No live option chain for ${symbol}${expiry ? ` ${expiry}` : ""} right now`);
    return c;
  }
  const metaOf = (c) => ({ source: c.source, readAt: new Date(c.ts).toISOString(), stale: !!c.stale, marketOpen: isOpen() });
  const formatOf = (params) => {
    const f = params.get("format") || "json";
    if (f !== "json" && f !== "csv") throw bad("format must be json or csv");
    return f;
  };
  const csv = (text) => ({ status: 200, type: "text/csv; charset=utf-8", body: text });

  const routes = {
    async expiries(params) {
      const symbol = parseSymbol(params.get("symbol"));
      const expiries = await loadExpiries(symbol);
      if (!expiries.length) throw new LocalApiError(502, "NO_DATA", `No expiries for ${symbol} right now`);
      return formatOf(params) === "csv" ? csv(toCsv(["expiry"], expiries.map((e) => [e]))) : { status: 200, body: { data: { symbol, expiries } } };
    },

    async "option-chain"(params) {
      const format = formatOf(params);
      const raw = params.get("strikes");
      const around = raw === null || raw === "" ? null : Number(raw);
      if (around !== null && (!Number.isInteger(around) || around < 1 || around > 200)) throw bad("strikes must be a whole number from 1 to 200 (strikes on each side of ATM)");
      const c = await chainFor(params);
      const atmStrike = atmStrikeOf(c.chain, c.spot);
      const at = c.chain.findIndex((r) => r.strikePrice === atmStrike);
      const chain = around === null ? c.chain : c.chain.slice(Math.max(0, at - around), at + around + 1);
      const rows = chain.map((r) => ({ strike: r.strikePrice, ce: legOut(r.ce), pe: legOut(r.pe) }));
      const meta = metaOf(c);
      if (format === "csv") {
        const head = ["symbol", "expiry", "spot", "strike", ...LEG_FIELDS.map((f) => `ce_${f}`), ...LEG_FIELDS.map((f) => `pe_${f}`), "source", "stale", "read_at"];
        return csv(toCsv(head, rows.map((r) => [c.symbol, c.expiry, c.spot, r.strike, ...LEG_FIELDS.map((f) => r.ce[f]), ...LEG_FIELDS.map((f) => r.pe[f]), meta.source, meta.stale, meta.readAt])));
      }
      return { status: 200, body: { data: { symbol: c.symbol, expiry: c.expiry, spot: c.spot, atmStrike, rows }, meta } };
    },

    async summary(params) {
      const format = formatOf(params);
      const c = await chainFor(params);
      const s = summaryOf(c);
      const meta = metaOf(c);
      if (format === "csv") return csv(toCsv(["symbol", "expiry", ...SUMMARY_FIELDS, "source", "stale", "read_at"], [[c.symbol, c.expiry, ...SUMMARY_FIELDS.map((f) => s[f]), meta.source, meta.stale, meta.readAt]]));
      return { status: 200, body: { data: { symbol: c.symbol, expiry: c.expiry, ...s }, meta } };
    },

    /** One number as plain text, for a spreadsheet cell. Saved copies are refused: a bare number cannot say it is old. */
    async value(params) {
      const field = params.get("field") || "spot";
      const strikeRaw = params.get("strike");
      let pick;
      if (strikeRaw) {
        const strike = Number(strikeRaw);
        const side = { CE: "ce", PE: "pe" }[String(params.get("type") ?? "").toUpperCase()];
        if (!(strike > 0)) throw bad("strike must be a number");
        if (!side) throw bad("type must be CE or PE");
        if (!LEG_FIELDS.includes(field)) throw bad(`With a strike, field must be one of ${LEG_FIELDS.join(", ")}`);
        pick = (c) => {
          const row = c.chain.find((r) => r.strikePrice === strike);
          if (!row) throw new LocalApiError(404, "STRIKE_NOT_FOUND", `${c.symbol} ${c.expiry} has no strike ${strike}`);
          return legOut(row[side])[field];
        };
      } else {
        if (!SUMMARY_FIELDS.includes(field)) throw bad(`field must be one of ${SUMMARY_FIELDS.join(", ")}`);
        pick = (c) => summaryOf(c)[field];
      }
      const c = await chainFor(params);
      if (c.stale) throw new LocalApiError(503, "STALE", "Only a saved copy is available right now");
      const v = pick(c);
      if (v === null) throw new LocalApiError(404, "NO_VALUE", `No ${field} for this right now`);
      return { status: 200, type: "text/plain; charset=utf-8", body: String(v) };
    },
  };

  /** Answer one request, or null for an unknown route. Throws LocalApiError (or the parsers' own input error). */
  return async function handle(route, params) {
    if (route === "") return { status: 200, body: { data: { routes: LOCAL_API_ROUTES.map((r) => `/api/v1/${r}`), readOnly: true } } };
    return Object.hasOwn(routes, route) ? routes[route](params) : null;
  };
}
