import { describe, expect, it, vi } from "vitest";
import {
  BASKET_LABEL,
  MarginCalcError,
  PER_LEG_LABEL,
  SINGLE_LABEL,
  buildMarginRequest,
  combineMargins,
  createMarginCalculator,
  marginCacheKey,
  validateMarginRequest,
} from "./marginCalc.mjs";
import { findContract, segmentForSymbol } from "./marginContracts.mjs";

// A tiny instrument master in instrumentLookup.mjs's shape (securityId-keyed).
const INDEX = {
  "NSE_FNO:35001": { securityId: "35001", exchangeSegment: "NSE_FNO", lotSize: 75, tradingSymbol: "NIFTY-Dec2026-24000-CE", expiry: "2026-12-24 14:30:00", strike: 24000, optionType: "CE", instrumentType: "OPTIDX", underlying: "" },
  "NSE_FNO:35002": { securityId: "35002", exchangeSegment: "NSE_FNO", lotSize: 75, tradingSymbol: "NIFTY-Dec2026-24200-CE", expiry: "2026-12-24 14:30:00", strike: 24200, optionType: "CE", instrumentType: "OPTIDX", underlying: "" },
  "NSE_FNO:35100": { securityId: "35100", exchangeSegment: "NSE_FNO", lotSize: 75, tradingSymbol: "NIFTY-Dec2026-FUT", expiry: "2026-12-29 14:30:00", strike: -0.01, optionType: "XX", instrumentType: "FUTIDX", underlying: "" },
  "BSE_FNO:900": { securityId: "900", exchangeSegment: "BSE_FNO", lotSize: 20, tradingSymbol: "SENSEX-Dec2026-80000-PE", expiry: "2026-12-24 15:30:00", strike: 80000, optionType: "PE", instrumentType: "OPTIDX", underlying: "" },
};

function deps(overrides = {}) {
  return {
    getInstrumentIndex: vi.fn(async () => INDEX),
    lookupInstrument: vi.fn(async (seg, id) => INDEX[`${seg}:${id}`] ?? null),
    resolveLotSize: vi.fn(async (seg, id) => {
      const i = INDEX[`${seg}:${id}`];
      if (!i) throw new Error(`Unknown instrument ${seg}:${id}`);
      return i.lotSize;
    }),
    calculateMargin: vi.fn(async (_creds, body) => ({
      totalMargin: body.transactionType === "SELL" ? 100000 : 5000,
      spanMargin: body.transactionType === "SELL" ? 80000 : 0,
      exposureMargin: body.transactionType === "SELL" ? 20000 : 0,
      availableBalance: 250000.5,
      variableMargin: 0,
    })),
    calculateMultiMargin: vi.fn(async () => ({ total_margin: "42000.00", span_margin: "30000.00", exposure_margin: "12000.00", hedge_benefit: "63000.00" })),
    ...overrides,
  };
}

const CREDS = { clientId: "FAKE01", accessToken: "fake.not-a-secret" };
const SELL = { securityId: "35001", exchangeSegment: "NSE_FNO", transactionType: "SELL", lots: 1, price: 120 };
const BUY = { securityId: "35002", exchangeSegment: "NSE_FNO", transactionType: "BUY", lots: 1, price: 60 };

const code = (fn) => {
  try {
    fn();
  } catch (e) {
    return e instanceof MarginCalcError ? `${e.statusCode}:${e.code}` : `other:${e.message}`;
  }
  return "ok";
};

describe("validateMarginRequest", () => {
  it("accepts securityId legs and contract legs, defaulting the product to MARGIN", () => {
    const legs = validateMarginRequest({ legs: [SELL, { symbol: "nifty", expiry: "2026-12-24", strike: 24200, optionType: "CE", transactionType: "BUY", quantity: 75, price: 60 }] });
    expect(legs[0]).toMatchObject({ securityId: "35001", exchangeSegment: "NSE_FNO", productType: "MARGIN", lots: 1, quantity: null });
    expect(legs[1]).toMatchObject({ contract: { symbol: "NIFTY", expiry: "2026-12-24", strike: 24200, optionType: "CE" }, exchangeSegment: "NSE_FNO", quantity: 75, lots: null });
  });

  it("refuses bad input with 422 before any broker call", () => {
    const cases = [
      null,
      { legs: [] },
      { legs: Array.from({ length: 21 }, () => SELL) },
      { legs: [{ ...SELL, transactionType: "HOLD" }] },
      { legs: [{ ...SELL, exchangeSegment: "IDX_I" }] },
      { legs: [{ ...SELL, securityId: "12a" }] },
      { legs: [{ ...SELL, lots: 0 }] },
      { legs: [{ ...SELL, lots: 1.5 }] },
      { legs: [{ ...SELL, lots: "3" }] },
      { legs: [{ ...SELL, quantity: 75 }] }, // both lots and quantity
      { legs: [{ ...SELL, price: -1 }] },
      { legs: [{ ...SELL, productType: "BO" }] },
      { productType: "MTF", legs: [SELL] },
      { legs: [{ symbol: "NIFTY", expiry: "24-12-2026", strike: 24000, optionType: "CE", transactionType: "SELL", lots: 1, price: 1 }] },
      { legs: [{ symbol: "NIFTY", expiry: "2026-12-24", strike: 0, optionType: "CE", transactionType: "SELL", lots: 1, price: 1 }] },
      { legs: [{ symbol: "NIFTY", expiry: "2026-12-24", strike: 24000, optionType: "XX", transactionType: "SELL", lots: 1, price: 1 }] },
    ];
    for (const body of cases) expect(code(() => validateMarginRequest(body)), JSON.stringify(body)?.slice(0, 80)).toBe("422:MARGIN_INPUT_INVALID");
  });
});

