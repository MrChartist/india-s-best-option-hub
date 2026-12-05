import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import NiftySignals from "./NiftySignals";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

vi.mock("@/hooks/useMarketData", () => ({
  useLiveOptionChain: () => ({ data: undefined, isLoading: false, isFetching: false }),
  useAllIndices: () => ({ data: { vix: { value: 14.5 } }, isLoading: false }),
}));

describe("NiftySignals page", () => {
  it("renders Time Replay bar, per-condition switches, Backtest tab, and 11-condition CALL/PUT checklists", () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <TooltipProvider>
            <NiftySignals />
          </TooltipProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByRole("heading", { name: "NIFTY Option Signals" })).toBeInTheDocument();
    expect(screen.getByText(/Auto Strike Selection \(09:15 IST\)/)).toBeInTheDocument();
    expect(screen.getByText(/5-Strike Live Premium & OI Dashboard/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Play time replay/i })).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: /Replay time slider/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Backtest & Trade Log/i })).toBeInTheDocument();
    expect(screen.getAllByText(/Buy Conditions \(0\/11\)/)).toHaveLength(2);
    expect(screen.getAllByText(/Sell \/ Bearish Conditions/)).toHaveLength(2);

    // Toggle CE condition #1 off -> total drops from 11 to 10 on both cards
    const toggle1 = screen.getByRole("switch", { name: /CE Condition 1: Green candle/i });
    fireEvent.click(toggle1);
    expect(screen.getAllByText(/Buy Conditions \(0\/10\)/)).toHaveLength(2);
  });
});
