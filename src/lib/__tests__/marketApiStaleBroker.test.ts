import { afterEach, describe, expect, it, vi } from "vitest";

// A connected, integrated Zerodha account and no Dhan keys.
vi.mock("@/lib/brokerConfig", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getActiveBroker: () => ({ brokerId: "zerodha", values: { apiKey: "k" } }),
  getBrokerInfo: () => ({ integrated: true }),
  getDhanCredentials: () => null,
}));

import { fetchLiveOptionChain } from "@/lib/marketApi";

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });

const BROKER_CACHED_AT = Date.parse("2026-12-16T10:00:00Z");

function brokerChain(url: string): Response | null {
  if (!url.includes("/api/broker-proxy")) return null;
  if (url.includes("option-chain"))
    return json({
      status: "success",
      afterHours: true,
      cachedAt: BROKER_CACHED_AT,
      expiry: "2026-12-22",
      data: { last_price: 25000, oc: { "25000": { ce: { last_price: 100, oi: 10 }, pe: { last_price: 90, oi: 12 } } } },
    });
  return json({ data: ["2026-12-22"] });
}

const nseStale = (cachedAt: number) => ({
  stale: true,
  cachedAt,
  records: {
    underlyingValue: 25010,
    expiryDates: ["22-Dec-2026"],
    data: [
      { strikePrice: 25000, expiryDate: "22-Dec-2026", CE: { lastPrice: 101, openInterest: 5 }, PE: { lastPrice: 91, openInterest: 6 } },
      { strikePrice: 25050, expiryDate: "22-Dec-2026", CE: { lastPrice: 80, openInterest: 5 }, PE: { lastPrice: 110, openInterest: 6 } },
    ],
  },
});

afterEach(() => vi.unstubAllGlobals());

describe("fetchLiveOptionChain keeps a stale broker chain as a fallback", () => {
  it("returns the stale broker chain (marked stale) when Dhan is not configured and NSE fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const b = brokerChain(url);
        if (b) return b;
        if (url.includes("/api/dhan-proxy")) return json({ error: "No Dhan keys" }, 401);
        if (url.includes("/api/nse-proxy")) return json({ error: "NSE blocked" }, 502);
        return json({}, 404);
      }),
    );
    const r = await fetchLiveOptionChain("NIFTY");
    expect(r.stale).toBe(true);
    expect(r.afterHours).toBe(true);
    expect(r.cachedAt).toBe(BROKER_CACHED_AT);
    expect(r.expiry).toBe("2026-12-22");
    expect(r.chain.find((row) => row.strikePrice === 25000)?.ce.ltp).toBe(100);
  });

  it("prefers a newer stale NSE copy over an older stale broker chain", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const b = brokerChain(url);
        if (b) return b;
        if (url.includes("/api/dhan-proxy")) return json({ error: "No Dhan keys" }, 401);
        return json(nseStale(BROKER_CACHED_AT + 60_000));
      }),
    );
    const r = await fetchLiveOptionChain("NIFTY");
    expect(r.source).toBe("nse");
    expect(r.stale).toBe(true);
    expect(r.cachedAt).toBe(BROKER_CACHED_AT + 60_000);
  });

  it("prefers the stale broker chain over an older stale NSE copy", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const b = brokerChain(url);
        if (b) return b;
        if (url.includes("/api/dhan-proxy")) return json({ error: "No Dhan keys" }, 401);
        return json(nseStale(BROKER_CACHED_AT - 60_000));
      }),
    );
    const r = await fetchLiveOptionChain("NIFTY");
    expect(r.cachedAt).toBe(BROKER_CACHED_AT);
    expect(r.stale).toBe(true);
    expect(r.afterHours).toBe(true);
  });

  it("still throws when every source fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("network down"); }));
    await expect(fetchLiveOptionChain("NIFTY")).rejects.toThrow();
  });
});
