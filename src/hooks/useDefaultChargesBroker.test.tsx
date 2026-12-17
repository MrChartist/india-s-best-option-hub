import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import * as brokerConfig from "@/lib/brokerConfig";
import { CHARGES_BROKER_KEY, resolveDefaultChargesBroker, useDefaultChargesBroker } from "./useDefaultChargesBroker";

const activeBroker = (brokerId: string) => ({ brokerId, values: {}, isActive: true }) as unknown as brokerConfig.BrokerCredentials;

describe("resolveDefaultChargesBroker", () => {
  it("uses the Broker Settings broker when it has a charges preset", () => {
    expect(resolveDefaultChargesBroker("dhan", "fyers")).toBe("dhan");
    expect(resolveDefaultChargesBroker("angelone", null)).toBe("angel");
  });

  it("falls back to the last picked broker when the settings broker has no preset", () => {
    expect(resolveDefaultChargesBroker("kotakneo", "upstox")).toBe("upstox");
    expect(resolveDefaultChargesBroker(null, "custom")).toBe("custom");
  });

  it("falls back to Zerodha when neither is usable", () => {
    expect(resolveDefaultChargesBroker(null, null)).toBe("zerodha");
    expect(resolveDefaultChargesBroker("kotakneo", "nonsense")).toBe("zerodha");
  });
});

describe("useDefaultChargesBroker", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("starts from the Broker Settings broker", () => {
    vi.spyOn(brokerConfig, "getActiveBroker").mockReturnValue(activeBroker("dhan"));
    const { result } = renderHook(() => useDefaultChargesBroker());
    expect(result.current[0]).toBe("dhan");
  });

  it("starts from the stored choice without a usable settings broker, and stores a new pick", () => {
    vi.spyOn(brokerConfig, "getActiveBroker").mockReturnValue(null);
    window.localStorage.setItem(CHARGES_BROKER_KEY, "fyers");
    const { result } = renderHook(() => useDefaultChargesBroker());
    expect(result.current[0]).toBe("fyers");
    act(() => result.current[1]("upstox"));
    expect(result.current[0]).toBe("upstox");
    expect(window.localStorage.getItem(CHARGES_BROKER_KEY)).toBe("upstox");
  });

  it("defaults to Zerodha with nothing configured", () => {
    vi.spyOn(brokerConfig, "getActiveBroker").mockReturnValue(null);
    const { result } = renderHook(() => useDefaultChargesBroker());
    expect(result.current[0]).toBe("zerodha");
  });
});
