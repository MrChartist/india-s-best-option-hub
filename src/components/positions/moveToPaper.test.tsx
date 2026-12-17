import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { getExpiries } from "@/lib/options";
import { PAPER_KEY, createPaperState, importedOrderId, loadPaper, revertImportedFills, savePaper } from "@/lib/paperTrading";
import { createPosition, getPositions, savePositions, type TrackedPosition } from "@/lib/positionStore";
import { moveToPaper, planMoveToPaper, undoMoveToPaper } from "./moveToPaper";
import { installResizeObserver, renderPage } from "./testUtils";

const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock("sonner", async (orig) => {
  const real = await orig<typeof import("sonner")>();
  const toast = Object.assign((...a: unknown[]) => (real.toast as unknown as (...x: unknown[]) => unknown)(...a), real.toast, {
    success: (...a: unknown[]) => toastSuccess(...a),
    error: (...a: unknown[]) => toastError(...a),
  });
  return { ...real, toast };
});

const feeds = new Map<string, unknown>();
vi.mock("@/hooks/useMarketData", () => ({
  useLiveOptionChain: (symbol: string, expiry?: string) => {
    const k = `${symbol}|${expiry}`;
    if (!feeds.has(k)) {
      feeds.set(k, {
        data: { chain: [], spotPrice: 25_000, expiries: [], expiry, lotSize: 1, stepSize: 50, maxPain: 0, totalCEOI: 0, totalPEOI: 0, isLive: false, afterHours: false, source: "sample", cachedAt: null, asOf: Date.now(), stale: true },
        isLoading: false,
        isError: false,
      });
    }
    return feeds.get(k);
  },
}));
vi.mock("@/lib/volatility/api", () => ({ fetchDailyBars: () => Promise.reject(new Error("offline")) }));

beforeAll(installResizeObserver);
beforeEach(() => {
  localStorage.clear();
  toastSuccess.mockReset();
  toastError.mockReset();
});
afterEach(() => vi.restoreAllMocks());

const expiry = () => getExpiries("NIFTY", new Date(), 2)[1].date;

function rows(): TrackedPosition[] {
  const exp = expiry();
  return [
    createPosition({ id: "a", symbol: "NIFTY", type: "CE", action: "BUY", strike: 25000, entryPrice: 100, expiry: exp, lots: 2 }),
    createPosition({ id: "b", symbol: "NIFTY", type: "PE", action: "SELL", strike: 24500, entryPrice: 80, expiry: exp, lots: 1 }),
    createPosition({ id: "c", symbol: "NIFTY", type: "CE", action: "BUY", strike: 26000, entryPrice: 10, expiry: "", lots: 1 }),
  ];
}

/** Make writes to the paper account fail, as a full or blocked browser storage would. */
function failPaperWrites() {
  const real = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k: string, v: string) {
    if (k === PAPER_KEY) throw new Error("QuotaExceededError");
    return real.call(this, k, v);
  });
}

describe("moveToPaper", () => {
  it("books the rows at entry price with the manual-import tag and removes them from Tracked", () => {
    savePositions(rows());
    const before = createPaperState().cash;
    const res = moveToPaper(getPositions());
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.moved.map((p) => p.id).sort()).toEqual(["a", "b"]);
    const paper = loadPaper()!;
    expect(paper.positions).toHaveLength(2);
    expect(paper.positions.find((p) => p.strike === 25000)?.avgPrice).toBe(100);
    const order = paper.orders.find((o) => o.id === importedOrderId("a"))!;
    expect(order.importedFrom).toBe("manual-import");
    expect(order.charges).toBeGreaterThan(0);
    expect(paper.trades.every((t) => t.importedFrom === "manual-import")).toBe(true);
    const lotA = rows()[0].lotSize;
    const lotB = rows()[1].lotSize;
    const charges = paper.orders.reduce((a, o) => a + (o.charges ?? 0), 0);
    expect(paper.cash).toBeCloseTo(before - 2 * lotA * 100 + lotB * 80 - charges, 2);
    // The unbookable row stays, with its reason.
    expect(getPositions().map((p) => p.id)).toEqual(["c"]);
    expect(res.blocked).toEqual([{ position: expect.objectContaining({ id: "c" }), reason: "No valid expiry date" }]);
  });

  it("keeps the rows when the paper write fails", () => {
    savePositions(rows());
    failPaperWrites();
    const res = moveToPaper(getPositions());
    expect(res.ok).toBe(false);
    expect(getPositions().map((p) => p.id)).toEqual(["a", "b", "c"]);
    expect(loadPaper()).toBeNull();
  });

  it("moving the same row twice does not book it twice", () => {
    savePositions(rows());
    const row = getPositions()[0];
    expect(moveToPaper([row]).ok).toBe(true);
    // An earlier move that booked but did not remove the row: the retry only removes it.
    savePositions([row, ...getPositions()]);
    const res = moveToPaper([row]);
    expect(res.ok).toBe(true);
    const paper = loadPaper()!;
    expect(paper.orders.filter((o) => o.id === importedOrderId("a"))).toHaveLength(1);
    expect(paper.positions.find((p) => p.strike === 25000)?.netLots).toBe(2);
    expect(getPositions().some((p) => p.id === "a")).toBe(false);
  });

  it("undo restores the rows and removes the booked orders", () => {
    const existing = createPaperState();
    savePaper(existing);
    savePositions(rows());
    const res = moveToPaper(getPositions());
    if (!res.ok) throw new Error(res.reason);
    const u = undoMoveToPaper(res.undo);
    expect(u).toEqual({ ok: true, restored: 2 });
    expect(getPositions().map((p) => p.id).sort()).toEqual(["a", "b", "c"]);
    const paper = loadPaper()!;
    expect(paper.orders).toHaveLength(0);
    expect(paper.trades).toHaveLength(0);
    expect(paper.positions).toHaveLength(0);
    expect(paper.ledger).toEqual(existing.ledger);
    expect(paper.cash).toBe(existing.cash);
  });

  it("revert refuses when a moved position was reduced since", () => {
    savePositions(rows());
    const res = moveToPaper(getPositions());
    if (!res.ok) throw new Error(res.reason);
    const s = loadPaper()!;
    const changed = { ...s, trades: s.trades.map((t) => ({ ...t, realisedGross: 5 })) };
    expect(revertImportedFills(changed, ["a"]).ok).toBe(false);
  });

  it("plan lists unbookable rows with their reason and estimates charges and funds", () => {
    const r = rows();
    const noLot = { ...r[1], id: "d", lotSize: 0 };
    const plan = planMoveToPaper([r[0], noLot, r[2]]);
    expect(plan.bookable.map((x) => x.position.id)).toEqual(["a"]);
    expect(plan.bookable[0].charges).toBeGreaterThan(0);
    expect(plan.blocked.map((x) => [x.position.id, x.reason])).toEqual([
      ["d", "Lot size unknown"],
      ["c", "No valid expiry date"],
    ]);
    expect(plan.after.cash).toBeCloseTo(plan.before.cash - 2 * r[0].lotSize * 100 - plan.totalCharges, 2);
    expect(plan.newAccount).toBe(true);
    // A plan is a dry run: nothing written.
    expect(loadPaper()).toBeNull();
  });
});

