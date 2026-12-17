import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";

// No real Kite calls: the instrument dump and the Kite socket are stubbed.
vi.mock("./brokers/zerodhaInstruments.mjs", async (orig) => ({
  ...(await orig()),
  getInstrumentMaster: async (_creds, ex) =>
    ex === "NSE" ? [{ instrument_token: "256265", tradingsymbol: "NIFTY 50", segment: "INDICES" }] : [],
}));
const feeds = [];
vi.mock("./brokers/zerodhaFeed.mjs", () => ({
  createFeed: (_creds, handlers) => {
    const f = {
      handlers,
      closed: false,
      subscribe: () => undefined,
      close: () => {
        f.closed = true;
      },
    };
    feeds.push(f);
    return f;
  },
}));

// A Dhan configure opens the upstream feed: never the real host. Outbound sockets to it go to a
// closed local port instead; everything else (the test's own browser sockets) is the real client.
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

let url = "";
beforeAll(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  url = `ws://127.0.0.1:${server.address().port}/ws`;
});
afterAll(async () => {
  await new Promise((r) => server.close(() => r()));
});

function open() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const inbox = [];
    const waiters = [];
    const log = [];
    ws.on("message", (raw) => {
      const m = JSON.parse(String(raw));
      log.push(m);
      const i = waiters.findIndex((w) => w.pred(m));
      if (i >= 0) waiters.splice(i, 1)[0].done(m);
      else inbox.push(m);
    });
    const next = (pred) =>
      new Promise((done) => {
        const i = inbox.findIndex(pred);
        if (i >= 0) done(inbox.splice(i, 1)[0]);
        else waiters.push({ pred, done });
      });
    ws.on("open", () => resolve({ ws, next, log }));
    ws.on("error", reject);
  });
}

describe("proxy /ws Zerodha index feed", () => {
  it("rejects malformed Zerodha keys", async () => {
    const { ws, next } = await open();
    ws.send(JSON.stringify({ type: "configure", broker: "zerodha", apiKey: "bad key!", accessToken: "x" }));
    expect(await next((m) => m.type === "error")).toMatchObject({ message: expect.stringMatching(/zerodha/) });
    ws.close();
  });

  it("streams NIFTY on the Dhan index key and stops when the socket leaves", async () => {
    const { ws, next } = await open();
    ws.send(JSON.stringify({ type: "configure", broker: "zerodha", apiKey: "kitekey", accessToken: "kitetoken" }));
    await vi.waitFor(() => expect(feeds).toHaveLength(1));
    feeds[0].handlers.onStatus({ connected: true });
    expect(await next((m) => m.type === "status" && m.zerodhaConnected === true)).toMatchObject({
      dhanConnected: false,
    });
    feeds[0].handlers.onTick({ token: "256265", ltp: 25100, close: 25000 });
    expect(await next((m) => m.key === "IDX_I:13")).toMatchObject({
      symbol: "NIFTY",
      ltp: 25100,
      change: 100,
      source: "zerodha",
    });
    ws.close();
    await vi.waitFor(() => expect(feeds[0].closed).toBe(true));
  });

  it("a leaving Dhan owner with Zerodha keys does not restart the Zerodha lookup", async () => {
    const watcher = await open();
    const { ws, next } = await open();
    const before = feeds.length;
    ws.send(JSON.stringify({ type: "configure", broker: "zerodha", apiKey: "kitekey3", accessToken: "kitetoken3" }));
    await vi.waitFor(() => expect(feeds).toHaveLength(before + 1));
    // Dhan keys take over the index feed: the relay stops.
    ws.send(JSON.stringify({ type: "configure", clientId: "FAKEFLICKER1", accessToken: "fake.flicker.token.not-a-secret" }));
    await vi.waitFor(() => expect(feeds[before].closed).toBe(true));
    await next((m) => m.type === "status" && m.zerodhaMessage === null && m.zerodhaConnected === false);
    const seen = watcher.log.length;
    ws.close();
    // The feed stops (no other keys): one status, and no "Looking up…" flicker in between.
    await vi.waitFor(() => expect(watcher.log.length).toBeGreaterThan(seen));
    await new Promise((r) => setTimeout(r, 200));
    const after = watcher.log.slice(seen).filter((m) => m.type === "status");
    expect(after.length).toBeGreaterThan(0);
    expect(after.some((m) => /Looking up/.test(m.zerodhaMessage ?? ""))).toBe(false);
    expect(after.at(-1)).toMatchObject({ dhanConnected: false, zerodhaConnected: false, zerodhaMessage: null });
    expect(feeds).toHaveLength(before + 1);
    watcher.ws.close();
  });
});
