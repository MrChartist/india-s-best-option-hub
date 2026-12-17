#!/usr/bin/env node
// Parity check: the Node proxy (proxy-server.mjs) and the native proxy (proxy-rs) against the same
// mock upstream, same requests in the same order; status, key headers and body bytes compared.
//
//   node crates/proxy-rs/tests/parity/parity.mjs        (from the repo root; builds proxy-rs first)
//
// The Node proxy runs from a temp copy of proxy-server.mjs (server/ and node_modules/ symlinked, and
// --preserve-symlinks so server/'s own .cache/ files land in the temp copy too) so its .cache/ and
// .env are isolated, with fetch() redirected to the mock by fetch-redirect.mjs and its outbound
// WebSockets (Dhan feed, Kite ticker) to mock-feed.mjs by ws-hooks.mjs / ws-shim.mjs.
// After the HTTP cases, a /ws scenario is played against each proxy in turn (feedScenario).
// Nothing here reaches the internet. Exit code 1 on any unexpected difference.
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, copyFileSync, symlinkSync, rmSync, mkdirSync, writeFileSync, readdirSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import net from "node:net";
import { startMock } from "./mock-upstream.mjs";
import { startMockFeed } from "./mock-feed.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../../..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((res) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => res(port));
    });
  });
}

async function waitUp(base, child, name) {
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error(`${name} exited early (${child.exitCode})`);
    try {
      await fetch(`${base}/health`);
      return;
    } catch {
      await sleep(100);
    }
  }
  throw new Error(`${name} did not start`);
}

