import { describe, expect, it } from "vitest";
import { engineConfig, parseRecordConfig, recordSymbols } from "../../proxy-server.mjs";

const DHAN = { DHAN_CLIENT_ID: "1000000001", DHAN_ACCESS_TOKEN: "x".repeat(40) };

describe("snapshot recorder default", () => {
  it("is on for NIFTY and SENSEX when Dhan keys are in the environment", () => {
    expect(recordSymbols(DHAN)).toEqual(["NIFTY", "SENSEX"]);
    expect(parseRecordConfig(DHAN, "/srv")).toMatchObject({ enabled: true, symbols: ["NIFTY", "SENSEX"], intervalSec: 60, expiries: 1, retentionDays: 30 });
  });

  it("stays off without Dhan keys, and RECORD_SYMBOLS wins either way", () => {
    expect(recordSymbols({})).toEqual([]);
    expect(recordSymbols({ ...DHAN, RECORD_SYMBOLS: "off" })).toEqual([]);
    expect(recordSymbols({ ...DHAN, RECORD_SYMBOLS: "" })).toEqual([]);
    expect(recordSymbols({ RECORD_SYMBOLS: "banknifty" })).toEqual(["BANKNIFTY"]);
  });
});

describe("engine configuration", () => {
  it("defaults to on, 30 s, under .cache/engine", () => {
    expect(engineConfig({}, "/srv")).toEqual({ enabled: true, dir: "/srv/.cache/engine", intervalMs: 30_000 });
  });
  it("honours ENGINE=off, ENGINE_DIR and a clamped ENGINE_INTERVAL_SEC", () => {
    expect(engineConfig({ ENGINE: "off" }, "/srv").enabled).toBe(false);
    expect(engineConfig({ ENGINE_DIR: "/var/engine", ENGINE_INTERVAL_SEC: "5" }, "/srv")).toEqual({ enabled: true, dir: "/var/engine", intervalMs: 15_000 });
    expect(engineConfig({ ENGINE_INTERVAL_SEC: "9999" }, "/srv").intervalMs).toBe(300_000);
  });
});