describe("contract lookup", () => {
  it("finds options and futures by their terms, on the right exchange", () => {
    expect(findContract(INDEX, { symbol: "NIFTY", expiry: "2026-12-24", strike: 24000, optionType: "CE" })?.securityId).toBe("35001");
    expect(findContract(INDEX, { symbol: "NIFTY", expiry: "2026-12-29", strike: 0, optionType: "FUT" })?.securityId).toBe("35100");
    expect(findContract(INDEX, { symbol: "SENSEX", expiry: "2026-12-24", strike: 80000, optionType: "PE" })?.securityId).toBe("900");
    expect(findContract(INDEX, { symbol: "NIFTY", expiry: "2026-12-24", strike: 24100, optionType: "CE" })).toBeNull();
    expect(segmentForSymbol("BANKEX")).toBe("BSE_FNO");
  });
});

describe("combineMargins", () => {
  it("reads the live /multi reply shape (exposure, hedgeBenefit 0) and measures the hedge saving", () => {
    const legs = [
      { total: 168186.2, span: 0, exposure: 0, available: 0.11 },
      { total: 845, span: 0, exposure: 0, available: 0.11 },
    ];
    // Shape Dhan returned on 18 Dec 2026 for a NIFTY call spread (client id removed).
    const live = { totalMargin: 46238.4, spanMargin: 11974.95, exposure: 33418.45, foMargin: 46238.4, hedgeBenefit: 0 };
    const out = combineMargins(legs, live, { asOf: 1 });
    expect(out.basis).toBe("basket");
    expect(out.total).toBe(46238.4);
    expect(out.span).toBe(11974.95);
    expect(out.exposure).toBe(33418.45);
    expect(out.hedgeBenefitAmount).toBe(122792.8);
  });

  const row = (over) => ({ securityId: "1", exchangeSegment: "NSE_FNO", tradingSymbol: "", transactionType: "SELL", quantity: 75, lotSize: 75, span: 80000, exposure: 20000, variable: 0, total: 100000, available: 250000, ...over });

  it("sums the legs and labels them 'per leg, no hedge benefit' without a basket answer", () => {
    const out = combineMargins([row(), row({ transactionType: "BUY", span: 0, exposure: 0, total: 5000 })], null, { asOf: 1, basketError: "Dhan API error [400]" });
    expect(out).toMatchObject({ source: "dhan", basis: "per-leg", label: PER_LEG_LABEL, hedgeBenefit: false, total: 105000, span: 80000, exposure: 20000, available: 250000, perLegTotal: 105000, basketError: "Dhan API error [400]" });
  });

  it("uses the basket total and its hedge benefit when Dhan answers /multi", () => {
    const out = combineMargins([row(), row({ total: 5000, span: 0, exposure: 0 })], { total_margin: "42000.5", span_margin: "30000", exposure_margin: "12000.5", hedge_benefit: "63000" });
    expect(out).toMatchObject({ basis: "basket", label: BASKET_LABEL, hedgeBenefit: true, hedgeBenefitAmount: 63000, total: 42000.5, span: 30000, exposure: 12000.5, perLegTotal: 105000 });
  });

  it("labels a single leg and keeps missing figures null, never 0", () => {
    const out = combineMargins([row({ span: null })], null);
    expect(out).toMatchObject({ basis: "single", label: SINGLE_LABEL, hedgeBenefit: false, span: null, total: 100000 });
  });
});

