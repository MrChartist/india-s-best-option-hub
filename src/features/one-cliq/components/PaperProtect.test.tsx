import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { getExpiries } from "@/lib/options";
import { loadPaper } from "@/lib/paperTrading";
import { EMPTY_EXITS } from "@/components/order-ticket/exitDraft";
import type { FillResult, TerminalConfig } from "../types";
import { LIVE_TRAIL_REASON, PaperProtect } from "./PaperProtect";

vi.mock("../lib/fillModel", async (orig) => {
  const real = await orig<typeof import("../lib/fillModel")>();
  return { ...real, simulateFill: (): FillResult => ({ status: "FILLED", lots: 1, price: 100, slippage: 0, latencyMs: 0 }) };
});

const expiry = () => getExpiries("NIFTY", new Date(), 2)[1].date;
const config = (over: Partial<TerminalConfig> = {}): TerminalConfig => ({
  exchange: "NSE", segment: "OPTIONS", symbol: "NIFTY", expiry: expiry(), callStrike: 25000, putStrike: 25000, lots: 1,
  productType: "INTRADAY", orderVariant: "MARKET", protectionPct: 1, slEnabled: false, slValue: 0, slUnit: "PREMIUM",
  targetEnabled: false, targetValue: 0, targetUnit: "PREMIUM",
  paperExits: { ...EMPTY_EXITS, sl: "10", target: "20", trailOn: true, trail: "5" },
  ...over,
});
const quote = { ltp: 100, open: null, high: null, low: null, prevClose: null, change: null, changePercent: null, ageMs: 0, bid: 99.95, ask: 100.05 };

beforeEach(() => localStorage.clear());

describe("1Cliq Protect section", () => {
  it("live mode shows the trailing stop disabled as paper only, with the reason", () => {
    render(<PaperProtect config={config()} mode="LIVE" lotSize={65} onUpdate={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Protect/ }));
    const trail = screen.getByRole("switch", { name: "Trailing stop" });
    expect(trail).toBeDisabled();
    expect(trail).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText(`Paper only for now. ${LIVE_TRAIL_REASON}`)).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Move SL to cost" })).toBeDisabled();
    expect(screen.getByRole("switch", { name: "Time exit (IST)" })).toBeDisabled();
    // No absolute premium unit: 1Cliq measures exits from each fill.
    expect(screen.queryByRole("radio", { name: "premium price" })).toBeNull();
  });

  it("paper mode offers the trailing stop", () => {
    render(<PaperProtect config={config()} mode="PAPER" lotSize={65} onUpdate={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Protect/ }));
    expect(screen.getByRole("switch", { name: "Trailing stop" })).toBeEnabled();
  });
});

describe("1Cliq order path with exits", () => {
  it("a LIVE keypress is still refused and books nothing, exits or not", async () => {
    const { useQuickOrder } = await import("../hooks/useQuickOrder");
    const { result } = renderHook(() => useQuickOrder({ config: config(), mode: "LIVE", securityIdFor: () => "1", quoteFor: () => quote, spot: 25_000 }));
    await act(async () => {
      await result.current.execute("CE", "BUY");
    });
    expect(result.current.latestMessage).toMatchObject({ tone: "warning", text: expect.stringMatching(/Live one-click execution is not enabled in this build — the order was NOT sent/) });
    expect(loadPaper()).toBeNull();
  });

  it("a PAPER fill carries the Protect exits, measured from the fill price", async () => {
    const { useQuickOrder } = await import("../hooks/useQuickOrder");
    const { result } = renderHook(() => useQuickOrder({ config: config(), mode: "PAPER", securityIdFor: () => "1", quoteFor: () => quote, spot: 25_000 }));
    await act(async () => {
      await result.current.execute("CE", "SELL");
    });
    expect(result.current.latestMessage?.tone).toBe("success");
    // A short: the stop sits above the 100 fill, the target below.
    expect(loadPaper()?.positions[0]).toMatchObject({ netLots: -1, avgPrice: 100, sl: 110, target: 80, trail: { unit: "pts", amount: 5 } });
  });
});
