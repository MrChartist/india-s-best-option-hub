import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DhanProxyError } from "@/lib/dhanProxyClient";
import { marginFundsRequired, type BrokerMarginQuote } from "@/lib/options";
import { BROKER_MARGIN_DEBOUNCE_MS, resetBrokerMarginCache } from "@/hooks/useBrokerMargin";
import { StatsPanel } from "./StatsPanel";
import { analyseStrategy } from "./strategyAnalysis";
import type { BuilderLeg } from "./strategyState";

const fetchDhanMargin = vi.fn();
vi.mock("@/lib/dhanProxyClient", async (orig) => ({ ...(await orig<typeof import("@/lib/dhanProxyClient")>()), fetchDhanMargin: (...a: unknown[]) => fetchDhanMargin(...a) }));

const NOW = new Date("2026-12-17T05:00:00Z");
const legs: BuilderLeg[] = [
  { id: "a", enabled: true, symbol: "NIFTY", type: "CE", side: "SELL", strike: 25000, expiry: "2026-12-24", lots: 1, lotSize: 65, premium: 120, iv: 0.13 },
  { id: "b", enabled: true, symbol: "NIFTY", type: "CE", side: "BUY", strike: 25200, expiry: "2026-12-24", lots: 1, lotSize: 65, premium: 60, iv: 0.13 },
];
const a = analyseStrategy({ legs, spot: 25000, now: NOW, r: 0.065, q: 0, atmIv: 0.13, smile: () => 0.13, roundTrip: true });
const est = marginFundsRequired(a.margin);

const quote = (total: number): BrokerMarginQuote => ({
  source: "dhan", basis: "basket", label: "basket, with hedge benefit", span: null, exposure: null, total, available: null,
  hedgeBenefit: true, hedgeBenefitAmount: null, perLeg: [], perLegTotal: null, asOf: 1,
});

const renderPanel = () =>
  render(
    <MemoryRouter>
      <TooltipProvider>
        <StatsPanel a={a} p50={0.5} spot={25000} roundTrip />
      </TooltipProvider>
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.useFakeTimers();
  resetBrokerMarginCache();
  fetchDhanMargin.mockReset();
});
afterEach(() => vi.useRealTimers());

describe("StatsPanel margin row", () => {
  it("shows only the estimate, badged 'estimate', without Dhan credentials", async () => {
    fetchDhanMargin.mockRejectedValue(new DhanProxyError("no keys", 401, "NO_CREDENTIALS"));
    renderPanel();
    await act(async () => void (await vi.advanceTimersByTimeAsync(BROKER_MARGIN_DEBOUNCE_MS)));
    expect(screen.getByText("estimate")).toBeInTheDocument();
    expect(screen.queryByTestId("broker-margin")).toBeNull();
    expect(screen.queryByText(/Margin \(Dhan\)/)).toBeNull();
  });

  it("shows Dhan's margin after the debounce, with a 'differs by' hint over 10%", async () => {
    fetchDhanMargin.mockResolvedValue(quote(Math.round(est * 2)));
    renderPanel();
    expect(fetchDhanMargin).not.toHaveBeenCalled();
    await act(async () => void (await vi.advanceTimersByTimeAsync(BROKER_MARGIN_DEBOUNCE_MS)));
    expect(fetchDhanMargin).toHaveBeenCalledTimes(1);
    const line = screen.getByTestId("broker-margin");
    expect(line.textContent).toMatch(/Margin \(Dhan\)/);
    expect(line.textContent).toMatch(/basket, with hedge benefit/);
    expect(line.textContent).toMatch(/differs by 50%/);
  });

  it("drops the hint when Dhan and the estimate agree within 10%", async () => {
    fetchDhanMargin.mockResolvedValue(quote(Math.round(est * 1.05)));
    renderPanel();
    await act(async () => void (await vi.advanceTimersByTimeAsync(BROKER_MARGIN_DEBOUNCE_MS)));
    expect(screen.getByTestId("broker-margin").textContent).not.toMatch(/differs/);
  });
});
