/** The API Bridge through the real proxy: HTTP routes, the trusted-client rule and the /ws index relay. */
import { networkInterfaces } from "node:os";
import { request } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { startFakeBridge } from "./brokers/apibridgeFake.testutil.mjs";
import { MAX_TICK_AGE_MS, toRelayTick } from "./lib/bridgeIndexRelay.mjs";

// A Dhan configure must never reach the real feed host.
vi.mock("ws", async (orig) => {
  const real = await orig();
  class LocalOnlyWebSocket extends real.WebSocket {
    constructor(address, ...rest) {
      super(String(address).startsWith("wss://api-feed.dhan.co") ? "ws://127.0.0.1:9/" : address, ...rest);
    }
  }
  return { ...real, default: LocalOnlyWebSocket, WebSocket: LocalOnlyWebSocket };
});

const { server } = await import("../proxy-server.mjs");

let fake;
let port;
beforeAll(async () => {
  fake = await startFakeBridge();
  await new Promise((r) => server.listen(0, "0.0.0.0", r));
  port = server.address().port;
});
afterAll(async () => {
  await new Promise((r) => server.close(() => r()));
  await fake.stop();
});
beforeEach(() => Object.assign(fake.state, { demo: false, stale: false, key: null, fail: null, requests: [], sockets: [] }));

const header = (over = {}) => Buffer.from(JSON.stringify({ baseUrl: fake.url, apiKey: "", ...over })).toString("base64");
function get(path, { host = "127.0.0.1", creds = header() } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ host, port, path, headers: { Host: "127.0.0.1:4002", "x-broker-credentials": creds } }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d));
      res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
    });
    req.on("error", reject);
    req.end();
  });
}
const proxied = (endpoint, rest = "") => `/api/broker-proxy?broker=apibridge&endpoint=${endpoint}${rest}`;

describe("proxy routes for the API Bridge", () => {
  it("serves the chain and tests the connection", async () => {
    const chain = await get(proxied("option-chain", "&symbol=NIFTY&expiry=2026-12-29"));
    expect(chain).toMatchObject({ status: 200, body: { status: "success", expiry: "2026-12-29", data: { last_price: 25010 } } });
    expect((await get("/api/broker-test-connection?broker=apibridge")).body).toMatchObject({ status: "success" });
  });

  it("refuses demo data, orders, portfolio reads and other hosts", async () => {
    fake.state.demo = true;
    expect(await get(proxied("option-chain", "&symbol=BANKNIFTY&expiry=2026-12-29"))).toMatchObject({ status: 422, body: { code: "BRIDGE_DEMO_MODE" } });
    expect(await get(proxied("place-order"))).toMatchObject({ status: 403, body: { code: "ORDER_PATH_BLOCKED" } });
    expect(await get(proxied("positions"))).toMatchObject({ status: 422, body: { code: "CAPABILITY_UNSUPPORTED" } });
    fake.state.requests.length = 0;
    expect(await get(proxied("ltp", "&symbol=NIFTY"), { creds: header({ baseUrl: "http://169.254.169.254" }) })).toMatchObject({ status: 422, body: { code: "BROKER_INPUT_INVALID" } });
    expect(fake.state.requests).toEqual([]);
  });

  it("keeps a stale answer's own time instead of saving it as the last good one", async () => {
    fake.state.stale = true;
    const at = Date.parse("2026-12-23T10:15:00.000+05:30");
    const path = proxied("option-chain", "&symbol=FINNIFTY&expiry=2026-12-29");
    expect((await get(path)).body).toMatchObject({ stale: true, cachedAt: at });
  });

  const lan = Object.values(networkInterfaces()).flat().find((i) => i && i.family === "IPv4" && !i.internal)?.address;
  it.skipIf(!lan)("does not lend the Bridge's same-computer trust to other machines", async () => {
    for (const path of [proxied("ltp", "&symbol=NIFTY"), "/api/broker-test-connection?broker=apibridge"]) {
      expect(await get(path, { host: lan })).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
    }
    expect(fake.state.requests).toEqual([]);
  });
});

