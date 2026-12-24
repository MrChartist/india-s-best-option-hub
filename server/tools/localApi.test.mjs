import { describe, expect, it } from "vitest";
import { createLocalApi } from "./localApi.mjs";
import { handleMessage } from "./mcp.mjs";

const leg = (o = {}) => ({ ltp: 10, oi: 100, oiChange: null, volume: 5, iv: 12, delta: 0.5, gamma: 0.1, theta: -1, vega: 2, bidPrice: 0, askPrice: 11, ...o });
const row = (strikePrice, ce, pe) => ({ strikePrice, ce: leg(ce), pe: leg(pe) });
const CHAIN = { symbol: "NIFTY", expiry: "2027-01-07", spot: 25010, ts: 1_800_000_000_000, source: "dhan", stale: false, chain: [row(24950), row(25000, {}, { oi: 300 }), row(25050, { ltp: 0, delta: 0, gamma: 0, theta: 0, vega: 0 })] };
const api = (chain = CHAIN) =>
  createLocalApi({ loadChain: async () => chain, loadExpiries: async () => ["2027-01-07"], parseSymbol: (v) => v || "NIFTY", parseExpiry: (v) => v || "", isOpen: () => true });
const q = (s) => new URLSearchParams(s);

describe("local data API", () => {
  it("summarises a chain", async () => {
    const { body } = await api()("summary", q("symbol=NIFTY"));
    expect(body.data).toMatchObject({ spot: 25010, atmStrike: 25000, atmIv: 12, pcr: 1.667, callOi: 300, putOi: 500 });
    expect(body.meta).toEqual({ source: "dhan", readAt: new Date(CHAIN.ts).toISOString(), stale: false, marketOpen: true });
  });

  it("answers null, never 0, for unknown values", async () => {
    const { body } = await api()("option-chain", q(""));
    expect(body.data.rows[2].ce).toMatchObject({ ltp: null, bidPrice: null, oiChange: null, delta: null, theta: null, oi: 100 });
    expect(body.data.rows[1].ce).toMatchObject({ ltp: 10, delta: 0.5, theta: -1 });
  });

  it("limits strikes around ATM and writes CSV", async () => {
    const wide = await api()("option-chain", q("strikes=1&format=csv"));
    const lines = wide.body.trim().split("\r\n");
    expect(lines).toHaveLength(4);
    expect(new Set(lines.map((l) => l.split(",").length)).size).toBe(1);
    await expect(api()("option-chain", q("strikes=0"))).rejects.toMatchObject({ status: 400 });
    await expect(api()("option-chain", q("format=xml"))).rejects.toMatchObject({ status: 400 });
  });

  it("gives one number for a cell, and refuses saved copies, gaps and unknown fields", async () => {
    expect((await api()("value", q("field=spot"))).body).toBe("25010");
    expect((await api()("value", q("strike=25000&type=pe&field=oi"))).body).toBe("300");
    await expect(api({ ...CHAIN, stale: true })("value", q("field=spot"))).rejects.toMatchObject({ code: "STALE" });
    await expect(api()("value", q("strike=25050&type=CE&field=ltp"))).rejects.toMatchObject({ code: "NO_VALUE" });
    await expect(api()("value", q("strike=1&type=CE&field=ltp"))).rejects.toMatchObject({ code: "STRIKE_NOT_FOUND" });
    await expect(api()("value", q("field=constructor"))).rejects.toMatchObject({ status: 400 });
  });

  it("reports missing data as an error and unknown routes as null", async () => {
    await expect(api(null)("summary", q(""))).rejects.toMatchObject({ status: 502, code: "NO_DATA" });
    expect(await api()("orders", q(""))).toBeNull();
    expect(await api()("constructor", q(""))).toBeNull();
  });
});

describe("MCP server", () => {
  const call = (name, args, fetchFn) => handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, { base: "http://127.0.0.1:4002", fetchFn });

  it("offers only read-only tools", async () => {
    const { result } = await handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(result.tools.map((t) => t.name)).toEqual(["get_expiries", "get_option_summary", "get_option_chain"]);
    expect(result.tools.every((t) => t.annotations.readOnlyHint)).toBe(true);
  });

  it("calls the local API and passes its refusals on", async () => {
    let seen;
    const ok = await call("get_option_chain", { symbol: "M&M" }, async (u) => ((seen = String(u)), new Response('{"data":1}')));
    expect(seen).toBe("http://127.0.0.1:4002/api/v1/option-chain?symbol=M%26M&strikes=10");
    expect(ok.result.content[0].text).toBe('{"data":1}');
    const no = await call("get_expiries", { symbol: "X" }, async () => new Response('{"reason":"No expiries"}', { status: 502 }));
    expect(no.result).toMatchObject({ isError: true, content: [{ text: "No expiries" }] });
  });

  it("handles notifications, unknown tools and unknown methods", async () => {
    expect(await handleMessage({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
    expect((await call("place_order", {})).error.code).toBe(-32602);
    expect((await handleMessage({ jsonrpc: "2.0", id: 2, method: "nope" })).error.code).toBe(-32601);
  });
});
