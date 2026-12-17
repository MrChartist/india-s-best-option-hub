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
    ws.on("message", (raw) => {
      const m = JSON.parse(String(raw));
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
    ws.on("open", () => resolve({ ws, next }));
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
});
