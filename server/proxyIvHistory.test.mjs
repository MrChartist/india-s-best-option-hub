/**
 * HTTP-level checks for GET /api/x/iv-history and /api/x/recorder/config on the real Node proxy.
 * The proxy runs on a spare port with its snapshot store, IV history and recorder settings in a temp
 * folder; the snapshot store holds two recorded days, which the start-up backfill turns into rows.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ORIGIN = { Origin: "http://localhost:8080" };
const J = { "Content-Type": "application/json" };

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

const istDate = (ms) => new Date(ms + 330 * 60000).toISOString().slice(0, 10);
/** The two most recent weekdays strictly before today (IST). */
function recentWeekdays() {
  const out = [];
  for (let d = 1; out.length < 2; d++) {
    const iso = istDate(Date.now() - d * 86400000);
    const wd = new Date(`${iso}T00:00:00Z`).getUTCDay();
    if (wd !== 0 && wd !== 6) out.push(iso);
  }
  return out.reverse();
}

/** A flat 15 % smile priced with Black-Scholes so the proxy's own solver recovers it. */
function snapshotLine(date, expiry) {
  const ts = Date.parse(`${date}T15:29:00+05:30`);
  const ncdf = (x) => 0.5 * (1 + Math.sign(x) * (1 - Math.exp((-2 * x * x) / Math.PI)) ** 0.5);
  const years = (Date.parse(`${expiry}T15:30:00+05:30`) - ts) / (365 * 86400000);
  const S = 20000;
  const r = 0.065;
  const v = 0.15;
  const rows = [];
  for (let K = 18000; K <= 22000; K += 100) {
    const d1 = (Math.log(S / K) + (r + v * v / 2) * years) / (v * Math.sqrt(years));
    const d2 = d1 - v * Math.sqrt(years);
    const ce = S * ncdf(d1) - K * Math.exp(-r * years) * ncdf(d2);
    const pe = K * Math.exp(-r * years) * ncdf(-d2) - S * ncdf(-d1);
    rows.push([K, 0, Math.round(ce * 100) / 100, 100, 1, 0, 0, 0, null, null], [K, 1, Math.round(pe * 100) / 100, 120, 1, 0, 0, 0, null, null]);
  }
  return JSON.stringify({ v: 1, ts, symbol: "NIFTY", expiry, spot: S, source: "nse", rows });
}