describe("createMarginCalculator", () => {
  it("resolves lot sizes from the master, builds Dhan's bodies and calls /multi for a basket", async () => {
    const d = deps();
    const calc = createMarginCalculator(d, { intervalMs: 0 });
    const out = await calc.calculate(CREDS, { legs: [SELL, { symbol: "NIFTY", expiry: "2026-12-24", strike: 24200, optionType: "CE", transactionType: "BUY", lots: 2, price: 60 }] });
    expect(d.calculateMargin).toHaveBeenCalledTimes(2);
    expect(d.calculateMargin.mock.calls[1][1]).toEqual({ dhanClientId: "FAKE01", exchangeSegment: "NSE_FNO", transactionType: "BUY", quantity: 150, productType: "MARGIN", securityId: "35002", price: 60 });
    expect(d.calculateMultiMargin.mock.calls[0][1]).toMatchObject({ includePosition: false, includeOrders: false });
    expect(d.calculateMultiMargin.mock.calls[0][1].scripList).toHaveLength(2);
    expect(d.calculateMultiMargin.mock.calls[0][1].dhanClientId).toBeTypeOf("string");
    expect(out).toMatchObject({ basis: "basket", hedgeBenefit: true, total: 42000, perLegTotal: 105000, available: 250000.5, cached: false });
    expect(out.perLeg.map((l) => l.quantity)).toEqual([75, 150]);
  });

  it("falls back to the per-leg sum when the basket call fails", async () => {
    const d = deps({ calculateMultiMargin: vi.fn(async () => { throw new Error("Dhan API error [404]: not found"); }) });
    const out = await createMarginCalculator(d, { intervalMs: 0 }).calculate(CREDS, { legs: [SELL, BUY] });
    expect(out).toMatchObject({ basis: "per-leg", label: PER_LEG_LABEL, hedgeBenefit: false, total: 105000 });
    expect(out.basketError).toContain("404");
  });

  it("refuses a quantity that is not a lot multiple, and unknown contracts, without calling Dhan", async () => {
    const d = deps();
    const calc = createMarginCalculator(d, { intervalMs: 0 });
    await expect(calc.calculate(CREDS, { legs: [{ ...SELL, lots: undefined, quantity: 50 }] })).rejects.toMatchObject({ statusCode: 422, code: "QTY_NOT_LOT_MULTIPLE" });
    await expect(calc.calculate(CREDS, { legs: [{ ...SELL, securityId: "99999" }] })).rejects.toMatchObject({ statusCode: 422, code: "LOT_SIZE_UNRESOLVED" });
    await expect(calc.calculate(CREDS, { legs: [{ symbol: "NIFTY", expiry: "2026-12-24", strike: 1, optionType: "CE", transactionType: "SELL", lots: 1, price: 1 }] })).rejects.toMatchObject({ code: "CONTRACT_NOT_FOUND" });
    expect(d.calculateMargin).not.toHaveBeenCalled();
  });

  it("caches by legs hash for 30 s per account, and coalesces identical requests in flight", async () => {
    let t = 1_000_000;
    const d = deps({ now: () => t });
    const calc = createMarginCalculator(d, { intervalMs: 0 });
    const [a, b] = await Promise.all([calc.calculate(CREDS, { legs: [SELL] }), calc.calculate(CREDS, { legs: [SELL] })]);
    expect(d.calculateMargin).toHaveBeenCalledTimes(1);
    expect([a.cached, b.cached].sort()).toEqual([false, true]);
    t += 29_000;
    expect((await calc.calculate(CREDS, { legs: [SELL] })).cached).toBe(true);
    // Another account never sees this account's cached answer (available balance is per account).
    await calc.calculate({ ...CREDS, clientId: "FAKE02" }, { legs: [SELL] });
    expect(d.calculateMargin).toHaveBeenCalledTimes(2);
    t += 2_000;
    expect((await calc.calculate(CREDS, { legs: [SELL] })).cached).toBe(false);
    expect(d.calculateMargin).toHaveBeenCalledTimes(3);
  });

  it("keys the cache on every leg field, never on the token", () => {
    const legs = validateMarginRequest({ legs: [SELL] });
    const k = marginCacheKey("FAKE01", legs);
    expect(k).toMatch(/^[0-9a-f]{64}$/);
    expect(marginCacheKey("FAKE01", validateMarginRequest({ legs: [{ ...SELL, price: 121 }] }))).not.toBe(k);
    expect(buildMarginRequest("C1", { exchangeSegment: "NSE_FNO", transactionType: "SELL", quantity: 75, productType: "MARGIN", securityId: "1", price: 0, triggerPrice: 5 })).toHaveProperty("triggerPrice", 5);
  });

  it("rate-limits Dhan calls through its queue", async () => {
    vi.useFakeTimers();
    try {
      const d = deps();
      const calc = createMarginCalculator(d, { intervalMs: 1000 });
      const p = calc.calculate(CREDS, { legs: [SELL, BUY] });
      await vi.advanceTimersByTimeAsync(0);
      expect(d.calculateMargin).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1000);
      expect(d.calculateMargin).toHaveBeenCalledTimes(2);
      expect(d.calculateMultiMargin).toHaveBeenCalledTimes(0);
      await vi.advanceTimersByTimeAsync(1000);
      await p;
      expect(d.calculateMultiMargin).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
