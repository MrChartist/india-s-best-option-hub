import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { generateSampleChain, getExpiries } from "@/lib/options";
import { installResizeObserver } from "@/components/positions/testUtils";

const SPOT = 25_000;
const exps = getExpiries("NIFTY", new Date(), 6).map((e) => e.date);
const chains = new Map(exps.map((e) => [e, generateSampleChain({ symbol: "NIFTY", spot: SPOT, expiry: e, seed: 1 }).chain]));
const chainFor = (expiry: string) => chains.get(expiry) ?? [];
const feeds = {
  nse: { data: { spot: SPOT, expiries: exps.map((e) => ({ expiry: e, chain: chainFor(e) })), source: "nse", asOf: 1, stale: false }, isSuccess: true, isLoading: false },
  sample: { data: { spot: SPOT, expiries: [], source: "sample", asOf: 1, stale: false }, isSuccess: true, isLoading: false },
};
const expiryOptions = exps.map((e) => ({ value: e, label: e, daysToExpiry: 0 }));
const multi: { source: keyof typeof feeds } = { source: "nse" };

vi.mock("@/hooks/useMarketData", () => ({ useChainMulti: () => feeds[multi.source] }));
vi.mock("@/lib/marketApi", () => ({
  fetchLiveOptionChain: (_symbol: string, expiry: string) => Promise.resolve({ chain: chainFor(expiry), spotPrice: SPOT, expiry, source: "nse", asOf: 1, stale: false }),
}));
const calls = { n: 0 };
vi.mock("./chainModel", async (orig) => {
  const m = await orig<typeof import("./chainModel")>();
  return { ...m, buildChainModel: (...a: Parameters<typeof m.buildChainModel>) => (calls.n++, m.buildChainModel(...a)) };
});

beforeAll(() => {
  installResizeObserver();
  Element.prototype.scrollTo = () => {};
});
beforeEach(() => {
  calls.n = 0;
  multi.source = "nse";
});

async function renderView() {
  const { ByStrikeView } = await import("./ByStrikeView");
  const qc = new QueryClient();
  const el = () => (
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <ByStrikeView symbol="NIFTY" expiries={expiryOptions} strikes={[24900, 25000, 25100]} atmStrike={25000} selectedStrike={null} onSelectStrike={() => {}} mainSource="nse" fallbackLotSize={65} />
      </TooltipProvider>
    </QueryClientProvider>
  );
  const r = render(el());
  return { ...r, rerenderSame: () => r.rerender(el()) };
}

describe("ByStrikeView", () => {
  it("does not rebuild every expiry's chain model on unrelated re-renders", async () => {
    const { rerenderSame } = await renderView();
    expect(screen.getByText(/across 6 expiries/)).toBeInTheDocument();
    const initial = calls.n;
    expect(initial).toBe(6);
    for (let i = 0; i < 5; i++) rerenderSame();
    expect(calls.n).toBe(initial);
  });

  it("still switches to the per-expiry fallback when the multi feed is sample data", async () => {
    multi.source = "sample";
    const { rerenderSame } = await renderView();
    expect(await screen.findByText(/across 6 expiries/)).toBeInTheDocument();
    expect(screen.queryByText(/Sample data: the multi-expiry feed is unavailable/)).not.toBeInTheDocument();
    const settled = calls.n;
    rerenderSame();
    expect(calls.n).toBe(settled);
  });
});