// Requests, in order. `note` marks a known, intentional difference (reported, not failed).
const ORIGIN = { Origin: "http://localhost:8080" };
// Obvious fake Dhan keys (the mock checks nothing but these markers).
const H = { "x-dhan-client-id": "FAKEPAR01", "x-dhan-access-token": "fake.parity.token.not-a-secret-01" };
const H_BAD_FORMAT = { "x-dhan-client-id": "x", "x-dhan-access-token": "fake.parity.token.not-a-secret-01" };
const H_BADTOKEN = { "x-dhan-client-id": "FAKEPAR02", "x-dhan-access-token": "fake.badtoken.not-a-secret-002" };
const H_RATELIMIT = { "x-dhan-client-id": "FAKEPAR03", "x-dhan-access-token": "fake.ratelimit.not-a-secret-03" };
// Trading (stage 3b): fake keys, JSON content type, and the bodies sent.
const H_T = { "x-dhan-client-id": "FAKEPAR04", "x-dhan-access-token": "fake.trade.parity.not-a-secret-04" };
const J = { "Content-Type": "application/json" };
const HTJ = { ...H_T, ...J };
const T = (ep) => `/api/dhan-proxy?endpoint=${ep}`;
const ORDER = { securityId: "35001", exchangeSegment: "NSE_FNO", transactionType: "BUY", lots: 2, orderType: "MARKET", lotSize: 25 };
const armed = (extra = {}) => JSON.stringify({ ...ORDER, liveArmed: true, ...extra });
const BASKET = JSON.stringify({ intentId: "bk-1", basket: { legs: [
  { legId: "short", action: "SELL", optionType: "CE", lots: 1, strikeSpec: { kind: "relative", offset: 0 }, expirySpec: { kind: "nearest", weeksOut: 0 } },
  { legId: "hedge", action: "BUY", optionType: "PE", lots: 1, strikeSpec: { kind: "absolute", strike: 25000 }, expirySpec: { kind: "absolute", date: "2025-10-28" } },
  { legId: "delta", action: "BUY", optionType: "CE", lots: 1, strikeSpec: { kind: "delta", target: 0.5 }, expirySpec: { kind: "nearest", weeksOut: "monthly" } },
  { legId: "bad", optionType: "CE", strikeSpec: { kind: "absolute", strike: 25100 }, expirySpec: { kind: "nearest", weeksOut: "1" } },
] } });
const ARM = { exchangeSegment: "IDX_I", securityId: 13, s0: 25000, side: "SELL", optionType: "CE", slPts: 40, tgtPts: 60 };
const ML = { securityId: "35001", transactionType: "SELL", lots: 1, price: 100 };
const NIFTY_CE = (side, extra = {}) => ({ symbol: "nifty", expiry: "2025-10-28", strike: 25000, optionType: "CE", transactionType: side, lots: 1, price: 10, ...extra });
const MARGIN_CASES = [
  { legs: [{ lots: 0 }] },
  [1],
  { legs: Array(21).fill(ML) },
  { legs: [ML], productType: { a: 1 } },
  { legs: [ML], productType: "x".repeat(30) },
  { legs: [[1]] },
  { legs: [{ ...ML, productType: "BO" }] },
  { legs: [{ ...ML, quantity: 75 }] },
  { legs: [{ ...ML, lots: 1.5 }] },
  { legs: [{ ...ML, lots: "3" }] },
  { legs: [{ ...ML, lots: 1001 }] },
  { legs: [{ ...ML, lots: null, quantity: -75 }] },
  { legs: [{ ...ML, price: "100" }] },
  { legs: [{ ...ML, triggerPrice: null }] },
  { legs: [{ ...ML, securityId: "35a01" }] },
  { legs: [{ ...ML, securityId: true }] },
  { legs: [{ ...ML, exchangeSegment: "IDX_I" }] },
  { legs: [NIFTY_CE("SELL", { symbol: "NIFTY 50" })] },
  { legs: [NIFTY_CE("SELL", { expiry: "28-10-2025" })] },
  { legs: [NIFTY_CE("SELL", { optionType: "CALL" })] },
  { legs: [NIFTY_CE("SELL", { strike: 0 })] },
  { legs: [NIFTY_CE("SELL", { exchangeSegment: "NSE_CUR" })] },
  { legs: [ML, { transactionType: "SELL" }] },
  { legs: [NIFTY_CE("SELL", { strike: 25100.5, optionType: "PE" })] },
  { legs: [{ symbol: "CRUDE", expiry: "2025-10-28", optionType: "FUT", exchangeSegment: "MCX_COMM", transactionType: "SELL", lots: 1, price: 1 }] },
  { legs: [{ ...ML, lots: null, quantity: 70 }] },
  { legs: [{ ...ML, securityId: "99999" }] },
  { legs: [ML] },
  { legs: [ML] }, // cached
  { legs: [{ ...ML, securityId: 35001 }] }, // the same legs: cached
  { productType: "INTRADAY", legs: [NIFTY_CE("SELL", { lots: 2, price: 120 }), { securityId: "8001", exchangeSegment: "BSE_FNO", transactionType: "BUY", quantity: 20, price: 50, triggerPrice: 49.5 }] },
  { legs: [NIFTY_CE("SELL"), { ...ML, transactionType: "BUY", price: 10 }] },
  { legs: [NIFTY_CE("SELL"), NIFTY_CE("BUY"), NIFTY_CE("SELL")] },
  { legs: [{ symbol: "GOLD", expiry: "2025-12-05", optionType: "FUT", exchangeSegment: "MCX_COMM", transactionType: "BUY", lots: 3, price: 7 }] },
  { legs: [{ securityId: "2885", exchangeSegment: "NSE_EQ", transactionType: "BUY", quantity: 1, price: 1 }] },
  { legs: [{ ...ML, productType: "CNC", price: 0.1 + 0.2 }] },
];
const lossLock = (sinceAgoMs) => JSON.stringify({ state: "locked-by-mtm-loss", since: Date.now() - sinceAgoMs, meta: { realisedLoss: 12345.5 } });
const TRADE_CASES = [
  // admission and body rules
  ["POST", T("cancel-order"), H_T, null, "{}"],
  ["POST", T("cancel-order"), { ...H_T, "Content-Type": "text/plain" }, null, "{}"],
  ["POST", T("cancel-order"), HTJ, null, JSON.stringify({ x: "a".repeat(70000) })],
  ["POST", T("cancel-order"), HTJ, null, "[1]"],
  ["POST", T("cancel-order"), HTJ, null, "{oops"],
  ["POST", T("cancel-order"), { ...H_T, "Content-Type": "application/json; charset=utf-8" }, null, ""],
  ["GET", T("orders")],
  ["POST", T("place-order"), J, null, "{}"],
  ["GET", T("orders"), H_BAD_FORMAT],
  ["GET", T("risk-status")],
  // exact margin (read-only POST): admission, validation, contract lookup, per-leg + /multi, the
  // per-leg fallback, Dhan's refusal and the 30 s cache
  ["GET", T("margin-calc"), H_T],
  ["POST", T("margin-calc"), J, null, JSON.stringify({ legs: [] })],
  ...MARGIN_CASES.map((body) => ["POST", T("margin-calc"), HTJ, null, JSON.stringify(body)]),
  // portfolio reads, cancel, modify
  ["GET", T("orders"), { ...H_T, ...ORIGIN }],
  ["GET", T("order-status&orderId=OID-7"), H_T],
  ["GET", T("order-status&orderId=a%2Fb"), H_T],
  ["GET", T("order-status"), H_T],
  ["GET", T("positions"), H_T],
  ["GET", T("holdings"), H_T],
  ["GET", T("funds"), H_T],
  ["GET", T("trades"), H_T],
  ["GET", T("trades&orderId=OID-7"), H_T],
  ["GET", T("trades&orderId=x%20y"), H_T],
  ["POST", T("cancel-order&orderId=Q-1"), HTJ, null, JSON.stringify({ orderId: 12345 })],
  ["POST", T("cancel-order&orderId=Q-1"), HTJ, null, "{}"],
  ["POST", T("cancel-order"), HTJ, null, JSON.stringify({ orderId: "STUCK" })],
  ["POST", T("modify-order"), HTJ, null, JSON.stringify({ orderId: "OID-3", dhanClientId: "SOMEONEELSE", orderType: "STOP_LOSS", validity: "DAY", quantity: 75, price: 101, triggerPrice: 100, legName: "ENTRY_LEG" })],
  ["POST", T("modify-order"), HTJ, null, JSON.stringify({ orderId: "OID-3", orderType: "LIMIT" })],
  ["POST", T("modify-order"), HTJ, null, JSON.stringify({ orderType: "LIMIT", validity: "DAY" })],
  // the trading lock (first run → unlocked) and the order guard (results depend on the IST clock,
  // which both proxies read at the same moment)
  ["GET", T("panic-lock-state")],
  ["POST", T("place-order"), HTJ, null, JSON.stringify(ORDER)],
  ["POST", T("place-order"), HTJ, null, armed({ liveArmed: "true" })],
  ["POST", T("place-order"), HTJ, null, armed({ lots: 0 })],
  ["POST", T("place-order"), HTJ, null, armed({ securityId: "" })],
  ["POST", T("place-order"), HTJ, null, armed({ transactionType: "HOLD" })],
  ["POST", T("place-order"), HTJ, null, armed({ securityId: "99999" })],
  ["POST", T("place-order"), HTJ, null, armed({ lots: 11 })],
  ["POST", T("place-order"), HTJ, null, armed({ orderType: "LIMIT", price: 2000 })],
  ["POST", T("place-order"), HTJ, null, armed({ correlationId: "c-1" })],
  ["POST", T("place-order"), HTJ, null, armed({ orderType: "LIMIT", price: 100.5, lots: 1 })],
  ["POST", T("place-order"), HTJ, null, armed({ securityId: "2885", exchangeSegment: "NSE_EQ" })],
  ["POST", T("place-order"), HTJ, null, armed({ lots: "3" })],
  ["POST", T("place-order"), HTJ, null, armed({ lots: 4, limits: { maxOrdersPerMinute: 4, maxLotsPerOrder: 50 } })],
  ["POST", T("panic-set-lock"), J, null, JSON.stringify({ state: "locked-by-user", intentId: "lock-1" })],
  ["POST", T("place-order"), HTJ, null, armed({ lots: 5 })],
  ["POST", T("basket-deploy"), HTJ, null, JSON.stringify({ basket: { legs: [] } })],
  ["POST", T("panic-set-lock"), J, null, JSON.stringify({ state: "locked-by-mtm-loss" })],
  ["POST", T("panic-set-lock"), J, null, JSON.stringify({ state: "unlocked", intentId: "lock-2" })],
  ["LOCKFILE", "{corrupt"],
  ["GET", T("panic-lock-state")],
  ["POST", T("place-order"), HTJ, null, armed({ lots: 6 })],
  ["POST", T("panic-set-lock"), J, null, JSON.stringify({ state: "unlocked" })],
  ["LOCKFILE", () => lossLock(60000)],
  ["POST", T("panic-set-lock"), J, null, JSON.stringify({ state: "unlocked", typedFigure: "12,345.50" })],
  ["LOCKFILE", () => lossLock(700000)],
  ["POST", T("panic-set-lock"), J, null, JSON.stringify({ state: "unlocked", typedFigure: "12,000" })],
  ["POST", T("panic-set-lock"), J, null, JSON.stringify({ state: "unlocked", typedFigure: "₹12,345.50", intentId: "lock-3" })],
  // baskets: resolve only, never an order
  ["POST", T("basket-deploy"), HTJ, null, JSON.stringify({ basket: { legs: [] } })],
  ["POST", T("basket-deploy&symbol=TCS"), HTJ, null, JSON.stringify({ basket: { legs: [{}] } })],
  ["POST", T("basket-deploy"), HTJ, null, BASKET],
  // the risk engine (paper only)
  ["POST", T("risk-arm"), J, null, JSON.stringify(ARM)],
  ["POST", T("risk-arm"), J, null, JSON.stringify({ ...ARM, optionType: "XX" })],
  ["POST", T("risk-arm"), J, null, JSON.stringify({ ...ARM, trailing: { mode: "step-ratchet", params: { A: 0, stepX: 0, stepY: 1 } } })],
  ["POST", T("risk-arm"), J, null, JSON.stringify({ ...ARM, securityId: 25, side: "BUY", optionType: "PE" })],
  ["POST", T("risk-disarm&id=2"), J, null, "{}"],
  ["POST", T("risk-disarm"), J, null, JSON.stringify({ id: "2" })],
  ["POST", T("risk-disarm"), J, null, JSON.stringify({ id: 1 })],
  ["GET", T("risk-status")],
  // the panic controls (the lock never blocks them)
  ["POST", T("panic-set-lock"), J, null, JSON.stringify({ state: "locked-by-user", intentId: "lock-4" })],
  ["POST", T("panic-cancel-all"), HTJ, null, JSON.stringify({ intentId: "f7-1", source: "button" })],
  ["POST", T("panic-close-all"), HTJ, null, JSON.stringify({ intentId: "f6-1" })],
  ["POST", T("panic-close-all"), J, null, "{}"],
];
const ENGINE_NOTE = "background engine not ported (Rust 501 ENGINE_NOT_PORTED)";
const IVHIST_NOTE = "own IV history not ported (Rust 501 IV_HISTORY_NOT_PORTED)";
const RECCFG_NOTE = "recorder settings not ported (Rust 501 RECORDER_CONFIG_NOT_PORTED)";
/** Known-by-design routes: Node's status (by request) and the Rust 501 code they are pinned to. */
const NOT_PORTED_NOTES = new Map([
  [ENGINE_NOTE, "ENGINE_NOT_PORTED"],
  [IVHIST_NOTE, "IV_HISTORY_NOT_PORTED"],
  [RECCFG_NOTE, "RECORDER_CONFIG_NOT_PORTED"],
]);
const SNAP = "/api/x/snapshots?symbol=NIFTY&from=2025-10-21&to=2025-10-21";
const SNAP_CSV = "/api/x/snapshots.csv?symbol=NIFTY&from=2025-10-21&to=2025-10-21";
const CASES = [
  // security model
  ["GET", "/nope"],
  ["GET", "/health", { Host: "evil.example" }],
  ["GET", "/health", { Origin: "https://evil.example" }],
  ["OPTIONS", "/api/nse-proxy", { Origin: "http://localhost:5173" }],
  ["PUT", "/health"],
  ["POST", "/api/nse-proxy"],
  ["GET", "/api/broker-session-login"],
  ["GET", "/api/dhan-proxy?endpoint=place-order"],
  ["GET", "/api/yahoo-chart?symbol=bad%20sym", ORIGIN],
  // yahoo
  ["GET", "/api/yahoo-chart?symbol=NIFTY&interval=D&fromDate=2025-10-01&toDate=2025-10-21", ORIGIN],
  ["GET", "/api/yahoo-chart?symbol=NIFTY&interval=D&fromDate=2025-10-01&toDate=2025-10-21"],
  ["GET", "/api/yahoo-chart?symbol=nifty&interval=5"],
  ["GET", "/api/yahoo-chart?symbol=NIFTY&interval=W"],
  ["GET", "/api/yahoo-chart?symbol=NIFTY&fromDate=2025-02-30"],
  ["GET", "/api/yahoo-chart?symbol=NIFTY&toDate=21-10-2025"],
  ["GET", "/api/yahoo-chart"],
  ["GET", "/api/yahoo-chart?symbol=BANKNIFTY"],
  ["GET", "/api/yahoo-chart?symbol=RELIANCE"],
  // nse-proxy
  ["GET", "/api/nse-proxy?endpoint=option-chain&symbol=NIFTY", ORIGIN],
  ["GET", "/api/nse-proxy?endpoint=option-chain&symbol=NIFTY&expiry=2025-11-04"],
  ["GET", "/api/nse-proxy?endpoint=option-chain&symbol=nifty&expiry=04-Nov-2025"],
  ["GET", "/api/nse-proxy?endpoint=option-chain&symbol=NIFTY&expiry=2030-01-01"],
  ["GET", "/api/nse-proxy?endpoint=option-chain&symbol=BANKNIFTY"],
  ["GET", "/api/nse-proxy?endpoint=option-chain&symbol=SENSEX"],
  ["GET", "/api/nse-proxy?endpoint=option-chain&symbol=TCS"],
  ["GET", "/api/nse-proxy?endpoint=option-chain&expiry=bad"],
  ["GET", "/api/nse-proxy?endpoint=option-chain&symbol=TOO-LONG-SYMBOL-NAME-123"],
  ["GET", "/api/nse-proxy?endpoint=indices"],
  ["GET", "/api/nse-proxy?endpoint=indices"],
  ["GET", "/api/nse-proxy?endpoint=fii-dii"],
  ["GET", "/api/nse-proxy?endpoint=market-status"],
  ["GET", "/api/nse-proxy?endpoint=market-data-pre-open"],
  ["GET", "/api/nse-proxy?endpoint=nope"],
  ["GET", "/api/nse-proxy"],
  // /api/x envelopes
  ["GET", "/api/x/ban-list", ORIGIN],
  ["GET", "/api/x/mwpl"],
  ["GET", "/api/x/lot-sizes"],
  ["GET", "/api/x/participant-oi"],
  ["GET", "/api/x/participant-oi?date=2025-10-20"],
  ["GET", "/api/x/participant-oi?date=2025-10-21"],
  ["GET", "/api/x/participant-vol?date=2025-10-20"],
  ["GET", "/api/x/participant-oi/history?days=3"],
  ["GET", "/api/x/fii-stats?date=2025-10-20"],
  ["GET", "/api/x/fii-stats"],
  ["GET", "/api/x/vix-history?days=30"],
  ["GET", "/api/x/oi-spurts"],
  ["GET", "/api/x/oi-spurts?type=contracts"],
  ["GET", "/api/x/most-active"],
  ["GET", "/api/x/most-active?sort=value"],
  ["GET", "/api/x/most-active?type=futures"],
  ["GET", "/api/x/bhavcopy-fo?date=2025-10-20&symbol=NIFTY"],
  ["GET", "/api/x/bhavcopy-fo?date=2025-10-20&expiry=04-Nov-2025"],
  ["GET", "/api/x/bhavcopy-fo"],
  ["GET", "/api/x/bhavcopy-fo?date=2025-10-21"],
  ["GET", "/api/x/holidays"],
  ["GET", "/api/x/holidays?segment=CM"],
  ["GET", "/api/x/event-calendar"],
  ["GET", "/api/x/bulk-deals"],
  ["GET", "/api/x/block-deals"],
  ["GET", "/api/x/snapshots/status"],
  // the background engine: Node only, the native proxy answers 501 ENGINE_NOT_PORTED (checked below)
  ["GET", "/api/x/engine/status", ORIGIN, ENGINE_NOTE],
  ["POST", "/api/x/engine/alerts", { ...ORIGIN, ...J }, ENGINE_NOTE, JSON.stringify({ rules: [] })],
  ["GET", "/api/x/engine/log?since=0", ORIGIN, ENGINE_NOTE],
  // own IV history and recorder settings: Node only, the native proxy answers 501 (checked below).
  // The shared RECORD_DIR's fixture day is backfilled into Node's IV history on start; a 30-day
  // window leaves it out, so no holiday lookup (upstream call) happens.
  ["GET", "/api/x/iv-history?symbol=NIFTY&days=30", ORIGIN, IVHIST_NOTE, null, 200],
  ["GET", "/api/x/iv-history?symbol=NIFTY&days=2", ORIGIN, IVHIST_NOTE, null, 400],
  ["GET", "/api/x/recorder/config", ORIGIN, RECCFG_NOTE, null, 200],
  ["POST", "/api/x/recorder/config", { ...ORIGIN, ...J }, RECCFG_NOTE, JSON.stringify({ dir: "/x" }), 400],
  // recorded snapshots (a shared RECORD_DIR with one fixture day file; both recorders off)
  ["GET", SNAP, ORIGIN],
  ["GET", `${SNAP}&expiry=28-Oct-2025&type=pe&strike=25000`],
  ["GET", `${SNAP}&limit=1`],
  ["GET", "/api/x/snapshots?symbol=nifty&from=1761020000000&to=1761030000000"],
  ["GET", "/api/x/snapshots?symbol=NIFTY"],
  ["GET", "/api/x/snapshots?symbol=BANKNIFTY&from=2025-10-21"],
  ["GET", "/api/x/snapshots?symbol=NIFTY&from=2025-10-22&to=2025-10-21"],
  ["GET", "/api/x/snapshots?symbol=NIFTY&from=2025-01-01&to=2025-03-01"],
  ["GET", "/api/x/snapshots?symbol=NIFTY&from=yesterday"],
  ["GET", "/api/x/snapshots?symbol=NIFTY&type=XX"],
  ["GET", "/api/x/snapshots"],
  ["GET", SNAP_CSV, ORIGIN],
  ["GET", `${SNAP_CSV}&expiry=2025-10-28&limit=1`],
  ["GET", "/api/x/snapshots.csv?symbol=NIFTY&strike=0"],
  // Dhan: credential policy
  ["GET", "/api/dhan-proxy?endpoint=option-chain"],
  ["GET", "/api/dhan-proxy?endpoint=index-quotes"],
  ["GET", "/api/dhan-proxy?endpoint=historical&securityId=abc"],
  ["GET", "/api/test-connection"],
  ["GET", "/api/dhan-proxy?endpoint=instruments", H_BAD_FORMAT],
  ["GET", "/api/test-connection", H_BAD_FORMAT],
  ["GET", "/api/x/chain-multi?symbol=NIFTY", H_BAD_FORMAT],
  ["GET", "/api/x/ban-list", H_BAD_FORMAT],
  ["GET", "/api/dhan-proxy?endpoint=nope"],
  ["GET", "/api/dhan-proxy"],
  // Dhan: read endpoints
  ["GET", "/api/dhan-proxy?endpoint=expiry-list&symbol=nifty", { ...H, ...ORIGIN }],
  ["GET", "/api/dhan-proxy?endpoint=option-chain", H],
  ["GET", "/api/dhan-proxy?endpoint=option-chain&symbol=NIFTY&expiry=04-Nov-2025", H],
  ["GET", "/api/dhan-proxy?endpoint=option-chain&expiry=2025-11-25", H],
  ["GET", "/api/dhan-proxy?endpoint=option-chain&symbol=BANKNIFTY", H],
  ["GET", "/api/dhan-proxy?endpoint=option-chain&symbol=TCS", H],
  ["GET", "/api/dhan-proxy?endpoint=option-chain&expiry=soon", H],
  ["GET", "/api/dhan-proxy?endpoint=expiry-list&symbol=TCS", H],
  ["GET", "/api/dhan-proxy?endpoint=ltp", H],
  ["GET", "/api/dhan-proxy?endpoint=ltp&symbol=TCS", H],
  ["GET", "/api/dhan-proxy?endpoint=index-quotes", H],
  ["GET", "/api/dhan-proxy?endpoint=index-quotes", H],
  ["GET", "/api/dhan-proxy?endpoint=historical&securityId=13&interval=5&fromDate=2025-01-01&toDate=2025-10-21", H],
  ["GET", "/api/dhan-proxy?endpoint=historical&securityId=35001&exchangeSegment=NSE_FNO&instrument=OPTIDX&interval=D&fromDate=2025-10-01%2009:15&toDate=2025-10-21", H],
  ["GET", "/api/dhan-proxy?endpoint=historical&securityId=13&interval=W", H],
  ["GET", "/api/dhan-proxy?endpoint=historical&securityId=13&fromDate=21-10-2025", H],
  ["GET", "/api/dhan-proxy?endpoint=instruments"],
  ["GET", "/api/test-connection", H],
  ["GET", "/api/test-connection", H_BADTOKEN],
  ["GET", "/api/dhan-proxy?endpoint=ltp", H_BADTOKEN],
  // Dhan: 429 back-off per endpoint family and key
  ["GET", "/api/dhan-proxy?endpoint=option-chain&expiry=2025-10-28", H_RATELIMIT],
  ["GET", "/api/dhan-proxy?endpoint=option-chain&expiry=2025-11-04", H_RATELIMIT],
  ["GET", "/api/dhan-proxy?endpoint=ltp", H_RATELIMIT],
  // chain-multi (NSE without keys, Dhan with them)
  ["GET", "/api/x/chain-multi?symbol=NIFTY&expiries=2025-10-28", ORIGIN],
  ["GET", "/api/x/chain-multi?symbol=NIFTY&expiries=next3"],
  ["GET", "/api/x/chain-multi?symbol=NIFTY&expiries=all"],
  ["GET", "/api/x/chain-multi?symbol=NIFTY&expiries=2030-01-01"],
  ["GET", "/api/x/chain-multi?symbol=NIFTY&expiries=bad"],
  ["GET", "/api/x/chain-multi?symbol=NIFTY&expiries=2025-10-2x,2025"],
  ["GET", "/api/x/chain-multi?symbol=NIFTY&expiries=2025-11-04,28-Oct-2025,2030-01-01", H],
  ["GET", "/api/x/chain-multi?symbol=NIFTY&expiries=next3", H],
  ["GET", "/api/x/chain-multi?symbol=SENSEX", H],
  ["GET", "/api/x/chain-multi?symbol=TCS&expiries=next3", H],
  // Let the 15 s chain caches warmed above expire in both proxies before the NSE cases below
  // (otherwise one answers from cache and the other from last-good, depending on timing).
  ["SLEEP", 16000],
  ["GET", "/api/x/nope"],
  ["GET", "/api/x/oi-spurts?type=bad"],
  ["GET", "/api/x/vix-history?days=1"],
  ["GET", "/api/x/participant-oi?date=2025-13-01"],
  ["GET", "/api/x/"],
  ["GET", "/health/", {}, "health"],
  // 429 handling (Yahoo answers 429 Retry-After: 30, then every Yahoo call is held back)
  ["GET", "/api/yahoo-chart?symbol=TCS"],
  ["GET", "/api/yahoo-chart?symbol=INFY"],
  // NSE bot block last: HTML instead of JSON twice → www.nseindia.com backs off for 60 s
  ["GET", "/api/nse-proxy?endpoint=equity-derivatives"],
  ["GET", "/api/nse-proxy?endpoint=option-chain&symbol=NIFTY&expiry=2025-11-25"],
  ["GET", "/api/nse-proxy?endpoint=option-chain&symbol=NIFTY"],
  ["GET", "/api/x/vix-history?days=60"],
  ["GET", "/api/x/holidays?segment=CD"],
  // trading, last (stage 3b; the native proxy runs with PROXY_TRADING=1)
  ["GET", "/api/dhan-proxy?endpoint=orders", H],
  ["GET", "/api/dhan-proxy?endpoint=risk-status", {}],
  ...TRADE_CASES,
];

