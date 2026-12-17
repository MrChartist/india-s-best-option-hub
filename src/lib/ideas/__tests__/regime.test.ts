import { describe, expect, it } from "vitest";
import { generateSampleChain, getExpiries, istDateString } from "@/lib/options";
import type { MarketEvent } from "@/lib/events";
import { buildRegime, classifyIv, classifyTrend, eventsBeforeExpiry, MIN_TREND_CLOSES, regimeHeadline } from "../regime";
import { makeRegime, RBI } from "./fixtures";

/** Closes with a steady daily drift and a small zig-zag (so realised vol is non-zero). */
function series(n: number, driftPct: number, wigglePct = 0.4): number[] {
  const out: number[] = [];
  let p = 20000;
  for (let i = 0; i < n; i++) {
    p *= 1 + driftPct / 100 + ((i % 2 === 0 ? 1 : -1) * wigglePct) / 100;
    out.push(p);
  }
  return out;
}

describe("classifyIv", () => {
  it("uses the average of rank and percentile, or the rank alone", () => {
    expect(classifyIv(70, 80)).toBe("high");
    expect(classifyIv(40, 45)).toBe("normal");
    expect(classifyIv(10, 15)).toBe("low");
    expect(classifyIv(60, null)).toBe("high");
    expect(classifyIv(55, 30)).toBe("normal");
  });
  it("never guesses a missing rank", () => {
    expect(classifyIv(null, 90)).toBeNull();
    expect(classifyIv(Number.NaN)).toBeNull();
  });
});

describe("classifyTrend", () => {
  it("reads up, down and range", () => {
    expect(classifyTrend(series(60, 0.5))?.dir).toBe("up");
    expect(classifyTrend(series(60, -0.5))?.dir).toBe("down");
    expect(classifyTrend(series(60, 0))?.dir).toBe("range");
  });
  it("reports the 20-day change, noise band and range", () => {
    const t = classifyTrend(series(60, 0.5))!;
    expect(t.changePct).toBeGreaterThan(t.noisePct);
    expect(t.high).toBeGreaterThan(t.low);
    expect(t.n).toBe(60);
  });
  it("needs enough closes", () => {
    expect(classifyTrend(series(MIN_TREND_CLOSES - 1, 0.5))).toBeNull();
    expect(classifyTrend(null)).toBeNull();
  });
});

describe("eventsBeforeExpiry", () => {
  const ev = (date: string, kind: MarketEvent["kind"], impact: MarketEvent["impact"] = "high"): MarketEvent => ({
    id: `${kind}:${date}`,
    date,
    kind,
    category: kind,
    title: `${kind} ${date}`,
    impact,
    region: "IN",
    source: "schedule",
  });
  it("keeps price-moving events and holidays up to the expiry, drops expiries and low-impact macro", () => {
    const list = eventsBeforeExpiry(
      [ev("2026-12-10", "india-macro"), ev("2026-12-18", "india-macro"), ev("2026-12-19", "expiry"), ev("2026-12-20", "global-macro", "low"), ev("2026-12-21", "holiday"), ev("2026-12-30", "results")],
      "2026-12-17",
      "2026-12-23",
    );
    expect(list.map((e) => e.date)).toEqual(["2026-12-18", "2026-12-21"]);
  });
});

describe("buildRegime", () => {
  const today = istDateString();
  const expiry = getExpiries("NIFTY", new Date(), 3).map((e) => e.date).find((d) => d > today)!;
  const { chain } = generateSampleChain({ symbol: "NIFTY", spot: 25000, expiry, seed: 3 });

  it("reads every signal with its source", () => {
    const r = buildRegime({
      symbol: "NIFTY",
      expiry,
      spot: 25000,
      chain,
      chainSource: "NSE chain",
      iv: { rank: 72, percentile: 80, current: 15.2, days: 250, insufficient: false, basisLabel: "India VIX", historySummary: "250 days of India VIX" },
      closes: series(60, 0),
      closesSource: "Daily closes · Yahoo",
      events: [],
      eventsSource: "Events calendar",
    });
    expect(r.iv.value?.level).toBe("high");
    expect(r.iv.source).toBe("India VIX · 250 days of India VIX");
    expect(r.trend.value?.dir).toBe("range");
    expect(r.pcr.value?.value).toBeGreaterThan(0);
    expect(r.pcr.source).toBe("NSE chain OI");
    expect(r.maxPain.value?.strike).toBeGreaterThan(0);
    expect(r.expectedMove.value?.move).toBeGreaterThan(0);
    expect(r.expectedMove.value?.method).toBe("iv");
    expect(r.dte.value).toBeGreaterThanOrEqual(0);
    expect(r.events.value).toEqual([]);
  });

  it("leaves missing inputs missing, each with a reason", () => {
    const r = buildRegime({
      symbol: "RELIANCE",
      expiry,
      spot: 0,
      chain: [],
      chainSource: "NSE chain",
      iv: { rank: 40, percentile: 40, current: 20, days: 6, insufficient: true, basisLabel: "ATM IV30", historySummary: "6 days" },
      closes: [100, 101],
      closesSource: "Daily closes",
      events: null,
      eventsSource: "Events calendar",
      eventsReason: "The local proxy is not reachable",
    });
    expect(r.iv.value).toBeNull();
    expect(r.iv.reason).toMatch(/20 days of IV history; 6 days are available/);
    expect(r.trend.value).toBeNull();
    expect(r.trend.reason).toMatch(/2 available/);
    expect(r.pcr.value).toBeNull();
    expect(r.maxPain.value).toBeNull();
    expect(r.expectedMove.value).toBeNull();
    expect(r.events.value).toBeNull();
    expect(r.events.reason).toBe("The local proxy is not reachable");
  });
});

describe("regimeHeadline", () => {
  it("summarises the read, saying what is unknown", () => {
    expect(regimeHeadline(makeRegime({ iv: "high", trend: "range", events: [RBI] }))).toBe("IV high · range-bound · 1 event before expiry");
    expect(regimeHeadline(makeRegime({ iv: null, trend: null, events: null }))).toBe("IV level unknown · trend unknown");
  });
});
