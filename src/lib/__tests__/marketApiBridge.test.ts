// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { API_BRIDGE_ID, BROKERS, getBridgeCredentials, getBrokerInfo, saveBrokerCredentials, setActiveBroker, wipeAllCredentials } from "@/lib/brokerConfig";
import { fetchBridgeCandles, fetchBridgeIndexQuotes, fetchChainMulti, fetchExpiryList, fetchLiveOptionChain } from "@/lib/marketApi";

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
const EXPIRIES = ["2027-01-05", "2027-01-12", "2027-01-19", "2027-01-28"];
const chain = (expiry: string | null, over = {}) => ({
  status: "success",
  expiry,
  data: { last_price: 25010, oc: { "25000": { ce: { last_price: 200, oi: 10, oi_chg: 5 }, pe: { last_price: 180, oi: 12 } } } },
  ...over,
});

/** The proxy with a working Bridge; `down` makes the Bridge route fail while NSE's chain-multi still answers. */
function stubProxy({ down = false, failExpiry = "", stale = false } = {}) {
  const calls: URL[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const url = new URL(input, "http://127.0.0.1:4002");
      calls.push(url);
      const q = url.searchParams;
      if (url.pathname === "/api/broker-proxy" && q.get("broker") === API_BRIDGE_ID) {
        if (down) return json({ status: "error", code: "BRIDGE_UNREACHABLE" }, 502);
        switch (q.get("endpoint")) {
          case "expiry-list":
            return json({ status: "success", data: EXPIRIES });
          case "option-chain":
            return q.get("expiry") === failExpiry ? json({ status: "error" }, 502) : json(chain(q.get("expiry") ?? EXPIRIES[0], stale ? { stale: true, cachedAt: 1000 } : {}));
          case "quotes":
            return json({ status: "success", data: [{ token: "NSE:NIFTY", ltp: 25010, open: 1, high: 2, low: 1, close: 25000 }, { token: "NSE:INDIAVIX", ltp: 12, open: 12, high: 13, low: 11, close: null }] });
          case "historical":
            return json({ status: "success", data: [{ time: 1797911100, open: 1, high: 3, low: 1, close: 2, volume: 0 }] });
        }
      }
      if (url.pathname === "/api/x/chain-multi") {
        return json({ data: { symbol: "NIFTY", spot: 25010, expiries: [{ expiry: EXPIRIES[0], chain: [{ strikePrice: 25000, ce: { ltp: 200 }, pe: { ltp: 180 } }] }] }, meta: { source: "nse", asOf: 1, stale: false } });
      }
      return json({ error: "no" }, 401);
    }),
  );
  return calls;
}

async function useBridge() {
  await saveBrokerCredentials({ brokerId: API_BRIDGE_ID, values: { baseUrl: "http://127.0.0.1:4300", apiKey: "" }, addedAt: "2026-12-23T00:00:00Z" });
  await setActiveBroker(API_BRIDGE_ID);
}

beforeEach(() => wipeAllCredentials());
afterEach(() => vi.unstubAllGlobals());

describe("API Bridge as a data source", () => {
  it("is known to the app but is not one of the brokers", async () => {
    expect(getBrokerInfo(API_BRIDGE_ID)?.integrated).toBe(true);
    expect(BROKERS.some((b) => b.id === API_BRIDGE_ID)).toBe(false);
    expect(getBridgeCredentials()).toBeNull();
    await useBridge();
    expect(getBridgeCredentials()).toEqual({ baseUrl: "http://127.0.0.1:4300", apiKey: "" });
  });

  it("serves the chain and expiries under its own label", async () => {
    await useBridge();
    stubProxy();
    const r = await fetchLiveOptionChain("NIFTY", EXPIRIES[0]);
    expect(r).toMatchObject({ source: "bridge", stale: false, spotPrice: 25010, expiry: EXPIRIES[0] });
    expect(r.expiries).toHaveLength(4);
    expect(r.chain[0].ce.iv).toBeGreaterThan(0); // solved by the app, like every other source
    expect((await fetchExpiryList("NIFTY")).source).toBe("bridge");
  });

  it("builds the multi-expiry chain and names what is missing", async () => {
    await useBridge();
    const calls = stubProxy({ failExpiry: EXPIRIES[1] });
    const r = await fetchChainMulti("NIFTY", "next3");
    expect(r.meta).toMatchObject({ source: "bridge", stale: false });
    expect(r.data?.expiries.map((e) => e.expiry)).toEqual([EXPIRIES[0], EXPIRIES[2]]);
    expect(r.data?.missing).toEqual([EXPIRIES[1]]);
    expect(calls.some((u) => u.pathname === "/api/x/chain-multi")).toBe(false);
  });

  it("keeps the real time of a stale multi-expiry chain", async () => {
    await useBridge();
    stubProxy({ stale: true });
    expect((await fetchChainMulti("NIFTY", [EXPIRIES[0]])).meta).toMatchObject({ source: "bridge", stale: true, asOf: 1000 });
  });

  it("falls back to the usual sources when the Bridge is off", async () => {
    await useBridge();
    stubProxy({ down: true });
    expect((await fetchChainMulti("NIFTY", "next3")).meta.source).toBe("nse");
    expect(await fetchBridgeCandles("NIFTY", "D", "2026-12-01", "2026-12-20").catch(() => "threw")).toBe("threw");
  });

  it("reads index quotes, VIX and candles only while it is the active source", async () => {
    const calls = stubProxy();
    expect(await fetchBridgeIndexQuotes()).toBeNull();
    expect(await fetchBridgeCandles("NIFTY", "D", "2026-12-01", "2026-12-20")).toEqual([]);
    expect(calls).toHaveLength(0);
    await useBridge();
    const q = await fetchBridgeIndexQuotes();
    expect(q?.indices[0]).toMatchObject({ symbol: "NIFTY", ltp: 25010, change: 10, changePercent: 0.04 });
    expect(q?.vix?.value).toBe(12);
    expect(q?.vix?.change).toBeNaN(); // unknown, not zero
    expect(await fetchBridgeCandles("SENSEX", "15", "2026-12-01", "2026-12-20")).toHaveLength(1);
    expect(calls.at(-1)?.searchParams.get("token")).toBe("BSE:SENSEX");
  });
});
