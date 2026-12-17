import { describe, expect, it, vi } from "vitest";
import { createKiteIndexRelay, resolveKiteIndexRefs, toRelayTick } from "./kiteIndexRelay.mjs";

const DHAN_IDS = { NIFTY: 13, BANKNIFTY: 25, SENSEX: 51, INDIAVIX: 21 };
const NSE_DUMP = [
  { instrument_token: "256265", tradingsymbol: "NIFTY 50", segment: "INDICES" },
  { instrument_token: "260105", tradingsymbol: "NIFTY BANK", segment: "INDICES" },
  { instrument_token: "264969", tradingsymbol: "INDIA VIX", segment: "INDICES" },
  { instrument_token: "738561", tradingsymbol: "RELIANCE", segment: "NSE" },
];
const BSE_DUMP = [{ instrument_token: "265", tradingsymbol: "SENSEX", segment: "INDICES" }];
const loadMaster = async (_creds, ex) => (ex === "NSE" ? NSE_DUMP : ex === "BSE" ? BSE_DUMP : []);
const CREDS = { apiKey: "key", accessToken: "token" };

describe("resolveKiteIndexRefs", () => {
  it("maps each index the relay knows to its Kite token from the INDICES rows", async () => {
    const refs = await resolveKiteIndexRefs(CREDS, DHAN_IDS, { loadMaster });
    expect(refs).toEqual(
      expect.arrayContaining([
        { token: "256265", exchange: "NSE", symbol: "NIFTY", securityId: 13 },
        { token: "260105", exchange: "NSE", symbol: "BANKNIFTY", securityId: 25 },
        { token: "264969", exchange: "NSE", symbol: "INDIAVIX", securityId: 21 },
        { token: "265", exchange: "BSE", symbol: "SENSEX", securityId: 51 },
      ]),
    );
    expect(refs).toHaveLength(4);
  });

  it("keeps the NSE indices when the BSE dump fails", async () => {
    const refs = await resolveKiteIndexRefs(CREDS, DHAN_IDS, {
      loadMaster: async (_c, ex) => {
        if (ex === "BSE") throw new Error("no BSE");
        return NSE_DUMP;
      },
    });
    expect(refs.map((r) => r.symbol).sort()).toEqual(["BANKNIFTY", "INDIAVIX", "NIFTY"]);
  });

  it("ignores non-index rows with the same tradingsymbol", async () => {
    const refs = await resolveKiteIndexRefs(
      CREDS,
      { NIFTY: 13 },
      { loadMaster: async () => [{ instrument_token: "1", tradingsymbol: "NIFTY 50", segment: "NSE" }] },
    );
    expect(refs).toEqual([]);
  });
});

describe("toRelayTick", () => {
  it("re-keys a Kite index tick to the Dhan IDX_I key with change from the previous close", () => {
    const t = toRelayTick(
      { token: "256265", ltp: 25100, open: 25000, high: 25150, low: 24950, close: 25000 },
      { symbol: "NIFTY", securityId: 13 },
      1,
    );
    expect(t).toEqual({
      type: "quote",
      source: "zerodha",
      exchangeSegment: "IDX_I",
      securityId: 13,
      key: "IDX_I:13",
      symbol: "NIFTY",
      ltp: 25100,
      open: 25000,
      high: 25150,
      low: 24950,
      close: 25000,
      prevClose: 25000,
      change: 100,
      changePercent: 0.4,
      timestamp: 1,
    });
  });

  it("leaves change out when there is no previous close", () => {
    const t = toRelayTick({ token: "1", ltp: 10, close: null }, { symbol: "NIFTY", securityId: 13 });
    expect(t.change).toBeUndefined();
    expect(t.prevClose).toBeUndefined();
  });
});

function fakeFeedFactory() {
  const feeds = [];
  const createFeed = vi.fn((creds, handlers) => {
    const f = {
      creds,
      handlers,
      subscribed: [],
      closed: false,
      subscribe: (refs) => f.subscribed.push(...refs),
      close: () => {
        f.closed = true;
      },
    };
    feeds.push(f);
    return f;
  });
  return { feeds, createFeed };
}

