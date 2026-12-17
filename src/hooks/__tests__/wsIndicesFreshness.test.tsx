// @vitest-environment jsdom
/**
 * Live index prices from the WebSocket feed must only win over polled prices while the feed is live
 * and the tick is recent; otherwise the hooks fall back to the polled copy with its own label.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

vi.mock("@/lib/localDatabase", () => ({ getAllPriceSnapshots: vi.fn(async () => []), getCandleHistory: vi.fn(async () => null) }));

type Handler = ((ev?: unknown) => void) | null;
class FakeWS {
  static OPEN = 1;
  static CONNECTING = 0;
  static CLOSING = 2;
  static CLOSED = 3;
  static last: FakeWS;
  readyState = 0;
  onopen: Handler = null;
  onmessage: Handler = null;
  onclose: Handler = null;
  onerror: Handler = null;
  constructor(public url: string) {
    FakeWS.last = this;
  }
  send() {}
  close() {}
}
vi.stubGlobal("WebSocket", FakeWS);

import { marketWS } from "@/lib/websocketClient";
import { useLiveIndices } from "@/hooks/useMarketData";
import { isFeedLive, isTickFresh, tickSource, useWebSocketVix, WS_TICK_MAX_AGE_MS } from "@/hooks/useWebSocket";

const POLLED_NIFTY = 26000;
const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "Content-Type": "application/json" } });

function openSocket(status: Record<string, unknown>): FakeWS {
  marketWS.connect();
  const ws = FakeWS.last;
  act(() => {
    ws.readyState = 1;
    ws.onopen?.();
    send(ws, { type: "status", ...status });
  });
  return ws;
}
function send(ws: FakeWS, msg: unknown) {
  ws.onmessage?.({ data: JSON.stringify(msg) });
}
function tick(ws: FakeWS, securityId: number, ltp: number, extra: Record<string, unknown> = {}) {
  act(() => send(ws, { type: "ticker", securityId, exchangeSegment: "IDX_I", ltp, prevClose: ltp - 100, ...extra }));
}

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useLiveIndices(), { wrapper });
  const nifty = () => result.current.data.data.find((d) => d.symbol === "NIFTY");
  return { client, result, nifty };
}

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => json({ data: [{ index: "NIFTY 50", last: POLLED_NIFTY, variation: 10, percentChange: 0.04 }] })),
  );
});
afterEach(() => {
  marketWS.disconnect();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.stubGlobal("WebSocket", FakeWS);
});

describe("useLiveIndices with the live feed", () => {
  it("uses a fresh Dhan tick while the feed is live, labelled dhan", async () => {
    const ws = openSocket({ dhanConnected: true });
    const { nifty, result } = setup();
    tick(ws, 13, 25000);
    await waitFor(() => expect(nifty()?.ltp).toBe(25000));
    expect(result.current.data.isLive).toBe(true);
    expect(result.current.source).toBe("dhan");
    expect(result.current.stale).toBe(false);
  });

  it("falls back to polled prices when the proxy socket closes", async () => {
    const ws = openSocket({ dhanConnected: true });
    const { nifty, result } = setup();
    tick(ws, 13, 25000);
    await waitFor(() => expect(nifty()?.ltp).toBe(25000));
    act(() => {
      ws.readyState = 3;
      ws.onclose?.();
    });
    await waitFor(() => expect(nifty()?.ltp).toBe(POLLED_NIFTY));
    expect(result.current.source).toBe("nse");
  });

  it("falls back to polled prices when the Dhan feed drops but the proxy stays up", async () => {
    const ws = openSocket({ dhanConnected: true });
    const { nifty, result } = setup();
    tick(ws, 13, 25000);
    await waitFor(() => expect(nifty()?.ltp).toBe(25000));
    act(() => send(ws, { type: "status", dhanConnected: false, disconnectCode: 806 }));
    await waitFor(() => expect(nifty()?.ltp).toBe(POLLED_NIFTY));
    expect(result.current.source).toBe("nse");
  });

  it("clears ticks on disconnect: a reconnect does not resurrect the old value", async () => {
    const ws = openSocket({ dhanConnected: true });
    const { nifty } = setup();
    tick(ws, 13, 25000);
    await waitFor(() => expect(nifty()?.ltp).toBe(25000));
    act(() => send(ws, { type: "status", dhanConnected: false }));
    await waitFor(() => expect(nifty()?.ltp).toBe(POLLED_NIFTY));
    act(() => send(ws, { type: "status", dhanConnected: true }));
    // Give a would-be stale re-render a chance, then check the polled value still stands.
    await new Promise((r) => setTimeout(r, 300));
    expect(nifty()?.ltp).toBe(POLLED_NIFTY);
    tick(ws, 13, 25100);
    await waitFor(() => expect(nifty()?.ltp).toBe(25100));
  });

  it("drops a tick older than the freshness window even while the feed is live", async () => {
    const ws = openSocket({ dhanConnected: true });
    const { client, nifty } = setup();
    tick(ws, 13, 25000);
    await waitFor(() => expect(nifty()?.ltp).toBe(25000));
    await waitFor(() => expect(client.getQueryData<{ data: Array<{ ltp: number }> }>(["nse-indices"])?.data?.[0]?.ltp).toBe(POLLED_NIFTY));
    // No new ticks; the clock moves past the window. The hook re-checks tick age every 5 s.
    const later = Date.now() + WS_TICK_MAX_AGE_MS + 1000;
    vi.spyOn(Date, "now").mockImplementation(() => later);
    await waitFor(() => expect(nifty()?.ltp).toBe(POLLED_NIFTY), { timeout: 7000 });
  }, 15_000);

  it("treats Zerodha relay ticks as live, without labelling them dhan", async () => {
    const ws = openSocket({ dhanConnected: false, zerodhaConnected: true });
    const { nifty, result } = setup();
    tick(ws, 13, 25050, { type: "quote", source: "zerodha" });
    await waitFor(() => expect(nifty()?.ltp).toBe(25050));
    expect(result.current.data.isLive).toBe(true);
    expect(result.current.source).toBe("nse");
    expect(result.current.data.reason).toMatch(/Zerodha/);
    expect(result.current.stale).toBe(false);
  });
});

describe("useWebSocketVix", () => {
  it("returns the VIX tick only while the feed is live", async () => {
    const ws = openSocket({ dhanConnected: true });
    const { result } = renderHook(() => useWebSocketVix());
    tick(ws, 21, 14.5);
    await waitFor(() => expect(result.current.vix?.value).toBe(14.5));
    expect(result.current.vix?.source).toBe("dhan");
    act(() => send(ws, { type: "status", dhanConnected: false }));
    await waitFor(() => expect(result.current.vix).toBeNull());
    expect(result.current.isConnected).toBe(false);
  });
});

describe("freshness helpers", () => {
  it("isFeedLive needs the proxy socket and a broker feed", () => {
    expect(isFeedLive({ proxyConnected: true, dhanConnected: true, zerodhaConnected: false })).toBe(true);
    expect(isFeedLive({ proxyConnected: true, dhanConnected: false, zerodhaConnected: true })).toBe(true);
    expect(isFeedLive({ proxyConnected: true, dhanConnected: false, zerodhaConnected: false })).toBe(false);
    expect(isFeedLive({ proxyConnected: false, dhanConnected: true, zerodhaConnected: true })).toBe(false);
  });

  it("isTickFresh checks the feed and the tick age", () => {
    const now = 1_000_000;
    expect(isTickFresh({ timestamp: now - WS_TICK_MAX_AGE_MS }, true, now)).toBe(true);
    expect(isTickFresh({ timestamp: now - WS_TICK_MAX_AGE_MS - 1 }, true, now)).toBe(false);
    expect(isTickFresh({ timestamp: now }, false, now)).toBe(false);
    expect(isTickFresh({}, true, now)).toBe(false);
    expect(isTickFresh(null, true, now)).toBe(false);
  });

  it("tickSource reads the relay tag", () => {
    const base = { type: "quote", key: "IDX_I:13", securityId: 13, symbol: "NIFTY", exchangeSegment: "IDX_I" } as const;
    expect(tickSource({ ...base, source: "zerodha" } as never)).toBe("zerodha");
    expect(tickSource(base)).toBe("dhan");
  });
});
