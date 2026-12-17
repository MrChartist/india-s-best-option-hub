#!/usr/bin/env node
// Parity check: the Node proxy (proxy-server.mjs) and the native proxy (proxy-rs) against the same
// mock upstream, same requests in the same order; status, key headers and body bytes compared.
//
//   node crates/proxy-rs/tests/parity/parity.mjs        (from the repo root; builds proxy-rs first)
//
// The Node proxy runs from a temp copy of proxy-server.mjs (server/ and node_modules/ symlinked) so
// its .cache/ and .env are isolated, with fetch() redirected to the mock by fetch-redirect.mjs.
// Nothing here reaches the internet. Exit code 1 on any unexpected difference.
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, copyFileSync, symlinkSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import net from "node:net";
import { startMock } from "./mock-upstream.mjs";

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
  // native-only, last: trading is not ported, so the native proxy answers 503 where Node trades
  ["GET", "/api/dhan-proxy?endpoint=orders", H, "trading not ported (503 by design)"],
  ["GET", "/api/dhan-proxy?endpoint=risk-status", {}, "trading not ported (503 by design)"],
];

const HEADERS = ["content-type", "cache-control", "content-disposition", "x-truncated", "access-control-allow-origin", "vary", "access-control-allow-methods", "access-control-allow-headers", "access-control-max-age", "allow", "retry-after"];

/** Mask epoch-ms values within 3 minutes of now (asOf: Date.now(), cachedAt …); keep data dates. */
function maskNow(text) {
  const now = Date.now();
  return text.replace(/\b1\d{12}\b/g, (m) => (Math.abs(Number(m) - now) < 180000 ? "<now>" : m)).replace(/(Retrying in |retry after )\d+s/g, "$1<n>s");
}

function request(base, method, path, headers) {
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
      r.end();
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

async function main() {
  console.log("building proxy-rs …");
  execFileSync("cargo", ["build", "-q", "-p", "proxy-rs"], { cwd: REPO, stdio: "inherit" });
  const mock = await startMock();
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
  const node = spawn(process.execPath, ["--import", join(HERE, "fetch-redirect.mjs"), join(nodeDir, "proxy-server.mjs")], {
    cwd: nodeDir,
    env: { ...cleanEnv, PROXY_PORT: String(nodePort), PARITY_MOCK_BASE: mock.base, RECORD_DIR: recordDir },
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

    for (const [method, path, headers = {}, note] of CASES) {
      if (method === "SLEEP") {
        await sleep(path);
        continue;
      }
      const hostHeaders = { Host: headers.Host };
      const [a, b] = [
        await request(NB, method, path, { ...headers, Host: hostHeaders.Host ?? `127.0.0.1:${nodePort}` }),
        await request(RB, method, path, { ...headers, Host: hostHeaders.Host ?? `127.0.0.1:${rustPort}` }),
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
      if (diffs.length === 0) console.log(`✓ ${label} → ${a.status} (${a.body.length} bytes)`);
      else if (note) {
        known++;
        console.log(`~ ${label}: ${note} (node ${a.status}, rust ${b.status})`);
      } else {
        failed++;
        console.log(`✗ ${label}\n    ${diffs.join("\n    ")}`);
      }
    }

    const h1 = compareHealth(await request(NB, "GET", "/health"), await request(RB, "GET", "/health"));
    console.log(h1.length ? `✗ /health (end)\n    ${h1.join("\n    ")}` : "✓ /health (end): upstream health matches");
    failed += h1.length ? 1 : 0;
  } finally {
    stop();
  }
  console.log(`\n${CASES.filter((c) => c[0] !== "SLEEP").length + 2} checks: ${failed} unexpected difference(s), ${known} known (by design).`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