describe("Position Tracker: move to paper account", () => {
  async function renderTracker() {
    const { default: Page } = await import("@/pages/PositionTracker");
    renderPage(<Page />);
  }

  it("bulk-moves selected rows after a confirmation that lists blocked rows, and Undo puts them back", async () => {
    savePositions(rows());
    await renderTracker();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all positions" }));
    const bar = screen.getByRole("region", { name: "Bulk actions" });
    expect(within(bar).getByText("3 selected")).toBeInTheDocument();
    fireEvent.click(within(bar).getByRole("button", { name: /Move to paper account/ }));

    const dialog = await screen.findByRole("dialog");
    const toMove = within(dialog).getByRole("region", { name: "Positions to move" });
    expect(within(toMove).getByText("100.00")).toBeInTheDocument();
    expect(within(toMove).getByText("80.00")).toBeInTheDocument();
    expect(within(dialog).getByText(/Free funds after/)).toBeInTheDocument();
    const stay = within(dialog).getByRole("region", { name: "Positions that stay in Tracked" });
    expect(within(stay).getByText("No valid expiry date")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /Move 2 to paper/ }));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    const [title, opts] = toastSuccess.mock.calls[0] as [string, { duration: number; description: string; action: { label: string; onClick: () => void } }];
    expect(title).toBe("Moved 2 positions to your paper account");
    expect(opts.duration).toBe(10_000);
    expect(opts.description).toMatch(/1 position stayed in Tracked/);
    expect(getPositions().map((p) => p.id)).toEqual(["c"]);
    expect(loadPaper()?.positions).toHaveLength(2);

    opts.action.onClick();
    await waitFor(() => expect(getPositions().map((p) => p.id).sort()).toEqual(["a", "b", "c"]));
    expect(loadPaper()?.orders).toHaveLength(0);
  });

  it("moves one row from its row menu", async () => {
    savePositions(rows().slice(0, 1));
    await renderTracker();
    const trigger = screen.getByRole("button", { name: "More actions for NIFTY 25000 CE" });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: /Move to paper account/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /Move 1 to paper/ }));
    await waitFor(() => expect(getPositions()).toHaveLength(0));
    expect(toastSuccess.mock.calls[0][0]).toBe("Moved 1 position to your paper account");
  });

  it("keeps the rows and says so when the paper write fails", async () => {
    savePositions(rows().slice(0, 1));
    await renderTracker();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select NIFTY 25000 CE" }));
    fireEvent.click(screen.getByRole("button", { name: /Move to paper account/ }));
    const dialog = await screen.findByRole("dialog");
    failPaperWrites();
    fireEvent.click(within(dialog).getByRole("button", { name: /Move 1 to paper/ }));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(toastError.mock.calls[0][0]).toBe("Positions not moved");
    expect(getPositions().map((p) => p.id)).toEqual(["a"]);
    expect(screen.getByRole("button", { name: "More actions for NIFTY 25000 CE" })).toBeInTheDocument();
  });
});
