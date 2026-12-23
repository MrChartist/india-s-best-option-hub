import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as bridge from "./apibridge.mjs";
import { startFakeBridge } from "./apibridgeFake.testutil.mjs";
import { validateAdapter } from "./contract.mjs";
import { createBrokerRegistry } from "./registry.mjs";

let fake;
let creds;
beforeAll(async () => {
  fake = await startFakeBridge();
});
afterAll(() => fake.stop());
beforeEach(() => {
  Object.assign(fake.state, { demo: false, stale: false, key: null, fail: null, requests: [] });
  creds = { baseUrl: fake.url, apiKey: "" };
});

describe("apibridge contract", () => {
  it("passes the strict adapter contract and has no order or portfolio methods", () => {
    expect(validateAdapter(bridge)).toMatchObject({ ok: true, mode: "strict", errors: [], warnings: [] });
    for (const m of ["placeOrder", "modifyOrder", "cancelOrder", "fetchPositions", "fetchHoldings", "fetchFunds"]) expect(bridge[m]).toBeUndefined();
  });

  it("is a gateway: reachable, but not counted as a broker", () => {
    const reg = createBrokerRegistry();
    expect(reg.has("apibridge")).toBe(true);
    expect(reg.get("apibridge").id).toBe("apibridge");
    expect(reg.list()).not.toContain("apibridge");
    expect(reg.gateways()).toEqual(["apibridge"]);
    expect(reg.has("constructor")).toBe(false);
  });
});

describe("bridge address", () => {
  it("accepts this computer only", () => {
    expect(bridge.bridgeOrigin("", {})).toBe("http://127.0.0.1:4300");
    expect(bridge.bridgeOrigin("http://localhost:4300/", {})).toBe("http://localhost:4300");
    expect(bridge.bridgeOrigin("http://[::1]:4300", {})).toBe("http://[::1]:4300");
    // Other spellings of loopback are normalised by the URL parser.
    expect(bridge.bridgeOrigin("http://2130706433:4300", {})).toBe("http://127.0.0.1:4300");
    for (const bad of ["http://169.254.169.254", "http://192.168.1.5:4300", "http://evil.example", "http://127.0.0.1.evil.example", "http://127.0.0.1@evil.example"]) {
      expect(() => bridge.bridgeOrigin(bad, {}), bad).toThrow();
    }
  });

  it("refuses other schemes, paths and embedded logins", () => {
    for (const bad of ["file:///etc/passwd", "ftp://127.0.0.1", "http://u:p@127.0.0.1", "http://127.0.0.1:4300/v1/orders", "http://127.0.0.1:4300/?x=1", "nonsense"]) {
      expect(() => bridge.bridgeOrigin(bad, {}), bad).toThrow(/address/);
    }
  });

  it("accepts a host the owner allowed, and only that one", () => {
    const env = { API_BRIDGE_ALLOWED_HOSTS: "host.docker.internal, 192.168.1.5" };
    expect(bridge.bridgeOrigin("http://host.docker.internal:4300", env)).toBe("http://host.docker.internal:4300");
    expect(bridge.bridgeOrigin("http://192.168.1.5:4300", env)).toBe("http://192.168.1.5:4300");
    expect(() => bridge.bridgeOrigin("http://192.168.1.6:4300", env)).toThrow(/not this computer/);
  });
});