async function startProxy(work, extraEnv = {}) {
  const port = await freePort();
  const env = {
    ...process.env,
    PROXY_PORT: String(port),
    PROXY_HOST: "127.0.0.1",
    RECORD_DIR: join(work, "snap"),
    ENGINE_DIR: join(work, "engine"),
    RECORDER_CONFIG_PATH: join(work, "cache", "recorder-config.json"),
    ENGINE: "off",
    ...extraEnv,
  };
  for (const k of ["DHAN_CLIENT_ID", "DHAN_ACCESS_TOKEN", "RECORD_SYMBOLS", "RECORD_INTERVAL_SEC", "RECORD_EXPIRIES", "RECORD_RETENTION_DAYS", "IV_HISTORY", "IV_HISTORY_DIR"]) {
    if (!(k in extraEnv)) delete env[k];
  }
  const proc = spawn(process.execPath, ["proxy-server.mjs"], { cwd: ROOT, env, stdio: "ignore" });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${base}/health`)).ok) return { proc, base };
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  proc.kill();
  throw new Error("proxy did not start");
}

let work;
let proxy;
let days;

beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "proxy-ivhist-test-"));
  days = recentWeekdays();
  mkdirSync(join(work, "snap", "NIFTY"), { recursive: true });
  for (const d of days) {
    // Expiry 30 days after the snapshot: near (and monthly when it is the month's last).
    const expiry = istDate(Date.parse(`${d}T12:00:00Z`) + 30 * 86400000);
    writeFileSync(join(work, "snap", "NIFTY", `${d}.ndjson`), `${snapshotLine(d, expiry)}\n`);
  }
  proxy = await startProxy(work, { RECORD_INTERVAL_SEC: "90" });
}, 20000);

afterAll(() => {
  proxy?.proc.kill();
  if (work) rmSync(work, { recursive: true, force: true });
});

async function ivHistory(query) {
  const r = await fetch(`${proxy.base}/api/x/iv-history${query}`, { headers: ORIGIN });
  return { status: r.status, body: await r.json() };
}

describe("GET /api/x/iv-history", () => {
  it("validates symbol and days with a 400 envelope", async () => {
    for (const q of ["", "?symbol=", "?symbol=NI%20FTY", "?symbol=NIFTY&days=2", "?symbol=NIFTY&days=999", "?symbol=NIFTY&days=abc"]) {
      const { status, body } = await ivHistory(q);
      expect(status, q).toBe(400);
      expect(body.data).toBeNull();
      expect(body.meta).toMatchObject({ source: "cache", stale: true });
      expect(typeof body.meta.reason).toBe("string");
    }
  });

  it("serves the backfilled rows in the envelope with gaps and the rank threshold", async () => {
    let res;
    for (let i = 0; i < 60; i++) {
      res = await ivHistory("?symbol=nifty&days=30");
      if (res.body.data?.count >= 2) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    const { status, body } = res;
    expect(status).toBe(200);
    expect(Object.keys(body)).toEqual(["data", "meta"]);
    expect(body.meta).toMatchObject({ source: "cache", stale: false });
    expect(typeof body.meta.asOf).toBe("number");
    expect(body.meta.reason).toMatch(/Collecting history: 2 of 60 days/);
    const d = body.data;
    expect(d).toMatchObject({ symbol: "NIFTY", days: 30, count: 2, minDaysForRank: 60, ready: false, since: days[0] });
    expect(d.rows.map((r) => r.date)).toEqual(days);
    expect(d.rows[0].source).toBe("snapshot");
    expect(d.rows[0].atm.near).toBeGreaterThan(14);
    expect(d.rows[0].atm.near).toBeLessThan(16);
    expect(Array.isArray(d.gaps)).toBe(true);
    for (const g of d.gaps) expect(days).not.toContain(g);
    expect(existsSync(join(work, "iv-history", "NIFTY.ndjson"))).toBe(true);
  }, 20000);

  it("answers an empty window for a symbol with no history", async () => {
    const { status, body } = await ivHistory("?symbol=BANKNIFTY");
    expect(status).toBe(200);
    expect(body.data).toMatchObject({ symbol: "BANKNIFTY", days: 365, count: 0, rows: [], gaps: [], ready: false });
    expect(body.meta.reason).toMatch(/No own IV history/);
  });
});

describe("/api/x/recorder/config", () => {
  const post = (body, headers = { ...ORIGIN, ...J }) =>
    fetch(`${proxy.base}/api/x/recorder/config`, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });

  it("reports the config, the env lock, disk use and the IV history summary", async () => {
    const r = await fetch(`${proxy.base}/api/x/recorder/config`, { headers: ORIGIN });
    expect(r.status).toBe(200);
    expect(r.headers.get("access-control-allow-origin")).toBe(ORIGIN.Origin);
    const { data, meta } = await r.json();
    expect(meta).toMatchObject({ source: "cache", stale: false });
    expect(data.config).toMatchObject({ enabled: false, symbols: [], intervalSec: 90 });
    expect(data.locked).toMatchObject({ intervalSec: true, symbols: false, retentionDays: false });
    expect(data.lockedBy).toEqual({ intervalSec: "RECORD_INTERVAL_SEC" });
    expect(data.disk.files).toBe(2);
    expect(data.disk.bytes).toBeGreaterThan(0);
    expect(data.ivHistory).toMatchObject({ enabled: true, symbols: 1, since: days[0] });
    expect(JSON.stringify(data)).not.toContain(work); // no absolute paths
  });

  it("refuses foreign origins, bad bodies and changes to locked fields", async () => {
    expect((await fetch(`${proxy.base}/api/x/recorder/config`, { headers: { Origin: "https://evil.example" } })).status).toBe(403);
    expect((await post("x=1", { ...ORIGIN, "Content-Type": "text/plain" })).status).toBe(415);
    const unknown = await post({ dir: "/etc" });
    expect(unknown.status).toBe(400);
    expect((await unknown.json()).code).toBe("INVALID");
    expect((await post({ enabled: true, symbols: [] })).status).toBe(400);
    const locked = await post({ intervalSec: 120 });
    expect(locked.status).toBe(409);
    const lb = await locked.json();
    expect(lb.code).toBe("LOCKED");
    expect(lb.meta.reason).toMatch(/RECORD_INTERVAL_SEC/);
    // The lock is not a refusal of an unchanged value.
    expect((await post({ intervalSec: 90, retentionDays: 45 })).status).toBe(200);
  });

  it("persists the settings in the proxy cache dir and applies them", async () => {
    const r = await post({ enabled: false, symbols: ["NIFTY", "banknifty"], expiries: 2 });
    expect(r.status).toBe(200);
    const { data } = await r.json();
    expect(data.config).toMatchObject({ enabled: false, symbols: ["NIFTY", "BANKNIFTY"], expiries: 2, retentionDays: 45, intervalSec: 90 });
    expect(data.saved).toBe(true);
    const file = JSON.parse(readFileSync(join(work, "cache", "recorder-config.json"), "utf8"));
    expect(file).toMatchObject({ v: 1, enabled: false, symbols: ["NIFTY", "BANKNIFTY"], expiries: 2, retentionDays: 45 });
    // The locked interval is not written to the file (the env value is not persisted).
    expect(file.intervalSec).toBeUndefined();
    const again = await (await fetch(`${proxy.base}/api/x/recorder/config`)).json(); // Origin-less from loopback
    expect(again.data.config.symbols).toEqual(["NIFTY", "BANKNIFTY"]);
  });
});