const HEADERS = ["content-type", "cache-control", "content-disposition", "x-truncated", "access-control-allow-origin", "vary", "access-control-allow-methods", "access-control-allow-headers", "access-control-max-age", "allow", "retry-after"];

/** Mask epoch-ms values within 3 minutes of now (asOf: Date.now(), cachedAt …); keep data dates. */
function maskNow(text) {
  const now = Date.now();
  return text.replace(/\b1\d{12}\b/g, (m) => (Math.abs(Number(m) - now) < 180000 ? "<now>" : m)).replace(/(Retrying in |retry after )\d+s/g, "$1<n>s");
}

function request(base, method, path, headers, body = null) {
  // fetch() refuses a custom Host header, so use node:http.
  return new Promise((res, rej) => {
    const u = new URL(base + path);
    const req = (u.protocol === "http:" ? import("node:http") : null).then((http) => {
      const r = http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method, headers }, (resp) => {
        const chunks = [];
        resp.on("data", (c) => chunks.push(c));
        resp.on("end", () => res({ status: resp.statusCode, headers: resp.headers, body: Buffer.concat(chunks).toString("utf8") }));
      });
      r.on("error", rej);
      r.end(body ?? undefined);
    });
    req.catch(rej);
  });
}

function compareHealth(a, b) {
  const diffs = [];
  const A = JSON.parse(a.body);
  const B = JSON.parse(b.body);
  for (const k of Object.keys(A)) if (!(k in B)) diffs.push(`missing key ${k}`);
  const same = (path, x, y) => {
    if (JSON.stringify(x) !== JSON.stringify(y)) diffs.push(`${path}: node=${JSON.stringify(x)} rust=${JSON.stringify(y)}`);
  };
  same("status", A.status, B.status);
  same("version", A.version, B.version);
  same("sources", A.sources, B.sources);
  same("security.host", A.security.host, B.security.host);
  same("websocket keys", Object.keys(A.websocket).sort(), Object.keys(B.websocket).filter((k) => k !== "reason").sort());
  same("recorder keys", Object.keys(A.recorder), Object.keys(B.recorder));
  same("cache keys", Object.keys(A.cache), Object.keys(B.cache));
  same("upstreams keys", Object.keys(A.upstreams), Object.keys(B.upstreams));
  for (const s of Object.keys(A.upstreams)) {
    same(`upstreams.${s}.lastError`, A.upstreams[s].lastError, B.upstreams[s].lastError);
    same(`upstreams.${s}.blocked`, A.upstreams[s].blockedUntil !== null, B.upstreams[s].blockedUntil !== null);
    same(`upstreams.${s}.hadSuccess`, A.upstreams[s].lastSuccess !== null, B.upstreams[s].lastSuccess !== null);
  }
  for (const o of A.security.allowedOrigins) if (!B.security.allowedOrigins.includes(o)) diffs.push(`allowedOrigins missing ${o}`);
  return diffs;
}

