import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { formatDateIST, generateSampleChain, getExpiries, getLotSize } from "@/lib/options";
import { PAPER_KEY } from "@/lib/paperTrading";
import { encodeLegs } from "@/components/option-chain/basket";
import { installResizeObserver, renderPage } from "@/components/positions/testUtils";

const SPOT = 25_000;
const STRIKE = 25_500;
const exps = getExpiries("NIFTY", new Date(), 2).map((e) => e.date);
const chains = new Map<string, ReturnType<typeof chainData>>();

function chainData(symbol: string, expiry: string) {
  let { chain } = generateSampleChain({ symbol, spot: SPOT, expiry, seed: 3 });
  // The back expiry has no quote at the calendar strike, so that leg is rejected.
  if (expiry === exps[1]) chain = chain.filter((r) => r.strikePrice !== STRIKE);
  return { chain, spotPrice: SPOT, expiries: [], expiry, lotSize: getLotSize(symbol, expiry) ?? 1, stepSize: 50, maxPain: SPOT, totalCEOI: 0, totalPEOI: 0, isLive: true, afterHours: false, source: "nse" as const, cachedAt: null, asOf: Date.now(), stale: false };
}

vi.mock("@/hooks/useMarketData", () => ({
  useLiveOptionChain: (symbol: string, expiry?: string) => {
    const k = `${symbol}|${expiry}`;
    if (!chains.has(k)) chains.set(k, chainData(symbol, expiry ?? ""));
    return { data: chains.get(k), isLoading: false, isError: false };
  },
  useAllIndices: () => ({ data: { vix: { value: 13.5, change: 0, changePercent: 0, high: 14, low: 13 } }, isLoading: false }),
}));
vi.mock("@/lib/volatility/api", () => ({ fetchVixHistory: () => Promise.resolve({ data: [], source: "nse", asOf: Date.now(), stale: false }), cachedBhavPoints: () => [] }));

beforeAll(installResizeObserver);
beforeEach(() => localStorage.clear());

describe("Paper Trading basket partial failure", () => {
  it("keeps only the failed leg of a calendar staged, so the filled leg is not placed twice", async () => {
    const enc = encodeLegs([
      { symbol: "NIFTY", expiry: exps[0], strike: STRIKE, type: "CE", side: "BUY", lots: 1, premium: 100, iv: null },
      { symbol: "NIFTY", expiry: exps[1], strike: STRIKE, type: "CE", side: "BUY", lots: 1, premium: 150, iv: null },
    ]);
    const { default: Page } = await import("@/pages/PaperTrading");
    renderPage(<Page />, `/paper-trading?legs=${enc}`);
    fireEvent.click(await screen.findByRole("button", { name: "Place all at market" }));
    const dialog = await screen.findByRole("alertdialog");
    // The unpriced-leg note names the expiry, so the two calendar legs are distinguishable.
    expect(within(dialog).getByText(`No quote right now for NIFTY ${formatDateIST(exps[1])} ${STRIKE} CE. Those legs will be rejected.`)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/Max loss for this basket/), { target: { value: "9000" } });
    const confirm = within(dialog).getByRole("button", { name: /Place \d leg/ });
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);
    await waitFor(() => expect(JSON.parse(localStorage.getItem(PAPER_KEY) ?? "{}").positions?.length).toBe(1), { timeout: 4000 });
    expect(JSON.parse(localStorage.getItem(PAPER_KEY) ?? "{}").positions[0].expiry).toBe(exps[0]);

    fireEvent.click(await screen.findByRole("button", { name: "Place all at market" }));
    const d2 = await screen.findByRole("alertdialog");
    // Only the rejected back-month leg is still staged.
    expect(within(d2).getByRole("button", { name: /Place 0 legs/ })).toBeInTheDocument();
    expect(within(d2).getAllByText(/25,500 CE/)).toHaveLength(1);
  });
});