describe("createKiteIndexRelay", () => {
  const resolveRefs = (creds, ids) => resolveKiteIndexRefs(creds, ids, { loadMaster });

  it("subscribes the resolved tokens and forwards re-keyed ticks and status", async () => {
    const { feeds, createFeed } = fakeFeedFactory();
    const ticks = [];
    const statuses = [];
    const relay = createKiteIndexRelay({
      dhanIds: DHAN_IDS,
      createFeed,
      resolveRefs,
      onTick: (t) => ticks.push(t),
      onStatus: (s) => statuses.push(s),
    });
    await relay.start(CREDS);
    expect(feeds).toHaveLength(1);
    expect(feeds[0].subscribed.map((r) => r.token).sort()).toEqual(["256265", "260105", "264969", "265"]);
    feeds[0].handlers.onStatus({ connected: true });
    feeds[0].handlers.onTick({ token: "260105", ltp: 56000, close: 55000 });
    feeds[0].handlers.onTick({ token: "999", ltp: 1 }); // not an index we asked for
    expect(ticks).toHaveLength(1);
    expect(ticks[0]).toMatchObject({ key: "IDX_I:25", symbol: "BANKNIFTY", ltp: 56000, source: "zerodha" });
    expect(relay.status()).toEqual({ active: true, connected: true, reason: null });
    expect(statuses.at(-1)).toEqual({ active: true, connected: true, reason: null });
  });

  it("is a no-op for the same credentials and replaces the feed for new ones", async () => {
    const { feeds, createFeed } = fakeFeedFactory();
    const relay = createKiteIndexRelay({ dhanIds: DHAN_IDS, createFeed, resolveRefs });
    await relay.start(CREDS);
    await relay.start({ ...CREDS });
    expect(feeds).toHaveLength(1);
    await relay.start({ apiKey: "key", accessToken: "fresh" });
    expect(feeds).toHaveLength(2);
    expect(feeds[0].closed).toBe(true);
  });

  it("drops ticks from a replaced feed", async () => {
    const { feeds, createFeed } = fakeFeedFactory();
    const ticks = [];
    const relay = createKiteIndexRelay({ dhanIds: DHAN_IDS, createFeed, resolveRefs, onTick: (t) => ticks.push(t) });
    await relay.start(CREDS);
    await relay.start({ apiKey: "key", accessToken: "fresh" });
    feeds[0].handlers.onTick({ token: "256265", ltp: 1 });
    expect(ticks).toEqual([]);
  });

  it("does not open a feed when stopped while the tokens were being resolved", async () => {
    const { feeds, createFeed } = fakeFeedFactory();
    let release;
    const slow = () =>
      new Promise((r) => {
        release = () => r([{ token: "256265", exchange: "NSE", symbol: "NIFTY", securityId: 13 }]);
      });
    const relay = createKiteIndexRelay({ dhanIds: DHAN_IDS, createFeed, resolveRefs: slow });
    const pending = relay.start(CREDS);
    relay.stop();
    release();
    await pending;
    expect(feeds).toHaveLength(0);
    expect(relay.status()).toEqual({ active: false, connected: false, reason: null });
  });

  it("stop closes the feed and reports inactive", async () => {
    const { feeds, createFeed } = fakeFeedFactory();
    const statuses = [];
    const relay = createKiteIndexRelay({
      dhanIds: DHAN_IDS,
      createFeed,
      resolveRefs,
      onStatus: (s) => statuses.push(s),
    });
    await relay.start(CREDS);
    relay.stop();
    expect(feeds[0].closed).toBe(true);
    expect(statuses.at(-1)).toEqual({ active: false, connected: false, reason: null });
  });

  it("explains an empty lookup instead of opening a feed", async () => {
    const { feeds, createFeed } = fakeFeedFactory();
    const relay = createKiteIndexRelay({ dhanIds: DHAN_IDS, createFeed, resolveRefs: async () => [] });
    await relay.start(CREDS);
    expect(feeds).toHaveLength(0);
    expect(relay.status()).toMatchObject({
      active: true,
      connected: false,
      reason: expect.stringMatching(/no index instruments/),
    });
  });

  it("retries the lookup with the same keys after a failure", async () => {
    const { feeds, createFeed } = fakeFeedFactory();
    let calls = 0;
    const flaky = async (creds, ids) => {
      calls++;
      if (calls === 1) throw new Error("network blip");
      return resolveRefs(creds, ids);
    };
    const relay = createKiteIndexRelay({ dhanIds: DHAN_IDS, createFeed, resolveRefs: flaky });
    await relay.start(CREDS);
    expect(relay.status().reason).toMatch(/lookup failed/);
    await relay.start(CREDS);
    expect(calls).toBe(2);
    expect(feeds).toHaveLength(1);
  });

  it("does not start a second lookup while one is in flight", async () => {
    const { createFeed } = fakeFeedFactory();
    let calls = 0;
    const slow = async (creds, ids) => {
      calls++;
      await new Promise((r) => setTimeout(r, 5));
      return resolveRefs(creds, ids);
    };
    const relay = createKiteIndexRelay({ dhanIds: DHAN_IDS, createFeed, resolveRefs: slow });
    await Promise.all([relay.start(CREDS), relay.start(CREDS)]);
    expect(calls).toBe(1);
  });

  it("treats missing credentials as stop", async () => {
    const { feeds, createFeed } = fakeFeedFactory();
    const relay = createKiteIndexRelay({ dhanIds: DHAN_IDS, createFeed, resolveRefs });
    await relay.start(CREDS);
    await relay.start({ apiKey: "key" });
    expect(feeds[0].closed).toBe(true);
    expect(relay.status().active).toBe(false);
  });
});
