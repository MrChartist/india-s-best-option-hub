/**
 * A fake API Bridge for tests: the /v1 shapes were copied from API Bridge 2.0.0 (demo mode) with made-up
 * numbers. Loopback only. `state` can be changed by a test: demo, stale, key, broker, chain, status.
 */
import { createServer } from "node:http";
import { WebSocketServer } from "ws";

export async function startFakeBridge() {
  const state = { demo: false, stale: false, key: null, broker: "zerodha", fail: null, requests: [], sockets: [] };
  const freshness = () => ({ source: "broker", asOf: "2026-12-23T10:15:00.000+05:30", ageMs: 0, stale: state.stale, accountId: "main", broker: state.broker, class: "realtime", delaySec: 0, official: true });
  const meta = () => ({ requestId: "req_1", accountId: null, demo: state.demo });
  const leg = (over = {}) => ({ symbol: "NFO:NIFTY-2026-12-29-25000-CE", ltp: 120.5, bid: 120, ask: 121, oi: 6500, oiChange: 650, volume: 1300, iv: 14.2, close: 100, change: 20.5, delta: 0.52, gamma: 0.001, theta: -9, vega: 12, ...over });
  const routes = {
    "/v1/health": () => ({ status: "ok", version: "2.0.0", apiVersion: "v1", demo: state.demo }),
    "/v1/expiries": (q) => ({ data: { underlying: q.get("underlying"), expiries: ["2027-01-05", "2026-12-29"] }, meta: meta() }),
    "/v1/optionchain": (q) => ({
      data: {
        underlying: q.get("underlying"),
        expiry: q.get("expiry"),
        underlyingLtp: 25010,
        rows: [
          { strike: 25000, ce: leg(), pe: leg({ oiChange: null, iv: null }) },
          { strike: 25050, ce: leg({ ltp: 90 }), pe: null },
        ],
        freshness: freshness(),
      },
      meta: meta(),
    }),
    "/v1/ltp": (q) =>
      q.get("symbols") === "NSE:NOPE"
        ? { data: [], errors: [{ symbol: "NSE:NOPE", code: "SYMBOL_NOT_FOUND", message: "NSE:NOPE is not in any connected broker's instrument master." }], meta: meta() }
        : { data: [{ symbol: q.get("symbols"), ltp: 25010, freshness: freshness() }], meta: meta() },
    "/v1/quotes": (q) => ({
      data: q.get("symbols").split(",").map((symbol) => ({ symbol, ltp: 25010, open: 24950, high: 25100, low: 24900, close: 24900, volume: 0, oi: null, bid: null, ask: null, freshness: freshness() })),
      meta: meta(),
    }),
    "/v1/history": (q) => ({ data: { symbol: q.get("symbol"), interval: q.get("interval"), candles: [{ time: 1797911100, open: 1, high: 3, low: 0.5, close: 2, volume: null }], freshness: freshness() }, meta: meta() }),
  };
  const authed = (req) => !state.key || req.headers.authorization === `Bearer ${state.key}`;
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://bridge");
    state.requests.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), auth: req.headers.authorization ?? null });
    const answer = (status, body) => {
      res.writeHead(status, { "Content-Type": status < 400 ? "application/json" : "application/problem+json" });
      res.end(JSON.stringify(body));
    };
    if (state.fail) return answer(state.fail.status, state.fail.body);
    if (!authed(req)) return answer(401, { title: "Unauthorized", status: 401, detail: "Missing key", code: "UNAUTHORIZED" });
    const route = routes[url.pathname];
    return route ? answer(200, route(url.searchParams)) : answer(404, { status: 404, code: "NOT_FOUND", detail: "No such route" });
  });
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    if (!authed(req)) return void socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
    wss.handleUpgrade(req, socket, head, (ws) => {
      const client = { ws, path: req.url, received: [], closed: false, send: (m) => ws.send(JSON.stringify(m)) };
      ws.on("message", (raw) => client.received.push(JSON.parse(String(raw))));
      ws.on("close", () => (client.closed = true));
      state.sockets.push(client);
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    state,
    url: `http://127.0.0.1:${server.address().port}`,
    async stop() {
      for (const c of wss.clients) c.terminate();
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    },
  };
}
