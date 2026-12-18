// A stateless mock of www.nseindia.com (/nse), nsearchives.nseindia.com (/arch),
// query1.finance.yahoo.com (/yahoo), api.dhan.co/v2 (/dhan), images.dhan.co (/dhanimg) and the Kite
// instrument dump of api.kite.trade (/kite), serving
// the fixtures in ../fixtures (same behaviour as the Rust mock in tests/integration.rs). Both proxies in the
// parity run talk to the same instance, so every answer depends only on the request.
import http from "node:http";
import { readFileSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const FIX = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures");
const fx = (name) => readFileSync(join(FIX, name));

/** A one-entry ZIP (CRC left at 0; neither proxy checks it). */
export function zipOne(name, data, deflate) {
  const payload = deflate ? deflateRawSync(data) : data;
  const n = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(deflate ? 8 : 0, 8);
  local.writeUInt32LE(payload.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(n.length, 26);
  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(20, 4);
  cd.writeUInt16LE(20, 6);
  cd.writeUInt16LE(deflate ? 8 : 0, 10);
  cd.writeUInt32LE(payload.length, 20);
  cd.writeUInt32LE(data.length, 24);
  cd.writeUInt16LE(n.length, 28);
  cd.writeUInt32LE(0, 42);
  const cdOffset = local.length + n.length + payload.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length + n.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  return Buffer.concat([local, n, payload, cd, n, eocd]);
}

const KITE_HEADER = "instrument_token,exchange_token,tradingsymbol,name,last_price,expiry,strike,tick_size,lot_size,instrument_type,segment,exchange";
const KITE_NSE_DUMP = `${KITE_HEADER}\n256265,1001,NIFTY 50,NIFTY 50,0,,0,0,0,EQ,INDICES,NSE\n260105,1016,NIFTY BANK,NIFTY BANK,0,,0,0,0,EQ,INDICES,NSE\n257801,1007,NIFTY FIN SERVICE,"NIFTY FIN SERVICE",0,,0,0,0,EQ,INDICES,NSE\n264969,1035,INDIA VIX,INDIA VIX,0,,0,0,0,EQ,INDICES,NSE\n738561,2885,RELIANCE,RELIANCE,0,,0,0.05,1,EQ,NSE,NSE\n`;
const KITE_BSE_DUMP = `${KITE_HEADER}\n265,1,SENSEX,SENSEX,0,,0,0,0,EQ,INDICES,BSE\n`;

/** Archive files are "missing" (404) when the day of month is a multiple of 3: exercises walk-back. */
const missingDay = (dd) => Number(dd) % 3 === 0;

/** IST midnight of today in epoch seconds (how Dhan stamps daily candles). */
function istMidnightTodaySec() {
  const now = Math.floor(Date.now() / 1000);
  return Math.floor((now + 19800) / 86400) * 86400 - 19800;
}

/** Dhan orders / portfolio (trading parity). Stateless: every answer depends only on the request. */
function dhanTradeRoute(method, api, body, json) {
  const id = api.split("/")[1] || "";
  if (api === "orders" && method === "GET") {
    return json([{ orderId: "P-1", orderStatus: "PENDING" }, { orderId: "P-2", orderStatus: "TRADED" }, { orderId: "STUCK", orderStatus: "TRANSIT" }]);
  }
  if (api === "orders" && method === "POST") {
    if (body?.securityId === "2885") return json({ errorType: "Order_Error", errorCode: "DH-906", errorMessage: "Insufficient margin for this order" }, 400);
    if (String(body?.correlationId || "").startsWith("panic-") && body?.securityId === "35003") return json({ errorMessage: "Order rejected: market is closed" }, 400);
    return json({ orderId: `OID-${body?.securityId}-${body?.quantity}`, orderStatus: "TRANSIT" });
  }
  if (api.startsWith("orders/") && method === "DELETE") {
    return id === "STUCK" ? json({ errorMessage: "Order already traded" }, 400) : json({ orderId: id, orderStatus: "CANCELLED" });
  }
  if (api.startsWith("orders/") && method === "GET") return json({ orderId: id, orderStatus: "TRADED" });
  if (api.startsWith("orders/") && method === "PUT") return json({ orderId: id, orderStatus: "TRANSIT", echo: body });
  if (api === "positions") {
    return json([
      { exchangeSegment: "NSE_FNO", securityId: "35002", productType: "MARGIN", drvOptionType: "CALL", netQty: 75, multiplier: 75, unrealizedProfit: 10, positionType: "LONG" },
      { exchangeSegment: "NSE_FNO", securityId: "35001", productType: "INTRADAY", drvOptionType: "PUT", netQty: -150, multiplier: 75, unrealizedProfit: -500, positionType: "SHORT" },
      { exchangeSegment: "NSE_FNO", securityId: "35003", netQty: 50, multiplier: 50, positionType: "LONG" },
      { exchangeSegment: "NSE_EQ", securityId: "9", netQty: 0, positionType: "CLOSED" },
    ]);
  }
  // Dhan's margin calculator (same answers as the Rust mock in tests/trading.rs).
  if (api === "margincalculator" && method === "POST") {
    if (body?.securityId === "2885") return json({ errorType: "Order_Error", errorCode: "DH-905", errorMessage: "Margin not available for this segment" }, 400);
    const q = Number(body?.quantity) || 0;
    const price = Number(body?.price) || 0;
    const sell = body?.transactionType === "SELL";
    const [span, exposure] = sell ? [80 * q, 20 * q] : [0, 0];
    return json({ totalMargin: span + exposure + (sell ? 0 : q * price), spanMargin: span, exposureMargin: exposure, availableBalance: 250000.5, variableMargin: 0, insufficientBalance: 0 });
  }
  if (api === "margincalculator/multi" && method === "POST") {
    const scripts = Array.isArray(body?.scripList) ? body.scripList : [];
    if (scripts.some((x) => x?.securityId === "8001")) return json({ errorMessage: "basket margin unavailable" }, 500);
    return scripts.length > 2
      ? json({ total_margin: "42,000.50", span_margin: "30000.00", exposure_margin: "12000.50", hedge_benefit: "1500.25" })
      : json({ total_margin: "9,000.00", span_margin: "7000.00", exposure_margin: "2000.00" });
  }
  if (api === "holdings") return json([{ tradingSymbol: "RELIANCE", totalQty: 5 }]);
  if (api === "fundlimit") return json({ availabelBalance: 100000.5 });
  if (api === "trades") return json([]);
  if (api.startsWith("trades/")) return json([{ orderId: id }]);
  if (api === "notjson") return { status: 200, headers: { "content-type": "text/html" }, body: "<html>oops</html>" };
  return null;
}

function dhanRoute(api, headers, body, json, method = "POST") {
  const token = String(headers["access-token"] || "");
  if (token.includes("badtoken")) return json({ errorType: "Invalid_Authentication", errorCode: "DH-901", errorMessage: "Access token is invalid or expired" });
  if (token.includes("ratelimit") && api === "optionchain") return json({ errorCode: "DH-904", errorMessage: "Too many requests" }, 429, { "retry-after": "30" });
  const trade = dhanTradeRoute(method, api, body, json);
  if (trade) return trade;
  switch (api) {
    case "optionchain/expirylist":
      return body?.UnderlyingScrip === 25 ? json({ data: [], status: "success" }) : json({ data: ["2025-11-04", "2025-10-28", "2025-11-25"], status: "success" });
    case "optionchain":
      return body?.Expiry === "2025-11-25" ? json({ data: { last_price: 1, oc: {} }, status: "success" }) : json(fx("dhan_option_chain.json").toString());
    case "marketfeed/ltp":
      return json({ data: { IDX_I: { 13: { last_price: 25321.35 } } }, status: "success" });
    case "marketfeed/ohlc":
      return json(fx("dhan_ohlc.json").toString());
    case "charts/historical": {
      const t = istMidnightTodaySec();
      return json({ open: [1, 2, 3], high: [1, 2, 3], low: [1, 2, 3], close: [25100.5, 25200.25, 25300], volume: [0, 0, 0], timestamp: [t - 2 * 86400, t - 86400, t], echo: body });
    }
    case "charts/intraday":
      return json({ open: [1], close: [2], timestamp: [1761018300], echo: body });
    default:
      return json({ errorCode: "DH-404", errorMessage: "no route" }, 404);
  }
}

function route(url, headers, rawBody = "", method = "GET") {
  const u = new URL(url, "http://mock");
  const p = u.pathname;
  const q = u.searchParams;
  const json = (body, status = 200, extra = {}) => ({ status, headers: { "content-type": "application/json; charset=utf-8", ...extra }, body: typeof body === "string" ? body : JSON.stringify(body) });
  const raw = (body, status = 200, type = "text/plain", extra = {}) => ({ status, headers: { "content-type": type, ...extra }, body });

  // ── api.dhan.co/v2, images.dhan.co ──
  if (p.startsWith("/dhan/")) {
    let body = null;
    try { body = JSON.parse(rawBody); } catch { body = null; }
    return dhanRoute(p.slice("/dhan/".length), headers, body, json, method);
  }
  if (p === "/dhanimg/api-data/api-scrip-master.csv") return raw(fx("dhan_scrip_master.csv"), 200, "text/csv");

  // ── api.kite.trade (instrument dumps for the Zerodha index relay) ──
  if (p === "/kite/instruments/NSE") return raw(KITE_NSE_DUMP, 200, "text/csv");
  if (p === "/kite/instruments/BSE") return raw(KITE_BSE_DUMP, 200, "text/csv");

  // ── www.nseindia.com ──
  if (p === "/nse/") return raw("<html><body>NSE home</body></html>", 200, "text/html", { "set-cookie": ["nsit=abc123; Path=/; HttpOnly", "nseappid=xyz; Path=/; Secure"] });
  if (p === "/nse/option-chain") return raw("<html><body>Option chain</body></html>", 200, "text/html", { "set-cookie": ["bm_sv=qwe; Path=/; Secure"] });
  if (p.startsWith("/nse/api/")) {
    if (!String(headers.cookie || "").includes("nsit=abc123")) return json({ error: "Unauthorized" }, 401);
    const api = p.slice("/nse/api/".length);
    const sym = q.get("symbol");
    switch (api) {
      case "option-chain-contract-info":
        return sym === "BANKNIFTY" ? json({ expiryDates: [] }) : json(fx("nse_contract_info.json").toString());
      case "option-chain-v3":
        return sym === "NIFTY" ? json(fx("nse_oc_v3.json").toString()) : json({ records: { data: [] } });
      case "option-chain-indices": {
        const legacy = JSON.parse(fx("nse_oc_v3.json"));
        legacy.records.expiryDates = ["28-Oct-2025", "04-Nov-2025"];
        return json(legacy);
      }
      case "option-chain-equities":
        return raw("<html><body><h1>503 Service Unavailable</h1>\n  Try   later</body></html>", 503, "text/html");
      case "allIndices":
        return json(fx("nse_all_indices.json").toString());
      case "marketStatus":
        return json({});
      case "fiidiiTradeReact":
        return json(fx("nse_fii_dii.json").toString());
      case "equity-stockIndices":
        return raw("<!DOCTYPE html><html><body>Please enable JavaScript</body></html>", 200, "text/html");
      case "market-data-pre-open":
        return raw("<html><body><h1>Internal</h1> error</body></html>", 500, "text/html");
      case "historical/vixhistory":
        return json(fx("nse_vix_history.json").toString());
      case "live-analysis-oi-spurts-underlyings":
        return json(fx("nse_oi_spurts_underlyings.json").toString());
      case "live-analysis-oi-spurts-contracts":
        return json(fx("nse_oi_spurts_contracts.json").toString());
      case "snapshot-derivatives-equity":
        return q.get("index") === "futures"
          ? json({ volume: { data: [] } })
          : json(fx("nse_most_active.json").toString());
      case "holiday-master":
        return json({ FO: [{ tradingDate: "26-Jan-2026", weekDay: "Monday", description: "Republic Day" }, { tradingDate: "21-Oct-2025", weekDay: "Tuesday", description: "Diwali Laxmi Pujan" }, { tradingDate: "bad" }], CM: [] });
      case "event-calendar":
        return json([{ symbol: "tcs", company: "Tata Consultancy", purpose: "Financial Results", bm_desc: "Q2 results", date: "09-Oct-2025" }, { symbol: "", date: "10-Oct-2025" }, { symbol: "infy", date: "16-Oct-2025" }]);
      case "snapshot-capital-market-largedeal":
        return json(fx("nse_large_deals.json").toString());
      default:
        return json({ error: "unknown api" }, 404);
    }
  }

  // ── nsearchives.nseindia.com ──
  if (p === "/arch/content/fo/fo_secban.csv") return raw(fx("fo_secban.csv"), 200, "text/csv");
  if (p === "/arch/content/fo/fo_mktlots.csv") return raw(fx("fo_mktlots.csv"), 200, "text/csv");
  let m = /^\/arch\/content\/nsccl\/fao_participant_(oi|vol)_(\d{2})(\d{2})(\d{4})\.csv$/.exec(p);
  if (m) return missingDay(m[2]) ? raw("<html><body>Not Found</body></html>", 404, "text/html") : raw(fx(`participant_${m[1]}.csv`), 200, "text/csv");
  m = /^\/arch\/archives\/nsccl\/mwpl\/combineoi_(\d{2})\d{6}\.zip$/.exec(p);
  if (m) return missingDay(m[1]) ? raw("Not Found", 404) : raw(zipOne("combineoi.csv", fx("mwpl.csv"), true), 200, "application/zip");
  m = /^\/arch\/content\/fo\/BhavCopy_NSE_FO_0_0_0_\d{6}(\d{2})_F_0000\.csv\.zip$/.exec(p);
  if (m) return missingDay(m[1]) ? raw("Not Found", 404) : raw(zipOne("BhavCopy.csv", fx("bhavcopy_fo.csv"), false), 200, "application/zip");

  // ── query1.finance.yahoo.com ──
  m = /^\/yahoo\/v8\/finance\/chart\/(.+)$/.exec(p);
  if (m) {
    const s = decodeURIComponent(m[1]);
    if (s === "^NSEI") return json(fx("yahoo_chart_nifty.json").toString());
    if (s === "^INDIAVIX") return json(fx("yahoo_chart_vix.json").toString());
    if (s === "^NSEBANK") return json({ chart: { result: null, error: { code: "Not Found", description: "No data found" } } });
    if (s === "TCS.NS") return json({ chart: { error: { code: "Too Many Requests" } } }, 429, { "retry-after": "30" });
    return json({ chart: { result: null, error: { code: "Not Found", description: "No data found, symbol may be delisted" } } }, 404);
  }
  return raw("no route", 404);
}

/** Start the mock on a free port. Resolves to { base, close, hits }. */
export function startMock() {
  const hits = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url);
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const r = route(req.url, req.headers, Buffer.concat(chunks).toString("utf8"), req.method);
      res.writeHead(r.status, r.headers);
      res.end(r.body);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ base: `http://127.0.0.1:${port}`, hits, close: () => new Promise((r) => server.close(r)) });
    });
  });
}
