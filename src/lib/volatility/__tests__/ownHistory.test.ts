import { afterEach, describe, expect, it, vi } from "vitest";

const proxyGet = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/proxyClient", () => ({ proxyGet }));

import {
  OWN_HISTORY_MIN_DAYS,
  collectingLabel,
  fetchOwnIvHistory,
  ownDays,
  ownHistoryLabel,
  ownHistoryStatus,
  ownIvPoints,
  percentile,
  percentileBand,
  percentileOf,
  preferOwnHistory,
  sanitizeOwnRows,
  skewSeries,
  termSeries,
  type OwnIvRow,
} from "../ownHistory";
import { computeIvStats } from "../history";

function row(date: string, iv30: number | null, extra: Partial<OwnIvRow> = {}): OwnIvRow {
  return {
    v: 1,
    date,
    symbol: "NIFTY",
    ts: Date.parse(`${date}T10:00:00Z`),
    spot: 20000,
    source: "chain",
    expiries: { near: null, next: null, monthly: null },
    atm: { near: iv30, next: null, monthly: null },
    iv30,
    skewExpiry: null,
    skewDte: null,
    iv25c: null,
    iv25p: null,
    rr25: -2,
    bf25: 0.5,
    moneyness: {},
    pcr: null,
    maxPain: null,
    pcrExpiry: null,
    ...extra,
  };
}
const days = (n: number, start = Date.parse("2026-06-01T00:00:00Z")) =>
  Array.from({ length: n }, (_, i) => row(new Date(start + i * 86400000).toISOString().slice(0, 10), 10 + (i % 10)));

afterEach(() => proxyGet.mockReset());

describe("own-history IV rank threshold", () => {
  it("prefers own history only from 60 days, and not over an explicit India VIX pick", () => {
    expect(OWN_HISTORY_MIN_DAYS).toBe(60);
    expect(preferOwnHistory({ ownDays: 59, basis: "iv30", explicitBasis: false })).toBe(false);
    expect(preferOwnHistory({ ownDays: 60, basis: "iv30", explicitBasis: false })).toBe(true);
    expect(preferOwnHistory({ ownDays: 60, basis: "vix", explicitBasis: false })).toBe(true);
    expect(preferOwnHistory({ ownDays: 200, basis: "vix", explicitBasis: true })).toBe(false);
    expect(preferOwnHistory({ ownDays: 200, basis: "iv30", explicitBasis: true })).toBe(true);
  });

  it("counts only rows with an IV30 and never fills missing ones", () => {
    const rows = [...days(59), row("2026-12-01", null)];
    expect(ownDays(rows)).toBe(59);
    expect(ownIvPoints(rows).every((p) => p.source === "own")).toBe(true);
    expect(ownHistoryStatus({ data: { rows } as never, notPorted: false })).toBe("collecting");
    const ready = days(60);
    expect(ownHistoryStatus({ data: { rows: ready } as never, notPorted: false })).toBe("ready");
    const stats = computeIvStats(15, ownIvPoints(ready));
    expect(stats.n).toBe(60);
    expect(stats.ivRank).not.toBeNull();
  });

  it("labels the source and the collecting state", () => {
    expect(ownHistoryLabel(75)).toBe("Own history · 75 days");
    expect(ownHistoryLabel(1)).toBe("Own history · 1 day");
    expect(collectingLabel(12)).toBe("Collecting history · 12 of 60 days");
    expect(collectingLabel(90)).toBe("Collecting history · 60 of 60 days");
  });

  it("maps fetch outcomes to statuses", () => {
    expect(ownHistoryStatus(undefined, true)).toBe("loading");
    expect(ownHistoryStatus(undefined, false)).toBe("offline");
    expect(ownHistoryStatus({ data: null, notPorted: true })).toBe("not-ported");
    expect(ownHistoryStatus({ data: { rows: [] } as never, notPorted: false })).toBe("empty");
  });
});

describe("fetchOwnIvHistory", () => {
  it("returns sanitized rows from the envelope", async () => {
    proxyGet.mockResolvedValue({ data: { symbol: "NIFTY", rows: [row("2026-12-02", 12), { date: "bad" }, row("2026-12-01", 11)], gaps: ["2026-12-03"] }, meta: { source: "cache", asOf: 1, stale: false } });
    const r = await fetchOwnIvHistory("nifty");
    expect(proxyGet).toHaveBeenCalledWith("/api/x/iv-history", { symbol: "NIFTY", days: 730 }, expect.anything());
    expect(r.notPorted).toBe(false);
    expect(r.data?.rows.map((x) => x.date)).toEqual(["2026-12-01", "2026-12-02"]);
    expect(r.data?.gaps).toEqual(["2026-12-03"]);
  });

  it("recognises the native proxy's 501", async () => {
    proxyGet.mockResolvedValue({ data: null, meta: { source: "cache", asOf: 1, stale: true, reason: "The end-of-day IV and skew history is not ported to the native proxy yet." } });
    expect((await fetchOwnIvHistory("NIFTY")).notPorted).toBe(true);
    proxyGet.mockResolvedValue({ data: null, meta: { source: "cache", asOf: 1, stale: true, reason: "offline" } });
    expect((await fetchOwnIvHistory("NIFTY")).notPorted).toBe(false);
  });
});

describe("percentiles and series", () => {
  it("computes percentiles and a band only with enough data", () => {
    const v = Array.from({ length: 101 }, (_, i) => i);
    expect(percentile(v, 10)).toBe(10);
    expect(percentile(v, 90)).toBe(90);
    expect(percentile([], 50)).toBeNaN();
    expect(percentileOf(50, v)).toBeCloseTo((50 / 101) * 100, 6);
    expect(percentileBand(v)).toMatchObject({ lo: 10, hi: 90, median: 50, n: 101 });
    expect(percentileBand([1, 2, 3])).toBeNull();
    expect(percentileBand([...Array(25).fill(null), 1])).toBeNull();
  });

  it("builds skew and term series without inventing days", () => {
    const rows = sanitizeOwnRows([row("2026-12-01", 10), row("2026-12-03", 11, { rr25: null, bf25: null, atm: { near: null, next: null, monthly: null } })]);
    expect(skewSeries(rows).map((p) => p.date)).toEqual(["2026-12-01"]);
    expect(termSeries(rows).map((p) => p.date)).toEqual(["2026-12-01"]);
  });
});
