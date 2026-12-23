import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

class FakeSocket {
  static OPEN = 1;
  static CONNECTING = 0;
  static CLOSED = 3;
  static instances: FakeSocket[] = [];
  readyState = FakeSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeSocket.instances.push(this);
  }
  sent: unknown[] = [];
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.readyState = FakeSocket.CLOSED;
  }
  open() {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
  }
  emit(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }
}

describe("marketWS", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.instances = [];
    vi.stubGlobal("WebSocket", FakeSocket);
    vi.resetModules();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("does not replay a cached tick to a listener that unsubscribed before the replay", async () => {
    const { marketWS } = await import("@/lib/websocketClient");
    marketWS.connect();
    const sock = FakeSocket.instances.at(-1)!;
    sock.open();
    sock.emit({ securityId: 1, exchangeSegment: "NSE_FNO", ltp: 100 });
    const cb = vi.fn();
    const unsub = marketWS.subscribe("NSE_FNO:1", cb);
    unsub();
    vi.advanceTimersByTime(10);
    expect(cb).not.toHaveBeenCalled();

    const cb2 = vi.fn();
    marketWS.subscribe("NSE_FNO:1", cb2);
    vi.advanceTimersByTime(10);
    expect(cb2).toHaveBeenCalledTimes(1);
    marketWS.disconnect();
  });

  it("ignores a late close from a socket replaced by disconnect() and connect()", async () => {
    const { marketWS } = await import("@/lib/websocketClient");
    marketWS.connect();
    const first = FakeSocket.instances.at(-1)!;
    first.open();
    const firstOnClose = first.onclose;
    marketWS.disconnect();
    marketWS.connect();
    const second = FakeSocket.instances.at(-1)!;
    expect(second).not.toBe(first);
    second.open();
    expect(marketWS.isConnected).toBe(true);
    firstOnClose?.();
    first.onclose?.();
    expect(marketWS.isConnected).toBe(true);
    marketWS.disconnect();
  });

  describe("feed credentials", () => {
    const creds = { dhan: null as null | { clientId: string; accessToken: string }, kite: null as null | { apiKey: string; accessToken: string }, bridge: null as null | { baseUrl: string; apiKey: string } };
    const configureMessages = (sock: FakeSocket) => sock.sent.filter((m) => /configure/.test(String((m as { type?: string }).type)));
    beforeEach(() => {
      creds.dhan = null;
      creds.kite = null;
      creds.bridge = null;
      vi.doMock("@/lib/brokerConfig", async (orig) => ({
        ...(await orig<typeof import("@/lib/brokerConfig")>()),
        getDhanCredentials: () => creds.dhan,
        getZerodhaFeedCredentials: () => creds.kite,
        getBridgeCredentials: () => creds.bridge,
      }));
    });
    afterEach(() => vi.doUnmock("@/lib/brokerConfig"));

    it("sends Zerodha keys for the index feed when no Dhan keys are saved", async () => {
      creds.kite = { apiKey: "kitekey", accessToken: "kitetoken" };
      const { marketWS } = await import("@/lib/websocketClient");
      marketWS.connect();
      const sock = FakeSocket.instances.at(-1)!;
      sock.open();
      expect(configureMessages(sock)).toEqual([{ type: "configure", broker: "zerodha", apiKey: "kitekey", accessToken: "kitetoken" }]);
      marketWS.sendCredentials();
      expect(configureMessages(sock)).toHaveLength(1); // unchanged keys are not resent
      marketWS.disconnect();
    });

    it("prefers Dhan, and withdraws Zerodha keys when Dhan keys are added", async () => {
      creds.kite = { apiKey: "kitekey", accessToken: "kitetoken" };
      const { marketWS } = await import("@/lib/websocketClient");
      marketWS.connect();
      const sock = FakeSocket.instances.at(-1)!;
      sock.open();
      creds.dhan = { clientId: "100", accessToken: "dhantoken" };
      marketWS.sendCredentials();
      expect(configureMessages(sock).slice(1)).toEqual([
        { type: "unconfigure", broker: "zerodha" },
        { type: "configure", clientId: "100", accessToken: "dhantoken" },
      ]);
      marketWS.disconnect();
    });

    it("prefers the API Bridge over Zerodha, and Dhan over both", async () => {
      creds.kite = { apiKey: "kitekey", accessToken: "kitetoken" };
      creds.bridge = { baseUrl: "http://127.0.0.1:4300", apiKey: "" };
      const { marketWS } = await import("@/lib/websocketClient");
      marketWS.connect();
      const sock = FakeSocket.instances.at(-1)!;
      sock.open();
      creds.dhan = { clientId: "100", accessToken: "dhantoken" };
      marketWS.sendCredentials();
      expect(configureMessages(sock)).toEqual([
        { type: "configure", broker: "apibridge", baseUrl: "http://127.0.0.1:4300", apiKey: "" },
        { type: "unconfigure", broker: "apibridge" },
        { type: "configure", clientId: "100", accessToken: "dhantoken" },
      ]);
      sock.emit({ type: "status", dhanConnected: false, bridgeConnected: true, bridgeMessage: null });
      expect(marketWS.getStatus()).toMatchObject({ bridgeConnected: true, bridgeMessage: null });
      marketWS.disconnect();
    });

    it("withdraws Dhan keys when they are removed", async () => {
      creds.dhan = { clientId: "100", accessToken: "dhantoken" };
      const { marketWS } = await import("@/lib/websocketClient");
      marketWS.connect();
      const sock = FakeSocket.instances.at(-1)!;
      sock.open();
      creds.dhan = null;
      marketWS.sendCredentials();
      expect(configureMessages(sock).at(-1)).toEqual({ type: "unconfigure" });
      marketWS.disconnect();
    });

    it("reports the Zerodha index feed status from the proxy", async () => {
      const { marketWS } = await import("@/lib/websocketClient");
      marketWS.connect();
      const sock = FakeSocket.instances.at(-1)!;
      sock.open();
      sock.emit({ type: "status", connected: false, dhanConnected: false, zerodhaConnected: true, zerodhaMessage: null });
      expect(marketWS.getStatus()).toMatchObject({ dhanConnected: false, zerodhaConnected: true, zerodhaMessage: null });
      sock.emit({ type: "status", dhanConnected: false, zerodhaConnected: false, zerodhaMessage: "token expired" });
      expect(marketWS.getStatus()).toMatchObject({ zerodhaConnected: false, zerodhaMessage: "token expired" });
      marketWS.disconnect();
    });
  });
});
