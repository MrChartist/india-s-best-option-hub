import { describe, expect, it } from "vitest";
import { ORDERS_POLL_FAST_MS, ORDERS_POLL_SLOW_MS, ordersPollInterval } from "./useOrdersPollInterval";

describe("ordersPollInterval", () => {
  it("polls every 5 s while an order is working and the market is open", () => {
    expect(ordersPollInterval({ statuses: ["TRADED", "PENDING"], session: "open", hidden: false })).toBe(ORDERS_POLL_FAST_MS);
    expect(ordersPollInterval({ statuses: ["TRANSIT"], session: "open", hidden: false })).toBe(5_000);
    expect(ordersPollInterval({ statuses: ["PART_TRADED"], session: "pre-open", hidden: false })).toBe(5_000);
  });

  it("polls every 60 s with no working order", () => {
    expect(ordersPollInterval({ statuses: ["TRADED", "CANCELLED", undefined], session: "open", hidden: false })).toBe(ORDERS_POLL_SLOW_MS);
    expect(ordersPollInterval({ statuses: [], session: "open", hidden: false })).toBe(60_000);
  });

  it("polls every 60 s outside the session even with a working order", () => {
    for (const session of ["closed", "closing", "holiday", "weekend"] as const) {
      expect(ordersPollInterval({ statuses: ["PENDING"], session, hidden: false })).toBe(60_000);
    }
  });

  it("does not poll while the tab is hidden", () => {
    expect(ordersPollInterval({ statuses: ["PENDING"], session: "open", hidden: true })).toBe(false);
    expect(ordersPollInterval({ statuses: [], session: "closed", hidden: true })).toBe(false);
  });
});