describe("apibridge data", () => {
  it("maps app symbols to the Bridge's", () => {
    expect(["nifty", "SENSEX", "BANKEX", "M&M", "INDIAVIX"].map(bridge.toBridgeSymbol)).toEqual(["NSE:NIFTY", "BSE:SENSEX", "BSE:BANKEX", "NSE:M&M", "NSE:INDIAVIX"]);
  });

  it("returns the chain in the app's shape and leaves unknown values out", async () => {
    const r = await bridge.fetchOptionChain(creds, "NIFTY", "2026-12-29");
    expect(r).toMatchObject({ status: "success", expiry: "2026-12-29", data: { last_price: 25010 } });
    expect(r.stale).toBeUndefined();
    const row = r.data.oc["25000"];
    expect(row.ce).toEqual({ last_price: 120.5, oi: 6500, oi_chg: 650, volume: 1300, iv: 14.2, delta: 0.52, gamma: 0.001, theta: -9, vega: 12, top_bid_price: 120, top_ask_price: 121, previous_close_price: 100 });
    expect(row.pe).not.toHaveProperty("oi_chg");
    expect(row.pe).not.toHaveProperty("iv");
    expect(r.data.oc["25050"].pe).toBeUndefined();
    expect(fake.state.requests.at(-1)).toMatchObject({ method: "GET", query: { underlying: "NIFTY", expiry: "2026-12-29", backup: "false" }, auth: null });
  });

  it("uses the nearest expiry when none is given", async () => {
    expect(await bridge.fetchExpiryList(creds, "NIFTY")).toEqual({ status: "success", data: ["2026-12-29", "2027-01-05"] });
    expect((await bridge.fetchOptionChain(creds, "NIFTY")).expiry).toBe("2026-12-29");
  });

  it("marks stale answers with their real time", async () => {
    fake.state.stale = true;
    const at = Date.parse("2026-12-23T10:15:00.000+05:30");
    expect(await bridge.fetchOptionChain(creds, "NIFTY", "2026-12-29")).toMatchObject({ stale: true, cachedAt: at });
    expect(await bridge.fetchLTP(creds, "NIFTY")).toMatchObject({ stale: true, cachedAt: at });
    expect(bridge.staleFlags({ stale: false, class: "delayed", asOf: "2026-12-23T10:15:00.000+05:30" })).toEqual({ stale: true, cachedAt: at });
    expect(bridge.staleFlags({ stale: false, class: "realtime" })).toEqual({});
  });

  it("returns quotes keyed by the ref that asked, and candles in epoch seconds", async () => {
    const q = await bridge.fetchQuotes(creds, [{ token: "NSE:NIFTY", exchange: "NSE" }, { token: "M&M", exchange: "NSE" }]);
    expect(q.data.map((r) => r.token)).toEqual(["NSE:NIFTY", "M&M"]);
    expect(q.data[0]).toMatchObject({ ltp: 25010, close: 24900, oi: null });
    expect(fake.state.requests.at(-1).query.symbols).toBe("NSE:NIFTY,NSE:M&M");
    const h = await bridge.fetchHistorical(creds, { instrument: { token: "NIFTY", exchange: "NSE" }, interval: "5m", from: "2026-12-22 09:15", to: "2026-12-22 15:30" });
    expect(h.data).toEqual([{ time: 1797911100, open: 1, high: 3, low: 0.5, close: 2, volume: 0 }]);
    expect(fake.state.requests.at(-1).query).toMatchObject({ symbol: "NSE:NIFTY", from: "2026-12-22T09:15", to: "2026-12-22T15:30" });
  });
});

describe("apibridge refusals", () => {
  it("never serves demo prices", async () => {
    fake.state.demo = true;
    const calls = [
      () => bridge.fetchOptionChain(creds, "NIFTY", "2026-12-29"),
      () => bridge.fetchExpiryList(creds, "NIFTY"),
      () => bridge.fetchLTP(creds, "NIFTY"),
      () => bridge.fetchQuotes(creds, [{ token: "NIFTY", exchange: "NSE" }]),
      () => bridge.fetchHistorical(creds, { instrument: { token: "NIFTY", exchange: "NSE" }, interval: "1d", from: "2026-12-01", to: "2026-12-02" }),
    ];
    for (const call of calls) await expect(call()).rejects.toMatchObject({ code: "BRIDGE_DEMO_MODE", statusCode: 422 });
    expect(await bridge.testConnection(creds)).toMatchObject({ status: "error", message: expect.stringMatching(/demo mode/) });
  });

  it("asks for a key when the Bridge needs one, and sends it when given", async () => {
    fake.state.key = "mcb_test_key_000001";
    await expect(bridge.fetchLTP(creds, "NIFTY")).rejects.toMatchObject({ code: "BRIDGE_KEY_REQUIRED" });
    expect(await bridge.testConnection({ ...creds, apiKey: "mcb_test_key_000001" })).toEqual({ status: "success", message: "API Bridge 2.0.0 connected through zerodha" });
    expect(() => bridge.bridgeHeaders({ apiKey: "bad\r\nX-Evil: 1" })).toThrow(/key/);
  });

  it("explains an ended session, a missing broker, an unknown symbol and a Bridge that is off", async () => {
    fake.state.fail = { status: 409, body: { code: "SESSION_EXPIRED", detail: "x" } };
    await expect(bridge.fetchLTP(creds, "NIFTY")).rejects.toMatchObject({ code: "BRIDGE_SESSION_EXPIRED", statusCode: 422 });
    fake.state.fail = { status: 503, body: { code: "NO_ACCOUNT", detail: "x" } };
    await expect(bridge.fetchLTP(creds, "NIFTY")).rejects.toMatchObject({ code: "BRIDGE_NO_ACCOUNT" });
    fake.state.fail = { status: 500, body: { code: "INTERNAL", detail: "leaked mcb_test_key_000001" } };
    await expect(bridge.fetchLTP({ ...creds, apiKey: "mcb_test_key_000001" }, "NIFTY")).rejects.toThrow(/leaked \*\*\*/);
    fake.state.fail = null;
    await expect(bridge.fetchLTP(creds, "NOPE")).rejects.toThrow(/instrument master/);
    await expect(bridge.fetchLTP({ baseUrl: "http://127.0.0.1:9" }, "NIFTY")).rejects.toMatchObject({ code: "BRIDGE_UNREACHABLE" });
  });
});
