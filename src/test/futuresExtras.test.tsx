import { beforeAll, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import Futures from "@/pages/Futures";
import { sampleScan } from "@/lib/futures/sampleExtras";
import { STATIC_FNO_STOCKS } from "@/lib/screener/universe";

vi.mock("@/lib/api/proxyClient", () => ({
  proxyGet: vi.fn(async () => ({
    data: null,
    meta: { source: "cache", asOf: Date.now(), stale: true, reason: "proxy-offline" },
  })),
  proxyFetchJSON: vi.fn(async () => null),
  shouldTryProxy: () => false,
}));

beforeAll(() => {
  class RO {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = RO;
});

function renderPage(url = "/futures") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <MemoryRouter initialEntries={[url]}>
          <Futures />
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

describe("Futures page: scanner, movers, carry, spreads, VWAP, lot and margin", () => {
  it("renders every new section in sample mode with a single Sample tag", async () => {
    renderPage("/futures?symbol=NIFTY");
    await waitFor(() => expect(screen.getAllByText(/^Sample data$/)).toHaveLength(1));
    expect(await screen.findByText("Build-up scanner")).toBeInTheDocument();
    expect(screen.getByText("Top movers by OI change")).toBeInTheDocument();
    expect(screen.getByText("Top movers by price change")).toBeInTheDocument();
    expect(await screen.findByText("Basis and cost of carry")).toBeInTheDocument();
    expect(screen.getByText("Lot size and margin")).toBeInTheDocument();
    expect(screen.getByText("Calendar spreads")).toBeInTheDocument();
    expect(screen.getByText("Intraday with VWAP")).toBeInTheDocument();
    expect(screen.getAllByText(/approx\./).length).toBeGreaterThan(0);

    // The sample scan generates ~200 stock histories in chunks; on a slow CI runner with coverage
    // instrumentation that takes longer than findBy's 1 s default.
    const table = await screen.findByRole("region", { name: "Build-up scanner table" }, { timeout: 10_000 });
    expect(within(table).getAllByRole("row").length).toBeGreaterThan(1);
    // Filtering to one build-up shows only that badge.
    const group = screen.getByRole("group", { name: "Filter by build-up" });
    fireEvent.click(within(group).getByRole("radio", { name: /Short build-up/ }));
    const rows = within(screen.getByRole("region", { name: "Build-up scanner table" })).getAllByRole("row").slice(1);
    for (const r of rows) expect(within(r).getByText(/Short build-up/)).toBeInTheDocument();
    // Still exactly one Sample tag on the page.
    expect(screen.getAllByText(/^Sample data$/)).toHaveLength(1);
  }, 20_000);

  it("sample scan of the whole static F&O list is quick", () => {
    const t0 = performance.now();
    const rows = sampleScan("2026-10-16", STATIC_FNO_STOCKS);
    expect(rows.length).toBe(STATIC_FNO_STOCKS.length);
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});