function readAudit(dir) {
  if (!existsSync(dir)) return [];
  const lines = [];
  for (const f of readdirSync(dir).sort()) {
    for (const l of readFileSync(join(dir, f), "utf8").split("\n")) if (l) lines.push(maskNow(l).replace(/"intentId":"([a-z-]+)-1\d{12}-[0-9a-z]{6}"/g, '"intentId":"$1-<generated>"'));
  }
  return lines.sort();
}

function compareAudit(nodeDir, rustDir) {
  const [a, b] = [readAudit(nodeDir), readAudit(rustDir)];
  const diffs = [];
  if (a.length === 0) diffs.push("node wrote no audit events");
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) {
      diffs.push(`event ${i}\n      node: ${a[i]}\n      rust: ${b[i]}`);
      break;
    }
  }
  return diffs;
}

// ── /ws live feed parity ──────────────────────────────────────────────────────────────────────
// Both proxies connect to the same mock Dhan feed and Kite ticker (mock-feed.mjs). The same browser
// message sequence and the same upstream frames are played against each proxy in turn; the JSON
// every browser receives and every message each proxy sends upstream are compared.
const FEED_ID1 = "FAKEPARFEED1";
const FEED_TOKEN1 = "fake.parity.feed.not-a-secret-01";
const FEED_ID2 = "FAKEPARFEED2";
const FEED_TOKEN2 = "fake.parity.feed.not-a-secret-02";
/** The release grace period both proxies run with here (PROXY_FEED_RELEASE_GRACE_MS; 5 s by default). */
const FEED_GRACE_MS = 1000;

