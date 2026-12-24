import http from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// /api/v1 through the real proxy with Dhan stubbed. SENSEX is BSE-only, so there is no NSE fallback to stub.
vi.stubEnv("DHAN_CLIENT_ID", "TESTCLIENT1");
vi.stubEnv("DHAN_ACCESS_TOKEN", "t".repeat(32));
vi.stubGlobal("fetch", async (url) => {
  const u = String(url);
  const ok = (json) => new Response(JSON.stringify(json), { status: 200, headers: { "Content-Type": "application/json" } });
  const leg = { last_price: 10, oi: 1000, volume: 5, implied_volatility: 12, greeks: { delta: 0.5 } };
  if (u.endsWith("/optionchain/expirylist")) return ok({ status: "success", data: ["2020-01-02", "2099-01-07"] });
  if (u.endsWith("/optionchain")) return ok({ status: "success", data: { last_price: 80000, oc: { "80000.000000": { ce: leg, pe: leg } } } });
  throw new Error("no network in tests");
});

const { server } = await import("../proxy-server.mjs");
let port = 0;
beforeAll(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  port = server.address().port;
});
afterAll(async () => {
  await new Promise((r) => server.close(() => r()));
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const ask = (path, { method = "GET", headers = {} } = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
      let raw = "";
      res.on("data", (c) => (raw += c));
      res.on("end", () => resolve({ status: res.statusCode, type: res.headers["content-type"], raw }));
    });
    req.on("error", reject);
    req.end();
  });

describe("/api/v1", () => {
  it("serves the nearest live expiry with the owner's saved keys", async () => {
    const r = await ask("/api/v1/summary?symbol=SENSEX");
    expect(r.status).toBe(200);
    expect(JSON.parse(r.raw)).toMatchObject({ data: { symbol: "SENSEX", expiry: "2099-01-07", spot: 80000, pcr: 1 }, meta: { source: "dhan", stale: false } });
    expect(JSON.parse((await ask("/api/v1/expiries?symbol=SENSEX")).raw).data.expiries).toEqual(["2099-01-07"]);
  });

  it("serves CSV and a plain number", async () => {
    expect((await ask("/api/v1/option-chain?symbol=SENSEX&format=csv")).type).toContain("text/csv");
    expect(await ask("/api/v1/value?symbol=SENSEX")).toMatchObject({ status: 200, raw: "80000", type: "text/plain; charset=utf-8" });
  });

  it("refuses writes, bad input, unknown routes and foreign hosts and origins", async () => {
    expect((await ask("/api/v1/summary", { method: "POST" })).status).toBe(405);
    expect((await ask("/api/v1/summary?symbol=../x")).status).toBe(400);
    expect((await ask("/api/v1/orders")).status).toBe(404);
    expect((await ask("/api/v1/summary", { headers: { Host: "evil.example" } })).status).toBe(403);
    expect((await ask("/api/v1/summary", { headers: { Origin: "https://evil.example" } })).status).toBe(403);
  });
});
