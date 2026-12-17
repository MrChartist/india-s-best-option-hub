import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import WebSocket, { WebSocketServer } from "ws";

// The /ws relay against a local mock of the Dhan feed: per-socket tick routing, the release grace
// period, the subscribe budgets and the per-socket instrument cap. No network; fake keys only.

const GRACE_MS = 300;
process.env.PROXY_FEED_RELEASE_GRACE_MS = String(GRACE_MS);

const mock = vi.hoisted(() => ({ url: "ws://127.0.0.1:9/" }));
vi.mock("ws", async (orig) => {
  const real = await orig();
  class LocalOnlyWebSocket extends real.WebSocket {
    constructor(address, ...rest) {
      super(String(address).startsWith("wss://api-feed.dhan.co") ? `${mock.url}${String(address).slice("wss://api-feed.dhan.co".length)}` : address, ...rest);
    }
  }
  return { ...real, default: LocalOnlyWebSocket, WebSocket: LocalOnlyWebSocket };
});

const { server, FEED_RELEASE_GRACE_MS, rateLimitedFrame, SubscriptionRegistry } = await import("../proxy-server.mjs");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── mock Dhan feed ──
let feed;
const upstreams = [];
function nextUpstream() {
  return new Promise((resolve) => {
    if (upstreams.length) return resolve(upstreams.shift());
    feed.once("upstream", () => resolve(upstreams.shift()));
  });
}

/** A queue of parsed JSON messages with a "next matching" helper. */
function inbox() {
  const items = [];
  const waiters = [];
  return {
    push(m) {
      const i = waiters.findIndex((w) => w.pred(m));
      if (i >= 0) waiters.splice(i, 1)[0].done(m);
      else items.push(m);
    },
    next(pred = () => true, ms = 3000) {
      return new Promise((done, fail) => {
        const i = items.findIndex(pred);
        if (i >= 0) return done(items.splice(i, 1)[0]);
        const w = { pred, done };
        waiters.push(w);
        setTimeout(() => {
          const j = waiters.indexOf(w);
          if (j >= 0) { waiters.splice(j, 1); fail(new Error("timed out waiting for a message")); }
        }, ms);
      });
    },
    drain() {
      return items.splice(0);
    },
    /** Everything queued that is not a status message. */
    drainNonStatus() {
      return items.splice(0).filter((m) => m.type !== "status");
    },
  };
}

let url = "";
beforeAll(async () => {
  feed = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise((r) => feed.once("listening", r));
  mock.url = `ws://127.0.0.1:${feed.address().port}/`;
  feed.on("connection", (ws) => {
    const box = inbox();
    ws.on("message", (raw) => box.push(JSON.parse(String(raw))));
    upstreams.push({ ws, box });
    feed.emit("upstream");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  url = `ws://127.0.0.1:${server.address().port}/ws`;
});
afterAll(async () => {
  for (const c of feed.clients) c.terminate();
  feed.close();
  server.closeAllConnections?.();
  await new Promise((r) => server.close(() => r()));
});

function open() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const box = inbox();
    ws.on("message", (raw) => box.push(JSON.parse(String(raw))));
    ws.on("open", () => resolve({ ws, box, send: (m) => ws.send(typeof m === "string" ? m : JSON.stringify(m)) }));
    ws.on("error", reject);
  });
}

/** A Dhan ticker packet (code 2): float32 LTP, int32 LTT, little-endian. */
function ticker(seg, id, ltp, ltt = 1) {
  const b = Buffer.alloc(16);
  b.writeUInt8(2, 0);
  b.writeUInt16LE(16, 1);
  b.writeUInt8(seg, 3);
  b.writeUInt32LE(id, 4);
  b.writeFloatLE(ltp, 8);
  b.writeInt32LE(ltt, 12);
  return b;
}
const nse = (id) => ({ ExchangeSegment: "NSE_FNO", SecurityId: String(id) });
const range = (from, n) => Array.from({ length: n }, (_, i) => nse(from + i));

