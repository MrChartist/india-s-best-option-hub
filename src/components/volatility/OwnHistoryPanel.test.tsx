import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { OwnHistoryPanel } from "./OwnHistoryPanel";
import type { OwnHistoryFetch, OwnIvRow } from "@/lib/volatility/ownHistory";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as unknown as { ResizeObserver: typeof ResizeObserverStub }).ResizeObserver ??= ResizeObserverStub;

function rows(n: number): OwnIvRow[] {
  const start = Date.parse("2026-01-05T00:00:00Z");
  return Array.from({ length: n }, (_, i) => {
    const date = new Date(start + i * 86400000).toISOString().slice(0, 10);
    return {
      v: 1,
      date,
      symbol: "NIFTY",
      ts: start + i * 86400000,
      spot: 20000,
      source: "chain",
      expiries: { near: { expiry: "2026-12-29", dte: 5 }, next: null, monthly: null },
      atm: { near: 12 + (i % 5) / 10, next: 13, monthly: 13.5 },
      iv30: 13 + (i % 7) / 10,
      skewExpiry: "2026-12-29",
      skewDte: 25,
      iv25c: 12,
      iv25p: 15,
      rr25: -3 + (i % 4) / 10,
      bf25: 0.4,
      moneyness: {},
      pcr: 1.1,
      maxPain: 20000,
      pcrExpiry: "2026-12-29",
    };
  });
}
const fetched = (n: number, gaps: string[] = []): OwnHistoryFetch => ({
  data: { symbol: "NIFTY", days: 730, from: "", to: "", count: n, minDaysForRank: 60, ready: n >= 60, since: n ? "2026-01-05" : null, holidaysKnown: true, gaps, rows: rows(n) },
  notPorted: false,
});

const renderPanel = (own: OwnHistoryFetch | null, isLoading = false) =>
  render(
    <TooltipProvider>
      <OwnHistoryPanel symbol="NIFTY" own={own} isLoading={isLoading} bars={[]} barsLoading={false} />
    </TooltipProvider>,
  );

describe("OwnHistoryPanel", () => {
  it("shows the collecting state while history is short", () => {
    renderPanel(fetched(12, ["2026-01-08"]));
    expect(screen.getAllByText("Collecting history · 12 of 60 days").length).toBeGreaterThan(0);
    expect(screen.getByRole("progressbar", { name: "Collecting history · 12 of 60 days" })).toBeInTheDocument();
    expect(screen.getByText(/1 missing trading day/)).toBeInTheDocument();
    expect(screen.getByText(/percentile band appears at 60 days/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Skew history" })).toBeInTheDocument();
    expect(screen.queryByText(/^Own history ·/)).not.toBeInTheDocument();
  });

  it("shows the ready state with the own-history label and the percentile band", () => {
    renderPanel(fetched(75));
    expect(screen.getByText("Own history · 75 days")).toBeInTheDocument();
    expect(screen.queryByText(/Collecting history/)).not.toBeInTheDocument();
    expect(screen.getByText(/10th–90th percentile of the risk reversal over 75 days/)).toBeInTheDocument();
    for (const name of ["Skew history", "IV term structure over time", "IV vs realised"]) expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Skew history for NIFTY/ })).toBeInTheDocument();
  });

  it("explains an empty history, the native proxy and an offline proxy", () => {
    const { unmount } = renderPanel(fetched(0));
    expect(screen.getByText("No own history for NIFTY yet")).toBeInTheDocument();
    expect(screen.getByText("Collecting history · 0 of 60 days")).toBeInTheDocument();
    unmount();
    const b = renderPanel({ data: null, notPorted: true, reason: "not ported" });
    expect(screen.getByText("Own IV history needs the Node proxy")).toBeInTheDocument();
    b.unmount();
    renderPanel(null);
    expect(screen.getByText("Own IV history is unavailable")).toBeInTheDocument();
  });
});