const le = {
  header(code, len, seg, id) {
    const b = Buffer.alloc(len);
    b.writeUInt8(code, 0);
    b.writeUInt16LE(len, 1);
    b.writeUInt8(seg, 3);
    b.writeUInt32LE(id, 4);
    return b;
  },
  ticker(seg, id, ltp, ltt) { const b = le.header(2, 16, seg, id); b.writeFloatLE(ltp, 8); b.writeInt32LE(ltt, 12); return b; },
  prevClose(seg, id, pc) { const b = le.header(6, 16, seg, id); b.writeFloatLE(pc, 8); b.writeInt32LE(1200, 12); return b; },
  oi(seg, id, v) { const b = le.header(5, 12, seg, id); b.writeInt32LE(v, 8); return b; },
  quote(seg, id, ltp) {
    const b = le.header(4, 50, seg, id);
    b.writeFloatLE(ltp, 8); b.writeInt16LE(75, 12); b.writeInt32LE(1761021001, 14); b.writeFloatLE(ltp - 0.35, 18);
    b.writeInt32LE(2500000, 22); b.writeInt32LE(120000, 26); b.writeInt32LE(130000, 30);
    b.writeFloatLE(170, 34); b.writeFloatLE(200.6, 38); b.writeFloatLE(190.25, 42); b.writeFloatLE(160.05, 46);
    return b;
  },
  full(seg, id, ltp) {
    const b = le.header(8, 162, seg, id);
    b.writeFloatLE(ltp, 8); b.writeInt16LE(-3, 12); b.writeInt32LE(1761021002, 14); b.writeFloatLE(99.99, 18);
    for (let o = 22; o < 46; o += 4) b.writeInt32LE(o * 1000, o);
    for (let o = 46; o < 62; o += 4) b.writeFloatLE(100 + o / 7, o);
    for (let l = 0; l < 5; l++) {
      const o = 62 + l * 20;
      b.writeInt32LE(100 + l, o); b.writeInt32LE(200 + l, o + 4); b.writeInt16LE(3, o + 8); b.writeInt16LE(4, o + 10);
      b.writeFloatLE(ltp - 0.05 * (l + 1), o + 12); b.writeFloatLE(ltp + 0.05 * (l + 1), o + 16);
    }
    return b;
  },
  disconnect(code) { const b = le.header(50, 10, 0, 0); b.writeInt16LE(code, 8); return b; },
};

