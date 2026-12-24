/**
 * Browser client for the proxy's read-only local data API (/api/v1) plus the text people paste into
 * Excel, Python and AI assistants. Server side: server/tools/localApi.mjs. Guide: docs/LOCAL-API.md
 */
import { PROXY_BASE, buildProxyUrl } from "./proxyClient";

/** Other programs do not always resolve "localhost" to the IPv4 address the proxy listens on. */
export const TOOL_BASE = PROXY_BASE.replace("//localhost", "//127.0.0.1");

export type SummaryField = "spot" | "pcr" | "maxPain" | "atmIv" | "atmStrike";

export interface LocalLeg {
  ltp: number | null;
  oi: number | null;
}

export interface LocalPreview {
  summary: { symbol: string; expiry: string } & Record<SummaryField, number | null>;
  atmStrike: number;
  rows: Array<{ strike: number; ce: LocalLeg; pe: LocalLeg }>;
  source: string;
  stale: boolean;
  marketOpen: boolean;
}

async function getJson(route: string, params: Record<string, string | number>, signal?: AbortSignal) {
  let res: Response;
  try {
    res = await fetch(buildProxyUrl(`/api/v1/${route}`, params), { signal });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new Error("Option Hub's proxy is not running on this computer.");
  }
  const body = await res.json().catch(() => null);
  if (res.ok && body?.data) return body;
  // The desktop app's built-in proxy has no /api/v1 route yet.
  throw new Error(body?.reason ?? "This works with the browser version of Option Hub. The desktop app does not have it yet.");
}

/** What the tools would read right now. Both answers come from the proxy's one cached chain. */
export async function fetchLocalPreview(symbol: string, signal?: AbortSignal): Promise<LocalPreview> {
  const chain = await getJson("option-chain", { symbol, strikes: 2 }, signal);
  const summary = await getJson("summary", { symbol, expiry: chain.data.expiry }, signal);
  return { summary: summary.data, atmStrike: chain.data.atmStrike, rows: chain.data.rows, ...summary.meta };
}

export const excelFormula = (symbol: string, field: SummaryField) =>
  `=NUMBERVALUE(WEBSERVICE("${TOOL_BASE}/api/v1/value?symbol=${encodeURIComponent(symbol)}&field=${field}"),".")`;

export const chainLink = (symbol: string, strikes: number, base = TOOL_BASE) =>
  `${base}/api/v1/option-chain?symbol=${encodeURIComponent(symbol)}&strikes=${strikes}&format=csv`;

export const pythonSnippet = (symbol: string, strikes: number) => `import pandas as pd\n\nchain = pd.read_csv("${chainLink(symbol, strikes)}")`;

export const claudeCodeCommand = () => `claude mcp add option-hub -e OPTION_HUB_URL=${TOOL_BASE} -- node "$PWD/server/tools/mcp.mjs"`;

/** MCP settings for Claude Desktop, Cursor and similar apps. `folder` is where Option Hub is installed. */
export function mcpSettings(folder: string): string {
  const clean = folder.trim().replace(/^"|"$/g, "").replace(/[\\/]+$/, "");
  const sep = clean.includes("\\") ? "\\" : "/";
  return JSON.stringify({ mcpServers: { "option-hub": { command: "node", args: [[clean, "server", "tools", "mcp.mjs"].join(sep)], env: { OPTION_HUB_URL: TOOL_BASE } } } }, null, 2);
}