describe("SubscriptionRegistry routing queries", () => {
  it("lists owners in subscription order, owned keys, and pinned keys", () => {
    const r = new SubscriptionRegistry({ limit: 10, pinned: [{ ExchangeSegment: "IDX_I", SecurityId: "13" }] });
    r.subscribe("b", [nse(1)]);
    r.subscribe("a", [nse(1), nse(2)]);
    expect([...r.ownersOf("NSE_FNO:1")]).toEqual(["b", "a"]);
    expect([...r.ownersOf("NSE_FNO:2")]).toEqual(["a"]);
    expect(r.ownersOf("NSE_FNO:3").size).toBe(0);
    expect(r.isPinned("IDX_I:13")).toBe(true);
    expect(r.isPinned("NSE_FNO:1")).toBe(false);
    expect(r.ownedBy("a").size).toBe(2);
    r.release("a");
    expect([...r.ownersOf("NSE_FNO:1")]).toEqual(["b"]);
    expect(r.ownedBy("a").size).toBe(0);
  });
});

describe("proxy /ws per-socket routing and budgets", () => {
  it("reads the grace period from PROXY_FEED_RELEASE_GRACE_MS", () => {
    expect(FEED_RELEASE_GRACE_MS).toBe(GRACE_MS);
    expect(rateLimitedFrame("subscribe", 120, 1234.2)).toEqual({
      type: "error",
      code: "RATE_LIMITED",
      message: "Too many subscribe/unsubscribe messages: at most 120 per 10 s per connection",
      op: "subscribe",
      retryAfterMs: 1235,
    });
  });

  it("routes ticks to their subscribers, pinned indices to everyone, and releases after the grace period", async () => {
    const a = await open();
    const b = await open();
    await a.box.next((m) => m.type === "status");
    await b.box.next((m) => m.type === "status");
    a.send({ type: "configure", clientId: "FAKEROUTE01", accessToken: "fake.route.token.not-a-secret-01" });
    const up = await nextUpstream();
    expect((await up.box.next()).InstrumentCount).toBe(7); // the pinned index feeds
    a.send({ type: "subscribe", instruments: [nse(1), nse(2)] });
    expect((await up.box.next()).InstrumentList).toEqual([nse(1), nse(2)]);
    b.send({ type: "subscribe", instruments: [nse(2), nse(3)] });
    expect((await up.box.next()).InstrumentList).toEqual([nse(3)]);

    for (const id of [1, 2, 3]) up.ws.send(ticker(2, id, id));
    up.ws.send(ticker(0, 13, 25000.5));
    const keysOf = async (c) => {
      const out = [];
      for (let i = 0; i < 3; i++) out.push((await c.box.next((m) => m.key)).key);
      return out;
    };
    expect(await keysOf(a)).toEqual(["NSE_FNO:1", "NSE_FNO:2", "IDX_I:13"]);
    expect(await keysOf(b)).toEqual(["NSE_FNO:2", "NSE_FNO:3", "IDX_I:13"]);
    await sleep(100);
    expect(a.box.drainNonStatus()).toEqual([]);

    // A new socket gets the status and the pinned ticks only.
    const c = await open();
    expect((await c.box.next()).type).toBe("status");
    expect((await c.box.next()).key).toBe("IDX_I:13");
    await sleep(100);
    expect(c.box.drain()).toEqual([]);
    // Subscribing an instrument that already streams: the latest tick at once, nothing upstream.
    c.send({ type: "subscribe", instruments: [nse(1)] });
    expect(await c.box.next()).toMatchObject({ key: "NSE_FNO:1", ltp: 1 });
    c.ws.close();

    // b leaves 3 and comes back within the grace period: no 22 / 21 churn, and the latest tick.
    b.send({ type: "unsubscribe", instruments: [nse(3)] });
    await sleep(100);
    up.ws.send(ticker(2, 3, 3.5, 2)); // nobody holds 3 now: kept for a comeback, sent to nobody
    await sleep(50);
    expect(b.box.drainNonStatus()).toEqual([]);
    b.send({ type: "subscribe", instruments: [nse(3)] });
    expect(await b.box.next()).toMatchObject({ key: "NSE_FNO:3", ltp: 3.5 });
    await sleep(GRACE_MS + 200);
    expect(up.box.drain()).toEqual([]);

    // Released for good: RequestCode 22 only once the grace period has passed.
    const t0 = Date.now();
    b.send({ type: "unsubscribe", instruments: [nse(3)] });
    expect(await up.box.next()).toEqual({ RequestCode: 22, InstrumentCount: 1, InstrumentList: [nse(3)] });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(GRACE_MS - 20);

    // A closing socket's instruments go the same way (2 is still a's).
    b.send({ type: "subscribe", instruments: [nse(4)] });
    expect((await up.box.next()).InstrumentList).toEqual([nse(4)]);
    b.ws.close();
    expect(await up.box.next()).toEqual({ RequestCode: 22, InstrumentCount: 1, InstrumentList: [nse(4)] });
    a.ws.close();
    await sleep(100);
  });

  it("answers messages past their budget with RATE_LIMITED, subscribes having their own budget", async () => {
    const a = await open();
    await a.box.next((m) => m.type === "status");
    await sleep(100);
    a.box.drain(); // the pinned index ticks
    for (let i = 0; i < 125; i++) a.send({ type: "subscribe", instruments: [] });
    for (let i = 0; i < 120; i++) expect(await a.box.next()).toEqual({ type: "error", message: "instruments must be an array of 1-100 items" });
    for (let i = 0; i < 5; i++) {
      const m = await a.box.next();
      expect(m).toMatchObject({ type: "error", code: "RATE_LIMITED", op: "subscribe" });
      expect(m.retryAfterMs).toBeGreaterThanOrEqual(0);
      expect(m.retryAfterMs).toBeLessThanOrEqual(10_000);
    }
    // Other messages: 30 a window, counted apart from the subscribes.
    for (let i = 0; i < 32; i++) a.send({ type: "configure", clientId: "x" });
    for (let i = 0; i < 30; i++) expect(await a.box.next()).toEqual({ type: "error", message: "configure needs clientId and accessToken" });
    for (let i = 0; i < 2; i++) expect(await a.box.next()).toMatchObject({ code: "RATE_LIMITED", op: null, message: "Too many messages: at most 30 per 10 s per connection" });
    // At most 30 RATE_LIMITED answers a window; a flood past that is ignored.
    for (let i = 0; i < 40; i++) a.send("not json");
    for (let i = 0; i < 23; i++) expect(await a.box.next()).toMatchObject({ code: "RATE_LIMITED", op: null });
    await sleep(300);
    expect(a.box.drain()).toEqual([]);
    a.ws.close();
  });

  it("caps a socket at 1000 instruments", async () => {
    const a = await open();
    await a.box.next((m) => m.type === "status");
    await sleep(100);
    a.box.drain(); // the pinned index ticks
    for (let k = 0; k < 10; k++) a.send({ type: "subscribe", instruments: range(5000 + k * 100, 100) });
    a.send({ type: "subscribe", instruments: range(5000, 100) }); // already held: fine
    await sleep(200);
    expect(a.box.drain()).toEqual([]);
    a.send({ type: "subscribe", instruments: range(5950, 51) });
    expect(await a.box.next()).toEqual({ type: "error", code: "TOO_MANY_INSTRUMENTS", message: "At most 1000 instruments per connection; unsubscribe some first" });
    a.send({ type: "unsubscribe", instruments: [nse(5000)] });
    a.send({ type: "subscribe", instruments: [nse(6000)] });
    await sleep(200);
    expect(a.box.drain()).toEqual([]);
    a.ws.close();
  });
});
