import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  effectiveRecorderConfig,
  lockedConflicts,
  readSavedRecorderConfig,
  recorderAccessDenial,
  recorderDiskUsage,
  recorderLocks,
  validateRecorderConfigBody,
  writeSavedRecorderConfig,
} from "./recorderConfig.mjs";
import { parseRecordConfig } from "../../proxy-server.mjs";

const DHAN = { DHAN_CLIENT_ID: "1", DHAN_ACCESS_TOKEN: "t" };

describe("recorder settings: env lock", () => {
  it("locks exactly the fields whose RECORD_* variable is set", () => {
    expect(recorderLocks({})).toEqual({ enabled: false, symbols: false, intervalSec: false, expiries: false, retentionDays: false });
    expect(recorderLocks({ RECORD_SYMBOLS: "", RECORD_INTERVAL_SEC: "90" })).toEqual({ enabled: true, symbols: true, intervalSec: true, expiries: false, retentionDays: false });
  });

  it("applies saved values only where the environment does not override", () => {
    const saved = { enabled: true, symbols: ["BANKNIFTY"], intervalSec: 120, expiries: 3, retentionDays: 90 };
    const free = effectiveRecorderConfig(parseRecordConfig({}, "/srv"), saved, {});
    expect(free).toMatchObject({ enabled: true, symbols: ["BANKNIFTY"], intervalSec: 120, expiries: 3, retentionDays: 90 });

    const env = { ...DHAN, RECORD_SYMBOLS: "NIFTY", RECORD_RETENTION_DAYS: "7" };
    const locked = effectiveRecorderConfig(parseRecordConfig(env, "/srv"), saved, env);
    expect(locked).toMatchObject({ enabled: true, symbols: ["NIFTY"], intervalSec: 120, expiries: 3, retentionDays: 7 });

    const off = effectiveRecorderConfig(parseRecordConfig(DHAN, "/srv"), { ...saved, enabled: false }, DHAN);
    expect(off.enabled).toBe(false);
    expect(off.symbols).toEqual(["BANKNIFTY"]);
    // No saved file: the old environment defaults are unchanged.
    expect(effectiveRecorderConfig(parseRecordConfig(DHAN, "/srv"), null, DHAN)).toMatchObject({ enabled: true, symbols: ["NIFTY", "SENSEX"], intervalSec: 60 });
  });

  it("reports a change to a locked field as a conflict, not an unchanged one", () => {
    const env = { RECORD_INTERVAL_SEC: "90" };
    const cur = { enabled: true, symbols: ["NIFTY"], intervalSec: 90, expiries: 1, retentionDays: 30 };
    expect(lockedConflicts({ intervalSec: 120 }, cur, env)).toEqual(["intervalSec"]);
    expect(lockedConflicts({ intervalSec: 90, retentionDays: 5 }, cur, env)).toEqual([]);
  });
});

describe("recorder settings: body validation", () => {
  it("accepts a partial, well-typed body and normalises symbols", () => {
    expect(validateRecorderConfigBody({ symbols: [" nifty", "BANKNIFTY", "NIFTY"], intervalSec: 90 })).toEqual({ symbols: ["NIFTY", "BANKNIFTY"], intervalSec: 90 });
    expect(validateRecorderConfigBody({ enabled: false })).toEqual({ enabled: false });
  });

  it.each([
    [null, /JSON object/],
    [[], /JSON object/],
    [{ dir: "/etc" }, /Unknown field/],
    [{ enabled: "yes" }, /enabled/],
    [{ symbols: "NIFTY" }, /symbols/],
    [{ symbols: ["NI FTY"] }, /Invalid symbol/],
    [{ symbols: Array.from({ length: 11 }, (_, i) => `S${i}`) }, /At most 10/],
    [{ intervalSec: 30 }, /intervalSec/],
    [{ intervalSec: 90.5 }, /intervalSec/],
    [{ expiries: 4 }, /expiries/],
    [{ retentionDays: 0 }, /retentionDays/],
    [{ enabled: true, symbols: [] }, /at least one/],
  ])("refuses %j", (body, msg) => {
    expect(() => validateRecorderConfigBody(body)).toThrow(msg);
  });
});

describe("recorder settings: access", () => {
  it("is trusted-only, and Origin-less only from loopback", () => {
    expect(recorderAccessDenial({ trusted: false, loopback: false, origin: "http://localhost:8080" })).toMatch(/trusted/);
    expect(recorderAccessDenial({ trusted: true, loopback: false, origin: undefined })).toMatch(/loopback/);
    expect(recorderAccessDenial({ trusted: true, loopback: false, origin: "http://localhost:8080" })).toBeNull();
    expect(recorderAccessDenial({ trusted: true, loopback: true, origin: undefined })).toBeNull();
  });
});

describe("recorder settings: files", () => {
  it("saves atomically with mode 0600 and measures the recorder's disk use", async () => {
    const work = mkdtempSync(join(tmpdir(), "reccfg-"));
    try {
      const file = join(work, "cache", "recorder-config.json");
      expect(await readSavedRecorderConfig(file)).toBeNull();
      const saved = await writeSavedRecorderConfig(file, { enabled: true, symbols: ["NIFTY"], intervalSec: 60, expiries: 2, retentionDays: 30 }, 5);
      expect(saved).toMatchObject({ v: 1, savedAt: 5, expiries: 2 });
      expect(await readSavedRecorderConfig(file)).toEqual(saved);
      if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);

      const rec = join(work, "snap");
      mkdirSync(join(rec, "NIFTY"), { recursive: true });
      writeFileSync(join(rec, "NIFTY", "2026-12-15.ndjson"), "x".repeat(100));
      writeFileSync(join(rec, "NIFTY", "2026-12-16.ndjson"), "y".repeat(50));
      writeFileSync(join(rec, "NIFTY", "notes.txt"), "ignored");
      expect(await recorderDiskUsage(rec)).toEqual({ bytes: 150, files: 2, symbols: [{ symbol: "NIFTY", bytes: 150, files: 2, from: "2026-12-15", to: "2026-12-16" }] });
      expect(await recorderDiskUsage(join(work, "missing"))).toEqual({ bytes: 0, files: 0, symbols: [] });
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});
