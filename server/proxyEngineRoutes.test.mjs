/**
 * HTTP-level checks for /api/x/engine/* on the real proxy: trusted-client and Origin rules, POST +
 * JSON only for state changes, and the Telegram token never coming back. Spawns the proxy on a spare
 * port with its engine files in a temp folder; nothing here reaches the network.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TOKEN = "123456789:AAH-very_secret_token_value_0123456789xyz";
const ORIGIN = { Origin: "http://localhost:8080" };

function freePort() {
  return new Promise((res, rej) => {
    const s = createServer();
    s.once("error", rej);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => res(port));
    });
  });
}

let proc;
let base;
let work;

beforeAll(async () => {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  work = mkdtempSync(join(tmpdir(), "proxy-engine-test-"));
  const env = { ...process.env, PROXY_PORT: String(port), PROXY_HOST: "127.0.0.1", RECORD_DIR: join(work, "snap"), ENGINE_DIR: join(work, "engine") };
  delete env.DHAN_CLIENT_ID;
  delete env.DHAN_ACCESS_TOKEN;
  delete env.RECORD_SYMBOLS;
  delete env.ENGINE;
  proc = spawn(process.execPath, ["proxy-server.mjs"], { cwd: ROOT, env, stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${base}/health`)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("proxy did not start");
}, 20000);

afterAll(() => {
  proc?.kill();
  if (work) rmSync(work, { recursive: true, force: true });
});

const post = (route, body, headers = ORIGIN) =>
  fetch(`${base}/api/x/engine/${route}`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

describe("/api/x/engine on the Node proxy", () => {
  it("reports status with CORS for an allowed Origin", async () => {
    const r = await fetch(`${base}/api/x/engine/status`, { headers: ORIGIN });
    expect(r.status).toBe(200);
    expect(r.headers.get("access-control-allow-origin")).toBe(ORIGIN.Origin);
    const { data, meta } = await r.json();
    expect(meta.source).toBe("engine");
    expect(data).toMatchObject({ available: true, enabled: true, telegram: { configured: false } });
  });

  it("refuses foreign origins, GET on POST routes and non-JSON bodies", async () => {
    expect((await fetch(`${base}/api/x/engine/status`, { headers: { Origin: "https://evil.example" } })).status).toBe(403);
    expect((await fetch(`${base}/api/x/engine/alerts`, { headers: ORIGIN })).status).toBe(405);
    expect((await post("alerts", "rules=1", { ...ORIGIN, "Content-Type": "text/plain" })).status).toBe(415);
    const bad = await post("alerts", { rules: "nope" });
    expect(bad.status).toBe(400);
    expect((await bad.json()).code).toBe("INVALID");
  });

  it("syncs rules and reports what runs in the background", async () => {
    const r = await post("alerts", {
      rules: [
        { id: "p", type: "price_level", symbol: "NIFTY", direction: "above", level: 25000 },
        { id: "f", type: "big_opening_print", symbol: "ANY", minPremium: 1e7 },
      ],
    });
    expect(r.status).toBe(200);
    expect((await r.json()).data).toMatchObject({ accepted: 2, evaluated: 1, browserOnly: ["f"], rejected: [] });
  });

  it("stores the Telegram token in a 0600 file and never echoes it", async () => {
    const r = await post("telegram", { token: TOKEN, chatId: "-1001234567890" });
    const text = await r.text();
    expect(r.status).toBe(200);
    expect(text).not.toContain(TOKEN.split(":")[1]);
    expect(JSON.parse(text).data.telegram).toEqual({ configured: true, chat: "…7890" });
    if (process.platform !== "win32") expect(statSync(join(work, "engine", "secrets.json")).mode & 0o777).toBe(0o600);
    const st = await (await fetch(`${base}/api/x/engine/status`, { headers: ORIGIN })).text();
    expect(st).not.toContain(TOKEN.split(":")[1]);
  });

  it("pages the log and syncs the paper book", async () => {
    const log = await (await fetch(`${base}/api/x/engine/log?since=0&limit=10`, { headers: ORIGIN })).json();
    expect(log.data).toEqual({ entries: [], next: null });
    const paper = await post("paper", { active: true, positions: [{ key: "NIFTY|2026-12-23|25000|CE", symbol: "NIFTY", expiry: "2026-12-23", strike: 25000, type: "CE", netLots: 1, lotSize: 75, avgPrice: 100, sl: 80 }] });
    expect((await paper.json()).data).toMatchObject({ pendingFills: [], watching: { positions: 1, orders: 0 } });
  });

  it("turns off and on", async () => {
    expect((await (await post("enable", { enabled: false })).json()).data.enabled).toBe(false);
    expect((await (await post("enable", { enabled: true })).json()).data.enabled).toBe(true);
    expect((await post("enable", { enabled: "yes" })).status).toBe(400);
  });
});
