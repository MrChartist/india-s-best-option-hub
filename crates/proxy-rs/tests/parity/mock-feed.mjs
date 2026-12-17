// Mock live feeds for the parity run: one WebSocket server stands in for the Dhan v2 feed
// (wss://api-feed.dhan.co), another for the Kite ticker (wss://ws.kite.trade). Both proxies connect
// to the same instances; the scenario in parity.mjs pushes the same frames to each connection and
// records what each proxy sends upstream.
import { WebSocketServer } from "ws";

export function startMockFeed() {
  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  const waiting = [];
  const pending = [];
  wss.on("connection", (ws, req) => {
    const conn = { path: req.url, received: [], ws, closed: false };
    ws.on("message", (data, isBinary) => conn.received.push(isBinary ? `<binary ${data.length}>` : data.toString()));
    ws.on("close", () => { conn.closed = true; });
    ws.on("error", () => undefined);
    const w = waiting.shift();
    if (w) w(conn);
    else pending.push(conn);
  });
  return new Promise((resolve) => {
    wss.on("listening", () => {
      const { port } = wss.address();
      resolve({
        url: `ws://127.0.0.1:${port}`,
        /** The next connection (or null after `ms`). */
        next(ms = 5000) {
          if (pending.length) return Promise.resolve(pending.shift());
          return new Promise((res) => {
            const t = setTimeout(() => { waiting.splice(waiting.indexOf(done), 1); res(null); }, ms);
            const done = (c) => { clearTimeout(t); res(c); };
            waiting.push(done);
          });
        },
        /** Connections nobody asked for yet (unexpected reconnects). */
        pendingCount: () => pending.length,
        drain() { pending.length = 0; },
        close: () => new Promise((r) => { for (const c of wss.clients) c.terminate(); wss.close(r); }),
      });
    });
  });
}
