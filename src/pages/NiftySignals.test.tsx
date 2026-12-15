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

if (typeof HTMLElement !== "undefined" && !HTMLElement.prototype.scrollIntoView) {
  HTMLElement.prototype.scrollIntoView = vi.fn();
}

vi.mock("@/hooks/useMarketData", () => ({
  useLiveOptionChain: () => ({ data: undefined, isLoading: false, isFetching: false }),
  useAllIndices: () => ({ data: { vix: { value: 14.5 } }, isLoading: false }),
}));

describe("NiftySignals page", () => {
  it("renders Time Replay bar, per-condition switches, Backtest tab, and 11-condition CALL/PUT checklists", async () => {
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
    expect(screen.getByText(/Algo Order API/)).toBeInTheDocument();
    expect(screen.getByText(/Order API: Disabled/)).toBeInTheDocument();
    expect(screen.getByText(/Signal & Indicators Graph/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Play time replay/i })).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: /Replay time slider/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Backtest & Trade Log/i })).toBeInTheDocument();
    expect(screen.getAllByText(/Buy Conditions \(0\/11\)/)).toHaveLength(2);
    expect(screen.getAllByText(/Sell \/ Bearish Conditions/)).toHaveLength(2);

    // Toggle CE condition #1 off -> total drops from 11 to 10 on both cards
    const toggle1 = screen.getByRole("switch", { name: /CE Condition 1: Green candle/i });
    fireEvent.click(toggle1);
    expect(screen.getAllByText(/Buy Conditions \(0\/10\)/)).toHaveLength(2);

    // Switch timeframe between 5m, 3m, and 1m while preserving 09:15-09:20 5m base note
    const tf5 = screen.getByRole("button", { name: "5m" });
    const tf3 = screen.getByRole("button", { name: "3m" });
    const tf1 = screen.getByRole("button", { name: "1m" });
    expect(tf5).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/5-minute CALL & PUT scanner/i)).toBeInTheDocument();
    expect(screen.getByText(/09:15–09:20 5m Base/i)).toBeInTheDocument();

    fireEvent.click(tf1);
    expect(tf1).toHaveAttribute("aria-pressed", "true");
    expect(tf5).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText(/1-minute CALL & PUT scanner/i)).toBeInTheDocument();
    expect(screen.getByText(/1m Basket/i)).toBeInTheDocument();

    fireEvent.click(tf3);
    expect(tf3).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/3-minute CALL & PUT scanner/i)).toBeInTheDocument();

    // Toggle Option Buy vs Option Sell logic
    const buyLogicBtn = screen.getByRole("button", { name: "Option Buy" });
    const sellLogicBtn = screen.getByRole("button", { name: "Option Sell" });
    expect(buyLogicBtn).toHaveAttribute("aria-pressed", "true");
    expect(sellLogicBtn).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(sellLogicBtn);
    expect(sellLogicBtn).toHaveAttribute("aria-pressed", "true");
    expect(buyLogicBtn).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText(/Option Sell scanner/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Stage SELL .*PE in Paper/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Stage SELL .*CE in Paper/i })).toBeInTheDocument();

    fireEvent.click(buyLogicBtn);
    expect(buyLogicBtn).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/3-minute CALL & PUT scanner/i)).toBeInTheDocument();

    // Enable & Disable Algo Order API call + execute a Paper Test API call
    const algoSwitch = screen.getByRole("switch", { name: /Enable Algo Order API/i });
    expect(algoSwitch).toHaveAttribute("aria-checked", "false");
    fireEvent.click(algoSwitch);
    expect(algoSwitch).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText(/Order API: ON \(Paper\)/i)).toBeInTheDocument();

    // Headless Server Runner button renders in Algo Order API panel
    expect(screen.getByRole("button", { name: /Start Headless Server Runner/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Test API/i }));
    expect(await screen.findByText(/Order API Execution Log \(1\)/i)).toBeInTheDocument();

    // Open Order API Channel selector and verify Dhan, Upstox, and Zerodha options exist
    const channelSelect = screen.getByRole("combobox", { name: /Order API Channel/i });
    fireEvent.keyDown(channelSelect, { key: "ArrowDown" });
    expect(await screen.findByRole("option", { name: /Dhan Connection/i })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Upstox Connection/i })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Zerodha Trade API/i })).toBeInTheDocument();
    fireEvent.keyDown(channelSelect, { key: "Escape" });

    fireEvent.click(algoSwitch);
    expect(algoSwitch).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText(/Order API: Disabled/i)).toBeInTheDocument();

    // Toggle Extend Target ON/OFF in 5-Strike dashboard header
    const extendToggle = screen.getByRole("switch", { name: /Enable Extend Target/i });
    expect(extendToggle).toHaveAttribute("aria-checked", "false");
    fireEvent.click(extendToggle);
    expect(extendToggle).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText(/Watching OI|OI < -2 Active/i)).toBeInTheDocument();
    fireEvent.click(extendToggle);
    expect(extendToggle).toHaveAttribute("aria-checked", "false");
  });
});
