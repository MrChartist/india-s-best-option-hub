import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { DhanProxyError } from "@/lib/dhanProxyClient";
import type { BrokerMarginQuote, Leg } from "@/lib/options";
import { BROKER_MARGIN_DEBOUNCE_MS, resetBrokerMarginCache, useBrokerMargin } from "./useBrokerMargin";
import { BROKER_POLL_MS, brokerPollInterval } from "./useBrokerPortfolio";

const fetchDhanMargin = vi.fn();
vi.mock("@/lib/dhanProxyClient", async (orig) => ({ ...(await orig<typeof import("@/lib/dhanProxyClient")>()), fetchDhanMargin: (...a: unknown[]) => fetchDhanMargin(...a) }));

const QUOTE: BrokerMarginQuote = {
  source: "dhan", basis: "basket", label: "basket, with hedge benefit", span: 30000, exposure: 12000, total: 42000, available: 250000,
  hedgeBenefit: true, hedgeBenefitAmount: 60000, perLeg: [], perLegTotal: 102000, asOf: 1,
};
const leg = (over: Partial<Leg> = {}): Leg => ({ symbol: "NIFTY", type: "CE", side: "SELL", strike: 25000, expiry: "2026-12-24", lots: 1, lotSize: 65, premium: 100, ...over });

beforeEach(() => {
  vi.useFakeTimers();
  resetBrokerMarginCache();
  fetchDhanMargin.mockReset();
});
afterEach(() => vi.useRealTimers());

describe("useBrokerMargin", () => {
  it("waits 1.5 s after the legs settle and sends one request for the last set", async () => {
    fetchDhanMargin.mockResolvedValue(QUOTE);
    const { result, rerender } = renderHook(({ legs }) => useBrokerMargin(legs), { initialProps: { legs: [leg()] } });
    expect(result.current.status).toBe("pending");
    await act(async () => void vi.advanceTimersByTime(1000));
    rerender({ legs: [leg({ strike: 25100 })] });
    await act(async () => void vi.advanceTimersByTime(1000));
    rerender({ legs: [leg({ strike: 25200 })] });
    await act(async () => void vi.advanceTimersByTime(BROKER_MARGIN_DEBOUNCE_MS - 1));
    expect(fetchDhanMargin).not.toHaveBeenCalled();
    await act(async () => void (await vi.advanceTimersByTimeAsync(1)));
    expect(fetchDhanMargin).toHaveBeenCalledTimes(1);
    expect(fetchDhanMargin.mock.calls[0][0].legs[0].strike).toBe(25200);
    expect(result.current).toMatchObject({ status: "ok", quote: { total: 42000 } });

    // The same legs again come from the client cache, with no new request.
    rerender({ legs: [leg({ strike: 25200 })] });
    expect(result.current.status).toBe("ok");
    expect(fetchDhanMargin).toHaveBeenCalledTimes(1);
  });

  it("falls back to the estimate without credentials and stops asking", async () => {
    fetchDhanMargin.mockRejectedValue(new DhanProxyError("Dhan credentials not configured", 401, "NO_CREDENTIALS"));
    const { result, rerender } = renderHook(({ legs }) => useBrokerMargin(legs), { initialProps: { legs: [leg()] } });
    await act(async () => void (await vi.advanceTimersByTimeAsync(BROKER_MARGIN_DEBOUNCE_MS)));
    expect(result.current).toMatchObject({ status: "no-credentials", quote: null });
    rerender({ legs: [leg({ strike: 25300 })] });
    await act(async () => void (await vi.advanceTimersByTimeAsync(BROKER_MARGIN_DEBOUNCE_MS * 2)));
    expect(result.current.status).toBe("no-credentials");
    expect(fetchDhanMargin).toHaveBeenCalledTimes(1);
  });

  it("stays idle for legs it cannot price exactly", () => {
    const { result } = renderHook(() => useBrokerMargin([leg({ lots: 0.5 })]));
    expect(result.current.status).toBe("idle");
  });
});

describe("brokerPollInterval", () => {
  it("polls every 15 s in session with the tab visible, never otherwise", () => {
    expect(brokerPollInterval({ session: "open", hidden: false, noCredentials: false })).toBe(BROKER_POLL_MS);
    expect(brokerPollInterval({ session: "pre-open", hidden: false, noCredentials: false })).toBe(15_000);
    expect(brokerPollInterval({ session: "open", hidden: true, noCredentials: false })).toBe(false);
    expect(brokerPollInterval({ session: "closed", hidden: false, noCredentials: false })).toBe(false);
    expect(brokerPollInterval({ session: "open", hidden: false, noCredentials: true })).toBe(false);
  });
});
