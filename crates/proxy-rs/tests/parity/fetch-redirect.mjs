// Preloaded into the Node proxy by parity.mjs (`node --import`): sends its upstream fetch() calls
// to the local mock instead of NSE, Yahoo, Dhan and Kite, and (through ws-hooks.mjs) its
// WebSocket connections to the mock live feeds. proxy-server.mjs itself is not modified.
import { register } from "node:module";

register("./ws-hooks.mjs", import.meta.url);
const mock = process.env.PARITY_MOCK_BASE;
if (!mock) throw new Error("PARITY_MOCK_BASE is not set");

const MAP = [
  ["https://www.nseindia.com", `${mock}/nse`],
  ["https://nsearchives.nseindia.com", `${mock}/arch`],
  ["https://query1.finance.yahoo.com", `${mock}/yahoo`],
  ["https://api.dhan.co/v2", `${mock}/dhan`],
  ["https://images.dhan.co", `${mock}/dhanimg`],
  ["https://api.kite.trade", `${mock}/kite`],
];

const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  let url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  for (const [from, to] of MAP) {
    if (url.startsWith(from)) {
      url = to + url.slice(from.length);
      break;
    }
  }
  if (!url.startsWith(mock)) return Promise.reject(new TypeError("fetch failed")); // never reach the internet
  return realFetch(url, init);
};