describe("API Bridge index feed on /ws", () => {
  async function open() {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Host: "127.0.0.1:4002" } });
    const log = [];
    ws.on("message", (raw) => log.push(JSON.parse(String(raw))));
    await new Promise((resolve, reject) => ws.on("open", resolve).on("error", reject));
    const find = (pred) => vi.waitFor(() => { const m = log.find(pred); expect(m).toBeTruthy(); return m; }, { timeout: 3000 });
    return { ws, log, find, send: (m) => ws.send(JSON.stringify(m)) };
  }
  const configure = () => ({ type: "configure", broker: "apibridge", baseUrl: fake.url, apiKey: "" });
  const tick = (over = {}) => ({ type: "tick", symbol: "NSE:NIFTY", ltp: 25100, open: 25000, high: 25150, low: 24950, close: 25000, broker: "zerodha", receivedAt: Date.now(), ...over });
  const upstream = () => vi.waitFor(() => { expect(fake.state.sockets[0]?.received.length).toBeGreaterThan(0); return fake.state.sockets[0]; }, { timeout: 3000 });

  it("relays index ticks on the app's own keys and stops with the last browser", async () => {
    const c = await open();
    c.send(configure());
    const up = await upstream();
    expect(up.path).toBe("/v1/stream");
    expect(up.received[0]).toMatchObject({ op: "subscribe", mode: "quote", symbols: expect.arrayContaining(["NSE:NIFTY", "BSE:SENSEX", "NSE:INDIAVIX"]) });
    up.send({ type: "snapshot", ticks: [tick()] });
    expect(await c.find((m) => m.key === "IDX_I:13")).toMatchObject({ source: "bridge", symbol: "NIFTY", ltp: 25100, change: 100, changePercent: 0.4 });
    await c.find((m) => m.type === "status" && m.bridgeConnected === true && m.dhanConnected === false);
    c.ws.close();
    await vi.waitFor(() => expect(up.closed).toBe(true));
  });

  it("stays connected while any account in the Bridge is up, even without ticks", async () => {
    const c = await open();
    c.send(configure());
    const up = await upstream();
    const status = (accountId, connected) => up.send({ type: "status", accountId, broker: "zerodha", connected });
    status("a", true);
    await c.find((m) => m.type === "status" && m.bridgeConnected === true);
    status("b", false);
    status("a", false);
    await c.find((m) => /broker feed in the API Bridge is down/.test(m.bridgeMessage ?? ""));
    const states = c.log.filter((m) => m.type === "status").map((m) => m.bridgeConnected);
    expect(states.slice(states.indexOf(true))).toEqual([true, false]);
    c.ws.close();
  });

  it("never opens the stream of a Bridge in demo mode", async () => {
    fake.state.demo = true;
    const c = await open();
    c.send(configure());
    expect(await c.find((m) => /demo mode/.test(m.bridgeMessage ?? ""))).toMatchObject({ bridgeConnected: false });
    expect(fake.state.sockets).toHaveLength(0);
    c.ws.close();
  });

  it("asks for a key once instead of retrying, and rejects other hosts", async () => {
    fake.state.key = "mcb_test_key_000001";
    const c = await open();
    c.send(configure());
    await c.find((m) => /needs a valid key/.test(m.bridgeMessage ?? ""));
    c.send({ ...configure(), baseUrl: "http://192.168.1.5:4300" });
    await c.find((m) => m.type === "error" && /not this computer/.test(m.message));
    c.ws.close();
  });

  it("gives way to Dhan", async () => {
    const c = await open();
    c.send(configure());
    const up = await upstream();
    c.send({ type: "configure", clientId: "FAKEBRIDGE1", accessToken: "fake.bridge.token.not-a-secret" });
    await vi.waitFor(() => expect(up.closed).toBe(true));
    c.ws.close();
  });
});

describe("toRelayTick", () => {
  const ref = { symbol: "NIFTY", securityId: 13 };
  it("drops demo, old and priceless ticks", () => {
    const now = 1_000_000;
    const t = { ltp: 10, receivedAt: now, broker: "zerodha" };
    expect(toRelayTick(t, ref, now)).toMatchObject({ ltp: 10, key: "IDX_I:13" });
    expect(toRelayTick(t, ref, now)).not.toHaveProperty("change");
    expect(toRelayTick({ ...t, broker: "demo" }, ref, now)).toBeNull();
    expect(toRelayTick({ ...t, receivedAt: now - MAX_TICK_AGE_MS - 1 }, ref, now)).toBeNull();
    expect(toRelayTick({ ...t, ltp: 0 }, ref, now)).toBeNull();
  });
});
