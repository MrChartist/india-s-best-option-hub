#!/usr/bin/env node
/**
 * Option Hub for AI assistants: a read-only MCP server over stdio (Claude Desktop, Claude Code, Cursor).
 * It calls the local data API of an Option Hub proxy that is already running on this computer, and can do
 * nothing else: no orders, no portfolio, no keys. Set OPTION_HUB_URL if the proxy is not on port 4002.
 *
 * MCP's stdio transport is one JSON-RPC message per line; only `tools` is offered. Setup: docs/LOCAL-API.md
 */
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const symbol = { type: "string", description: "Underlying: NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, SENSEX, BANKEX or an NSE F&O stock such as RELIANCE" };
const expiry = { type: "string", description: "Expiry as YYYY-MM-DD. Leave out for the nearest one." };
const tool = (name, description, properties, call) => ({ name, call, def: { name, description, inputSchema: { type: "object", properties, required: ["symbol"], additionalProperties: false }, annotations: { readOnlyHint: true, openWorldHint: true } } });

const TOOLS = [
  tool("get_expiries", "List the option expiry dates of an Indian index or stock.", { symbol }, (a) => ["expiries", { symbol: a.symbol }]),
  tool(
    "get_option_summary",
    "Spot price, ATM strike and IV, put/call ratio (OI), max pain and total OI for one expiry. Check `stale` and `marketOpen` in meta before calling a number live.",
    { symbol, expiry },
    (a) => ["summary", { symbol: a.symbol, expiry: a.expiry }],
  ),
  tool(
    "get_option_chain",
    "Option chain around the ATM strike: price, OI, OI change, volume, IV, bid, ask and Greeks for calls and puts. null means unknown. Check `stale` and `marketOpen` in meta before calling a number live.",
    { symbol, expiry, strikes: { type: "integer", minimum: 1, maximum: 50, description: "Strikes on each side of ATM (default 10)" } },
    (a) => ["option-chain", { symbol: a.symbol, expiry: a.expiry, strikes: Math.min(50, a.strikes ?? 10) }],
  ),
];

/** Answer one JSON-RPC message; null for a notification. */
export async function handleMessage(msg, { base = process.env.OPTION_HUB_URL || "http://127.0.0.1:4002", fetchFn = fetch } = {}) {
  const reply = (body) => ({ jsonrpc: "2.0", id: msg?.id ?? null, ...body });
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return reply({ error: { code: -32600, message: "Invalid request" } });
  if (msg.id === undefined) return null;
  switch (msg.method) {
    case "initialize": {
      const asked = msg.params?.protocolVersion;
      return reply({
        result: {
          protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
          capabilities: { tools: {} },
          serverInfo: { name: "option-hub", version: "1.0.0" },
          instructions: "Read-only Indian option data from the user's own Option Hub. It cannot place orders. Data for education and research, not investment advice.",
        },
      });
    }
    case "ping":
      return reply({ result: {} });
    case "tools/list":
      return reply({ result: { tools: TOOLS.map((t) => t.def) } });
    case "tools/call": {
      const t = TOOLS.find((x) => x.name === msg.params?.name);
      if (!t) return reply({ error: { code: -32602, message: "Unknown tool" } });
      const result = (text, isError) => reply({ result: { content: [{ type: "text", text }], ...(isError ? { isError: true } : {}) } });
      const [route, query] = t.call(msg.params.arguments ?? {});
      const url = new URL(`/api/v1/${route}`, base);
      for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
      try {
        const res = await fetchFn(url, { signal: AbortSignal.timeout(30_000), redirect: "error" });
        const body = await res.json();
        return res.ok ? result(JSON.stringify(body)) : result(body?.reason || `Option Hub answered HTTP ${res.status}`, true);
      } catch {
        return result("Option Hub is not answering. Start it on this computer, then try again.", true);
      }
    }
    default:
      return reply({ error: { code: -32601, message: "Method not found" } });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createInterface({ input: process.stdin }).on("line", async (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      msg = null;
    }
    const out = msg === null ? { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } } : await handleMessage(msg);
    if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
  });
}
