import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { DhanProxyError } from "@/lib/dhanProxyClient";
import type { BrokerMarginQuote } from "@/lib/options";
import { BROKER_MARGIN_DEBOUNCE_MS, resetBrokerMarginCache } from "@/hooks/useBrokerMargin";
import type { RankedCandidate } from "@/lib/optimizer";
import { useOptimizerBrokerMargin } from "./useOptimizerBrokerMargin";

const fetchDhanMargin = vi.fn();
vi.mock("@/lib/dhanProxyClient", async (orig) => ({ ...(await orig<typeof import("@/lib/dhanProxyClient")>()), fetchDhanMargin: (...a: unknown[]) => fetchDhanMargin(...a) }));

const cand = (i: number) =>
  ({
    id: `c${i}`,
    lots: 1,
    lotSize: 65,
    rank: i + 1,
    legs: [{ type: "CE", side: "SELL", strike: 25000 + i * 50, expiry: "2026-12-24", ratio: 1, premium: 100, iv: 0.13, oi: 1, spreadPct: 0, noQuote: false }],
  }) as unknown as RankedCandidate;

const quote = (total: number): BrokerMarginQuote => ({
  source: "dhan", basis: "single", label: "single leg", span: null, exposure: null, total, available: null,
  hedgeBenefit: false, hedgeBenefitAmount: null, perLeg: [], perLegTotal: null, asOf: 1,
});

beforeEach(() => {
  vi.useFakeTimers();
  resetBrokerMarginCache();
  fetchDhanMargin.mockReset();
});
afterEach(() => vi.useRealTimers());

describe("useOptimizerBrokerMargin", () => {
  it("asks Dhan for the top 10 only, after the debounce, and reports how many it priced", async () => {
    fetchDhanMargin.mockImplementation(async (req: { legs: Array<{ strike: number }> }) => {
      if (req.legs[0].strike === 25000 + 3 * 50) throw new DhanProxyError("Dhan API error [400]", 502, "UPSTREAM_ERROR");
      return quote(req.legs[0].strike);
    });
    const top = Array.from({ length: 12 }, (_, i) => cand(i));
    const { result } = renderHook(() => useOptimizerBrokerMargin(top, "NIFTY"));
    expect(result.current.status).toBe("pending");
    await act(async () => void (await vi.advanceTimersByTimeAsync(BROKER_MARGIN_DEBOUNCE_MS)));
    expect(fetchDhanMargin).toHaveBeenCalledTimes(10);
    expect(result.current).toMatchObject({ status: "done", asked: 10, priced: 9 });
    expect(result.current.quotes.c0.total).toBe(25000);
    expect(result.current.quotes.c3).toBeUndefined();
    expect(result.current.quotes.c10).toBeUndefined();
  });

  it("keeps the estimate ranking without credentials", async () => {
    fetchDhanMargin.mockRejectedValue(new DhanProxyError("no keys", 401, "NO_CREDENTIALS"));
    const { result } = renderHook(() => useOptimizerBrokerMargin([cand(0), cand(1)], "NIFTY"));
    await act(async () => void (await vi.advanceTimersByTimeAsync(BROKER_MARGIN_DEBOUNCE_MS)));
    expect(result.current).toMatchObject({ status: "no-credentials", quotes: {} });
  });

  it("does nothing when disabled (sample chain or a run in progress)", () => {
    const { result } = renderHook(() => useOptimizerBrokerMargin([cand(0)], "NIFTY", false));
    expect(result.current.status).toBe("idle");
    expect(fetchDhanMargin).not.toHaveBeenCalled();
  });
});
