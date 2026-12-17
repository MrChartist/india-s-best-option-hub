import http from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// chain-multi end to end through the real proxy, with Dhan stubbed: one expiry fails upstream and
// the others still come back, listed with `missing`; a cached far expiry is not fetched again.
// SENSEX is BSE-only, so there is no NSE fallback to stub.
const EXP = ["2027-01-07", "2027-01-14", "2027-01-21"];
const calls = { chain: [], expiryList: 0 };
const realFetch = globalThis.fetch;

const leg = (oi, prevOi) => ({ last_price: 10, oi, ...(prevOi === undefined ? {} : { previous_oi: prevOi }), volume: 5, implied_volatility: 12, greeks: { delta: 0.5 } });

vi.stubGlobal("fetch", async (url, init) => {
  const u = String(url);
  if (!u.startsWith("https://api.dhan.co/")) {
    if (u.includes("nseindia") || u.includes("bseindia")) throw new Error("no network in tests");
    return realFetch(url, init);
  }
  const body = JSON.parse(init?.body || "{}");
  const ok = (json) => new Response(JSON.stringify(json), { status: 200, headers: { "Content-Type": "application/json" } });
  if (u.endsWith("/optionchain/expirylist")) {
    calls.expiryList++;
    return ok({ status: "success", data: EXP });
  }
  if (u.endsWith("/optionchain")) {
    calls.chain.push(body.Expiry);
    if (body.Expiry === EXP[1]) return new Response("upstream broke", { status: 500 });
    return ok({ status: "success", data: { last_price: 80000, oc: { "80000.000000": { ce: leg(1000, 900), pe: leg(2000) } } } });
  }
  return new Response("{}", { status: 404 });
});

const { server } = await import("../proxy-server.mjs");
let base = "";
beforeAll(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => {
  await new Promise((r) => server.close(() => r()));
  vi.unstubAllGlobals();
});

function get(path) {
  return new Promise((resolve, reject) => {
    const req = http.get(`${base}${path}`, { headers: { "x-dhan-client-id": "TESTCLIENT1", "x-dhan-access-token": "t".repeat(32) } }, (res) => {
      let raw = "";
      res.on("data", (c) => (raw += c));
      res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(raw) }));
    });
    req.on("error", reject);
  });
}

describe("/api/x/chain-multi", () => {
  it("keeps the expiries that worked, lists the missing one and does not refetch a cached expiry", async () => {
    const first = await get("/api/x/chain-multi?symbol=SENSEX&expiries=next3");
    expect(first.status).toBe(200);
    expect(first.body.data.expiries.map((e) => e.expiry)).toEqual([EXP[0], EXP[2]]);
    expect(first.body.data.missing).toEqual([EXP[1]]);
    expect(first.body.meta.missing).toEqual([EXP[1]]);
    expect(first.body.meta.reason).toMatch(/1 of 3 expiries unavailable/);
    // Missing is not zero: no previous_oi → oiChange null; with it → oi − previous_oi.
    const row = first.body.data.expiries[0].chain[0];
    expect(row.ce.oiChange).toBe(100);
    expect(row.pe.oiChange).toBeNull();
    expect(calls.chain).toEqual(EXP);

    // The third expiry ranks 2 (60 s cache): a new request for it is served without a Dhan call.
    const before = calls.chain.length;
    const again = await get(`/api/x/chain-multi?symbol=SENSEX&expiries=${EXP[2]}`);
    expect(again.status).toBe(200);
    expect(again.body.data.expiries.map((e) => e.expiry)).toEqual([EXP[2]]);
    expect(again.body.data.missing).toEqual([]);
    expect(calls.chain.length).toBe(before);
  }, 30_000);
});