function kiteFrame(packets) {
  const parts = [Buffer.alloc(2)];
  parts[0].writeInt16BE(packets.length, 0);
  for (const p of packets) { const l = Buffer.alloc(2); l.writeInt16BE(p.length, 0); parts.push(l, p); }
  return Buffer.concat(parts);
}
function kiteIndex(token, ltp, close) {
  const p = Buffer.alloc(32);
  p.writeUInt32BE(token, 0);
  [ltp, ltp + 512, ltp - 487, close + 101, close, ltp - close].forEach((v, i) => p.writeInt32BE(v, 4 + i * 4));
  return p;
}

async function feedScenario(base, dhan, kite) {
  const { WebSocket } = await import("ws");
  const browsers = new Map();
  const conns = [];
  const settle = () => sleep(400);
  const open = async (name) => {
    const ws = new WebSocket(`${base.replace("http://", "ws://")}/ws`);
    const msgs = [];
    browsers.set(name, { ws, msgs });
    ws.on("message", (d) => msgs.push(maskNow(d.toString()).replace(/"retryAfterMs":\d+/g, '"retryAfterMs":<n>')));
    await new Promise((res, rej) => { ws.once("open", res); ws.once("error", rej); });
  };
  const send = (name, m) => browsers.get(name).ws.send(typeof m === "string" ? m : JSON.stringify(m));
  const close = async (name) => { browsers.get(name).ws.close(); await settle(); };
  const upstream = async (mock, label) => {
    const c = await mock.next();
    if (!c) throw new Error(`${label}: no upstream connection`);
    conns.push({ label, conn: c });
    return c;
  };
  const health = async () => JSON.parse((await request(base, "GET", "/health", { Host: new URL(base).host })).body).websocket;
  const healths = [];

  await open("A");
  await open("B");
  await settle();
  send("A", { type: "configure", clientId: FEED_ID1, accessToken: FEED_TOKEN1 });
  const d1 = await upstream(dhan, "dhan#1");
  await settle();
  send("A", { type: "subscribe", instruments: [{ ExchangeSegment: "NSE_FNO", SecurityId: 35001 }, { ExchangeSegment: "NSE_FNO", SecurityId: "35002" }, { ExchangeSegment: "IDX_I", SecurityId: "13" }] });
  await settle(); // A's subscribe first, then B's (two sockets race otherwise)
  send("B", { type: "subscribe", instruments: [{ ExchangeSegment: "NSE_FNO", SecurityId: "35002" }, { ExchangeSegment: "BSE_FNO", SecurityId: "35003" }] });
  await settle();
  for (const frame of [
    le.ticker(0, 13, 25123.45, 1761021000),
    le.prevClose(0, 13, 25000),
    le.ticker(0, 13, 24987.6, 1761021001),
    le.quote(2, 35001, 182.4),
    Buffer.concat([le.oi(2, 35002, 5123400), le.header(1, 12, 0, 13), le.prevClose(2, 35002, 0.1), le.header(7, 8, 0, 0)]),
    le.full(8, 35003, 100.5),
    Buffer.concat([le.ticker(2, 35002, 0.15, 5), le.ticker(9, 77, 1.25, 6), le.ticker(0, 25, 56000.5, 7).subarray(0, 12)]),
    le.ticker(0, 51, 0.1 + 0.2, 8),
  ]) d1.ws.send(frame);
  d1.ws.send('{"type":"hello"}'); // a text frame: parsed as bytes, yields nothing
  await settle();
  await open("C"); // status + the pinned index ticks only
  await settle();
  send("C", { type: "subscribe", instruments: [{ ExchangeSegment: "BSE_FNO", SecurityId: "35003" }] }); // streaming already: latest tick at once
  await settle();
  send("A", { type: "unsubscribe", instruments: [{ ExchangeSegment: "NSE_FNO", SecurityId: "35001" }, { ExchangeSegment: "IDX_I", SecurityId: "13" }] });
  await settle();
  d1.ws.send(le.ticker(2, 35001, 183, 10)); // in its grace period: kept, sent to nobody
  await settle();
  send("A", { type: "subscribe", instruments: [{ ExchangeSegment: "NSE_FNO", SecurityId: "35001" }] }); // back within the grace period: no churn
  await settle();
  send("A", { type: "unsubscribe", instruments: [{ ExchangeSegment: "NSE_FNO", SecurityId: "35001" }] });
  await sleep(FEED_GRACE_MS + 500); // released for good: RequestCode 22
  await close("B"); // 35002 stays (A's); 35003 stays (C's)
  await sleep(FEED_GRACE_MS + 500);
  healths.push(await health());
  // Per-socket budgets: 120 subscribe/unsubscribe messages and 30 others per 10 s, then RATE_LIMITED.
  await open("E");
  await settle();
  for (let i = 0; i < 121; i++) send("E", { type: "unsubscribe", instruments: [{ ExchangeSegment: "NSE_FNO", SecurityId: "9" }] });
  for (let i = 0; i < 31; i++) send("E", { type: "nope" });
  await settle();
  await close("E");
  // At most 1000 instruments per socket.
  await open("F");
  await settle();
  for (let k = 0; k < 10; k++) send("F", { type: "subscribe", instruments: Array.from({ length: 100 }, (_, i) => ({ ExchangeSegment: "NSE_FNO", SecurityId: String(60000 + k * 100 + i) })) });
  send("F", { type: "subscribe", instruments: [{ ExchangeSegment: "NSE_FNO", SecurityId: "61000" }] });
  await settle();
  await close("F");
  await sleep(FEED_GRACE_MS + 500); // F's 1000 instruments released (10 × RequestCode 22)
  healths.push(await health());
  for (const m of [
    { type: "subscribe", instruments: [] },
    { type: "subscribe", instruments: [{ ExchangeSegment: "NSE", SecurityId: "1" }] },
    { type: "configure", clientId: "x", accessToken: "y" },
    { type: "configure", clientId: FEED_ID1 },
    { type: "configure", broker: "zerodha", apiKey: "bad-key", accessToken: "t" },
    { type: "nope" },
    "not json",
    "[1,2]",
  ]) send("A", m);
  await settle();
  d1.ws.send(le.disconnect(807));
  await settle();
  d1.ws.close(1000, "bye");
  await settle();
  send("A", { type: "configure", clientId: FEED_ID1, accessToken: FEED_TOKEN1 }); // halted: same keys
  await settle();
  healths.push(await health());
  send("A", { type: "unconfigure" });
  await settle();
  send("A", { type: "configure", broker: "zerodha", apiKey: "fakeparkey01", accessToken: "fakepartoken01" });
  const k1 = await upstream(kite, "kite#1");
  await settle();
  k1.ws.send(kiteFrame([kiteIndex(256265, 2504135, 2493615), kiteIndex(260105, 5600050, 5500000)]));
  k1.ws.send(Buffer.alloc(1)); // heartbeat
  k1.ws.send(kiteFrame([kiteIndex(999, 1, 1)])); // not an index we asked for
  k1.ws.send(kiteFrame([kiteIndex(257801, 2650000, 0)])); // no previous close
  await settle();
  await open("D"); // replay includes the Zerodha ticks
  await settle();
  healths.push(await health());
  send("A", { type: "configure", clientId: FEED_ID2, accessToken: FEED_TOKEN2 }); // Dhan takes over
  const d2 = await upstream(dhan, "dhan#2");
  await settle();
  d2.ws.send(Buffer.concat([le.ticker(2, 35002, 0.2, 9), le.disconnect(805)]));
  await settle();
  healths.push(await health());
  await close("A"); // the owner leaves: no other keys → the feed stops
  await close("C");
  await close("D");
  await sleep(300);
  const extra = dhan.pendingCount() + kite.pendingCount();
  dhan.drain();
  kite.drain();
  return {
    browsers: Object.fromEntries([...browsers].map(([k, v]) => [k, v.msgs])),
    upstream: conns.map(({ label, conn }) => ({ label, path: conn.path, received: conn.received, closed: conn.closed })),
    healths,
    extra,
  };
}

