import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InstrumentRef } from "@/lib/instrumentKeys";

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
  sent: Array<{ type: string; instruments?: unknown[] }> = [];
  constructor(public url: string) {
    FakeSocket.instances.push(this);
  }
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

const refs = (from: number, n: number): InstrumentRef[] => Array.from({ length: n }, (_, i) => ({ exchangeSegment: "NSE_FNO", securityId: String(from + i) }));
const ofType = (s: FakeSocket, type: string) => s.sent.filter((m) => m.type === type);
const count = (msgs: Array<{ instruments?: unknown[] }>) => msgs.reduce((a, m) => a + (m.instruments?.length ?? 0), 0);

describe("marketWS.openInstrumentSet", () => {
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

  async function connected() {
    const { marketWS } = await import("@/lib/websocketClient");
    marketWS.connect();
    const sock = FakeSocket.instances.at(-1)!;
    sock.open();
    sock.sent = [];
    return { marketWS, sock };
  }

  it("subscribes 200 instruments in two messages (the proxy drops floods past 30 messages)", async () => {
    const { marketWS, sock } = await connected();
    const set = marketWS.openInstrumentSet(() => {});
    set.update(refs(1000, 200));
    const subs = ofType(sock, "subscribe");
    expect(subs).toHaveLength(2);
    expect(count(subs)).toBe(200);
    expect(set.size).toBe(200);
    set.close();
    const unsubs = ofType(sock, "unsubscribe");
    expect(unsubs).toHaveLength(2);
    expect(count(unsubs)).toBe(200);
    expect(marketWS.wantedCount).toBe(0);
    marketWS.disconnect();
  });

  it("on an expiry switch sends only the difference", async () => {
    const { marketWS, sock } = await connected();
    const set = marketWS.openInstrumentSet(() => {});
    set.update(refs(1000, 10));
    sock.sent = [];
    set.update(refs(1005, 10)); // 5 leave, 5 join
    expect(count(ofType(sock, "unsubscribe"))).toBe(5);
    expect(count(ofType(sock, "subscribe"))).toBe(5);
    sock.sent = [];
    set.update(refs(1005, 10)); // unchanged: nothing sent
    expect(sock.sent).toEqual([]);
    set.close();
    set.close(); // idempotent
    expect(count(ofType(sock, "unsubscribe"))).toBe(10);
    marketWS.disconnect();
  });

  it("delivers ticks for held keys only, and shares refcounts with other watchers", async () => {
    const { marketWS, sock } = await connected();
    const cb = vi.fn();
    const set = marketWS.openInstrumentSet(cb);
    set.update(refs(1, 2));
    const other = marketWS.subscribeInstrument({ exchangeSegment: "NSE_FNO", securityId: "1" }, () => {});
    sock.emit({ securityId: 1, exchangeSegment: "NSE_FNO", type: "full", ltp: 10 });
    sock.emit({ securityId: 9, exchangeSegment: "NSE_FNO", type: "full", ltp: 10 });
    expect(cb).toHaveBeenCalledTimes(1);
    sock.sent = [];
    set.close();
    // NSE_FNO:1 is still watched by `other`: only :2 is unsubscribed.
    expect(ofType(sock, "unsubscribe").flatMap((m) => m.instruments)).toEqual([{ ExchangeSegment: "NSE_FNO", SecurityId: "2" }]);
    other();
    marketWS.disconnect();
  });

  it("replays the wanted set in chunks after a reconnect, and sends nothing while offline", async () => {
    const { marketWS } = await import("@/lib/websocketClient");
    const set = marketWS.openInstrumentSet(() => {});
    set.update(refs(1, 150)); // no socket: queued as wanted, nothing opened
    expect(FakeSocket.instances).toHaveLength(0);
    marketWS.connect();
    const sock = FakeSocket.instances.at(-1)!;
    sock.open();
    const subs = ofType(sock, "subscribe");
    expect(subs.map((m) => m.instruments?.length)).toEqual([100, 50]);
    set.close();
    marketWS.disconnect();
  });
});
