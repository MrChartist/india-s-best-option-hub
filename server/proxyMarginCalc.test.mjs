/**
 * HTTP-level checks for the read-only margin-calc endpoint: POST + JSON only, 401 without
 * credentials, 422 on bad legs before any Dhan call. Spawns the real proxy on a spare port; nothing
 * here reaches Dhan (the fake keys are refused by validation first).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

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
let recordDir;

beforeAll(async () => {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  recordDir = mkdtempSync(join(tmpdir(), "proxy-margin-test-"));
  const env = { ...process.env, PROXY_PORT: String(port), PROXY_HOST: "127.0.0.1", RECORD_DIR: recordDir };
  delete env.DHAN_CLIENT_ID;
  delete env.DHAN_ACCESS_TOKEN;
  delete env.RECORD_SYMBOLS;
  proc = spawn(process.execPath, ["proxy-server.mjs"], { cwd: ROOT, env, stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`${base}/health`);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("proxy did not start");
}, 20000);

afterAll(() => {
  proc?.kill();
  if (recordDir) rmSync(recordDir, { recursive: true, force: true });
});

const FAKE = { "x-dhan-client-id": "FAKEMARGIN01", "x-dhan-access-token": "fake.margin.test.not-a-secret-01" };
const LEG = { securityId: "35001", exchangeSegment: "NSE_FNO", transactionType: "SELL", lots: 1, price: 100 };
const post = (body, headers = {}) =>
  fetch(`${base}/api/dhan-proxy?endpoint=margin-calc`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body ?? {}),
  });

describe("margin-calc on /api/dhan-proxy", () => {
  it("is POST only, with a JSON body", async () => {
    const g = await fetch(`${base}/api/dhan-proxy?endpoint=margin-calc`);
    expect(g.status).toBe(405);
    expect(g.headers.get("allow")).toBe("POST");
    const t = await fetch(`${base}/api/dhan-proxy?endpoint=margin-calc`, { method: "POST", headers: { "Content-Type": "text/plain", ...FAKE }, body: "{}" });
    expect(t.status).toBe(415);
  });

  it("answers 401 NO_CREDENTIALS without Dhan keys", async () => {
    const r = await post({ legs: [LEG] });
    expect(r.status).toBe(401);
    expect((await r.json()).code).toBe("NO_CREDENTIALS");
  });

  it("refuses bad legs with 422 before any Dhan call", async () => {
    for (const body of [{}, { legs: [] }, { legs: [{ ...LEG, transactionType: "HOLD" }] }, { legs: [{ ...LEG, lots: 0 }] }, { legs: [{ ...LEG, exchangeSegment: "IDX_I" }] }]) {
      const r = await post(body, FAKE);
      expect(r.status, JSON.stringify(body)).toBe(422);
      expect((await r.json()).code).toBe("MARGIN_INPUT_INVALID");
    }
  });
});