function compareFeed(a, b) {
  const diffs = [];
  const cmp = (label, x, y) => {
    const n = Math.max(x.length, y.length);
    for (let i = 0; i < n; i++) {
      if (x[i] !== y[i]) {
        diffs.push(`${label}[${i}]\n      node: ${x[i]}\n      rust: ${y[i]}`);
        return;
      }
    }
  };
  for (const name of Object.keys(a.browsers)) cmp(`browser ${name}`, a.browsers[name], b.browsers[name] ?? []);
  cmp("upstream connections", a.upstream.map((u) => `${u.label} ${u.path} closed=${u.closed}`), b.upstream.map((u) => `${u.label} ${u.path} closed=${u.closed}`));
  for (let i = 0; i < a.upstream.length; i++) cmp(`upstream ${a.upstream[i].label} messages`, a.upstream[i].received, b.upstream[i]?.received ?? []);
  cmp("health websocket", a.healths.map((h) => JSON.stringify(h)), b.healths.map((h) => JSON.stringify(h)));
  if (a.extra || b.extra) diffs.push(`unexpected upstream reconnects: node=${a.extra} rust=${b.extra}`);
  return diffs;
}

async function main() {
  console.log("building proxy-rs …");
  execFileSync("cargo", ["build", "-q", "-p", "proxy-rs"], { cwd: REPO, stdio: "inherit" });
  const mock = await startMock();
  const [dhanFeed, kiteFeed] = [await startMockFeed(), await startMockFeed()];
  const work = mkdtempSync(join(tmpdir(), "proxy-parity-"));
  const nodeDir = join(work, "node");
  mkdirSync(nodeDir);
  copyFileSync(join(REPO, "proxy-server.mjs"), join(nodeDir, "proxy-server.mjs"));
  symlinkSync(join(REPO, "server"), join(nodeDir, "server"));
  symlinkSync(join(REPO, "node_modules"), join(nodeDir, "node_modules"));

  const [nodePort, rustPort] = [await freePort(), await freePort()];
  // A shared snapshot store with one fixture day (2025-10-21 IST) for /api/x/snapshots.
  const recordDir = join(work, "snapshots");
  mkdirSync(join(recordDir, "NIFTY"), { recursive: true });
  const TS = 1761021000000; // 2025-10-21 10:00 IST
  const snapLine = (ts, exp, spot) => JSON.stringify({ v: 1, ts, symbol: "NIFTY", expiry: exp, spot, source: "nse", rows: [[25000, 0, 120, 1, 0, 10, 0, 0, null, null], [25000, 1, 60.5, 2, 3, 12, 60, 61, 75, 150], [25100, 0, 80.46, 10, 5, 11.11, 80.4, 80.5, null, null]] });
  writeFileSync(join(recordDir, "NIFTY", "2025-10-21.ndjson"), [snapLine(TS, "2025-10-28", 25145.1), "not json", "", snapLine(TS + 60000, "2025-11-04", 25146), `${snapLine(TS + 120000, "2025-10-28", 25150.5)}\r`, '{"v":1,"ts":1761021180000,"symbol":"NIFTY","expiry":"a,\\"b","spot":1,"rows":[[1,1,1,1,1,1,1,1]]}'].join("\n") + "\n");
  const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(PROXY_|DHAN_|RECORD_)/.test(k)));
  const wsMap = JSON.stringify([["wss://api-feed.dhan.co", dhanFeed.url], ["wss://ws.kite.trade", kiteFeed.url]]);
  // VITEST=1 keeps the Kite instrument dump cache in memory (zerodhaInstruments.mjs `dailyCache`).
  const node = spawn(process.execPath, ["--preserve-symlinks", "--import", join(HERE, "fetch-redirect.mjs"), join(nodeDir, "proxy-server.mjs")], {
    cwd: nodeDir,
    env: { ...cleanEnv, PROXY_PORT: String(nodePort), PARITY_MOCK_BASE: mock.base, PARITY_WS_MAP: wsMap, VITEST: "1", RECORD_DIR: recordDir, PROXY_FEED_RELEASE_GRACE_MS: String(FEED_GRACE_MS) },
    stdio: ["ignore", "ignore", "pipe"],
  });
  const rust = spawn(join(REPO, "target/debug/proxy-rs"), [], {
    env: {
      ...cleanEnv,
      PROXY_PORT: String(rustPort),
      PROXY_CACHE_DIR: join(work, "rust-cache"),
      PROXY_NSE_BASE: `${mock.base}/nse`,
      PROXY_NSE_ARCHIVES_BASE: `${mock.base}/arch`,
      PROXY_YAHOO_BASE: `${mock.base}/yahoo`,
      PROXY_DHAN_BASE: `${mock.base}/dhan`,
      PROXY_DHAN_IMAGES_BASE: `${mock.base}/dhanimg`,
      PROXY_DHAN_FEED_URL: dhanFeed.url,
      PROXY_KITE_WS_URL: kiteFeed.url,
      PROXY_KITE_API_BASE: `${mock.base}/kite`,
      PROXY_TRADING: "1",
      PROXY_FEED_RELEASE_GRACE_MS: String(FEED_GRACE_MS),
      RECORD_DIR: recordDir,
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let nodeErr = "";
  node.stderr.on("data", (d) => { nodeErr += d; });
  const stop = () => {
    node.kill();
    rust.kill();
    void mock.close();
    void dhanFeed.close();
    void kiteFeed.close();
    rmSync(work, { recursive: true, force: true });
  };

  let failed = 0;
  let known = 0;
  try {
    const NB = `http://127.0.0.1:${nodePort}`;
    const RB = `http://127.0.0.1:${rustPort}`;
    await waitUp(NB, node, "node proxy").catch((e) => { throw new Error(`${e.message}\n${nodeErr}`); });
    await waitUp(RB, rust, "proxy-rs");
    await sleep(500); // both warm their NSE session on start

    const h0 = compareHealth(await request(NB, "GET", "/health", ORIGIN), await request(RB, "GET", "/health", ORIGIN));
    console.log(h0.length ? `✗ /health (start)\n    ${h0.join("\n    ")}` : "✓ /health (start): shape matches");
    failed += h0.length ? 1 : 0;

    for (const [method, path, headers = {}, note, body = null, nodeStatus = 200] of CASES) {
      if (method === "SLEEP") {
        await sleep(path);
        continue;
      }
      if (method === "LOCKFILE") {
        // The same trading-lock record in both proxies' lock files.
        const content = typeof path === "function" ? path() : path;
        for (const dir of [join(nodeDir, ".cache"), join(work, "rust-cache")]) {
          mkdirSync(dir, { recursive: true });
          writeFileSync(join(dir, "trading-lock.json"), content);
        }
        continue;
      }
      const hostHeaders = { Host: headers.Host };
      const [a, b] = [
        await request(NB, method, path, { ...headers, Host: hostHeaders.Host ?? `127.0.0.1:${nodePort}` }, body),
        await request(RB, method, path, { ...headers, Host: hostHeaders.Host ?? `127.0.0.1:${rustPort}` }, body),
      ];
      if (note === "health") {
        const hd = compareHealth(a, b);
        console.log(hd.length ? `✗ ${method} ${path}\n    ${hd.join("\n    ")}` : `✓ ${method} ${path}: health shape matches`);
        failed += hd.length ? 1 : 0;
        continue;
      }
      const diffs = [];
      if (a.status !== b.status) diffs.push(`status node=${a.status} rust=${b.status}`);
      for (const h of HEADERS) if ((a.headers[h] ?? "") !== (b.headers[h] ?? "")) diffs.push(`header ${h}: node=${a.headers[h]} rust=${b.headers[h]}`);
      const [ab, bb] = [maskNow(a.body), maskNow(b.body)];
      if (ab !== bb) {
        let i = 0;
        while (i < ab.length && ab[i] === bb[i]) i++;
        const from = Math.max(0, i - 200);
        diffs.push(`body (first difference at byte ${i})\n      node: …${ab.slice(from, i + 400)}\n      rust: …${bb.slice(from, i + 400)}`);
      }
      const label = `${method} ${path}${headers.Origin ? ` (Origin ${headers.Origin})` : ""}${headers.Host ? ` (Host ${headers.Host})` : ""}`;
      if (process.env.PARITY_VERBOSE) console.log(`    node: ${ab.slice(0, 300)}\n    rust: ${bb.slice(0, 300)}`);
      if (NOT_PORTED_NOTES.has(note)) {
        // Known by design, but pinned: Node serves the route, Rust answers a clear 501.
        const want = NOT_PORTED_NOTES.get(note);
        let code = null;
        try { code = JSON.parse(b.body).code; } catch { /* not JSON */ }
        if (a.status === nodeStatus && b.status === 501 && code === want) {
          known++;
          console.log(`~ ${label}: ${note} (node ${a.status}, rust ${b.status})`);
        } else {
          failed++;
          console.log(`✗ ${label}: expected node ${nodeStatus} / rust 501 ${want}, got node ${a.status} / rust ${b.status} ${code ?? ""}`);
        }
        continue;
      }
      if (diffs.length === 0) console.log(`✓ ${label} → ${a.status} (${a.body.length} bytes)`);
      else if (note) {
        known++;
        console.log(`~ ${label}: ${note} (node ${a.status}, rust ${b.status})`);
      } else {
        failed++;
        console.log(`✗ ${label}\n    ${diffs.join("\n    ")}`);
      }
    }

    // The audit logs both proxies wrote for the trading cases (timestamps and generated intent ids
    // masked; sorted, since concurrent panic legs may log in a different order).
    const ad = compareAudit(join(nodeDir, ".cache", "audit"), join(work, "rust-cache", "audit"));
    console.log(ad.length ? `✗ trading audit log\n    ${ad.join("\n    ")}` : `✓ trading audit log: ${readAudit(join(nodeDir, ".cache", "audit")).length} events identical`);
    failed += ad.length ? 1 : 0;

    const h1 = compareHealth(await request(NB, "GET", "/health"), await request(RB, "GET", "/health"));
    console.log(h1.length ? `✗ /health (end)\n    ${h1.join("\n    ")}` : "✓ /health (end): upstream health matches");
    failed += h1.length ? 1 : 0;

    const fa = await feedScenario(NB, dhanFeed, kiteFeed);
    const fb = await feedScenario(RB, dhanFeed, kiteFeed);
    const fd = compareFeed(fa, fb);
    const counts = `${Object.values(fa.browsers).reduce((n, m) => n + m.length, 0)} browser messages, ${fa.upstream.reduce((n, u) => n + u.received.length, 0)} upstream messages, ${fa.upstream.length} upstream connections`;
    console.log(fd.length ? `✗ /ws live feed\n    ${fd.join("\n    ")}` : `✓ /ws live feed: ${counts} identical`);
    if (process.env.PARITY_VERBOSE) console.log(JSON.stringify(fa, null, 1));
    failed += fd.length ? 1 : 0;
    const h2 = compareHealth(await request(NB, "GET", "/health"), await request(RB, "GET", "/health"));
    console.log(h2.length ? `✗ /health (after /ws)\n    ${h2.join("\n    ")}` : "✓ /health (after /ws): upstream health matches");
    failed += h2.length ? 1 : 0;
  } finally {
    stop();
  }
  console.log(`\n${CASES.filter((c) => c[0] !== "SLEEP" && c[0] !== "LOCKFILE").length + 5} checks: ${failed} unexpected difference(s), ${known} known (by design).`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
