import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { setLiveTradingEnabled } from "@/lib/brokerConfig";

// Every order call is mocked: these tests must never reach a broker.
const api = vi.hoisted(() => ({
  fetchOrders: vi.fn(),
  cancelOrder: vi.fn(),
  modifyOrder: vi.fn(),
  cancelAllPendingOrders: vi.fn(),
}));
vi.mock("@/lib/dhanOrderApi", () => api);

import Orders from "./Orders";

const ORDERS = [
  { orderId: "111", orderStatus: "PENDING", tradingSymbol: "NIFTY-Dec2026-25000-CE", transactionType: "BUY", orderType: "LIMIT", validity: "DAY", quantity: 75, filledQty: 0, price: 120.5 },
  { orderId: "222", orderStatus: "REJECTED", tradingSymbol: "BANKNIFTY-Dec2026-52000-PE", transactionType: "SELL", orderType: "LIMIT", quantity: 35, filledQty: 0, price: 300, omsErrorDescription: "Insufficient margin" },
];

function renderOrders() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <Orders />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const fetchSpy = vi.fn(() => Promise.reject(new Error("network disabled in tests")));

beforeEach(() => {
  vi.stubGlobal("fetch", fetchSpy);
  api.fetchOrders.mockResolvedValue(ORDERS);
  api.cancelOrder.mockResolvedValue({ orderId: "111", orderStatus: "CANCELLED" });
  api.cancelAllPendingOrders.mockResolvedValue({ success: true, remainingOrders: [] });
  setLiveTradingEnabled(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  window.localStorage.clear();
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1024 });
});

describe("Orders page", () => {
  it("asks for confirmation before cancelling, and sends nothing until confirmed", async () => {
    renderOrders();
    fireEvent.click(await screen.findByRole("button", { name: "Cancel order 111" }));

    const dialog = await screen.findByRole("alertdialog");
    const summary = within(dialog).getByTestId("cancel-summary");
    expect(summary).toHaveTextContent("NIFTY-Dec2026-25000-CE");
    expect(summary).toHaveTextContent("BUY");
    expect(summary).toHaveTextContent("75");
    expect(summary).toHaveTextContent("120.50");
    expect(api.cancelOrder).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Keep order" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(api.cancelOrder).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Cancel order 111" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel order" }));
    await waitFor(() => expect(api.cancelOrder).toHaveBeenCalledWith("111"));
    expect(api.cancelOrder).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("only cancels all pending orders after the phrase is typed", async () => {
    renderOrders();
    fireEvent.click(await screen.findByRole("button", { name: /Cancel all pending/ }));
    const dialog = await screen.findByRole("alertdialog");
    const confirm = within(dialog).getByRole("button", { name: "Cancel all" });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/to confirm/), { target: { value: "cancel" } });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/to confirm/), { target: { value: "CANCEL ALL" } });
    expect(confirm).toBeEnabled();
    expect(api.cancelAllPendingOrders).not.toHaveBeenCalled();
    fireEvent.click(confirm);
    await waitFor(() => expect(api.cancelAllPendingOrders).toHaveBeenCalledTimes(1));
  });

  it("shows filled / total quantity and the rejection reason", async () => {
    renderOrders();
    expect(await screen.findAllByText("0 / 75")).not.toHaveLength(0);
    expect(screen.getByRole("button", { name: "Reason: Insufficient margin" })).toBeInTheDocument();
  });

  it("follows the Live Trading switch without a reload", async () => {
    renderOrders();
    await screen.findByRole("button", { name: "Cancel order 111" });
    act(() => setLiveTradingEnabled(false));
    expect(await screen.findByText("Live trading is off")).toBeInTheDocument();
  });

  it("renders two-line cards at phone width, expanding on tap", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 375 });
    renderOrders();
    const list = await screen.findByRole("list", { name: "Orders" });
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    const cards = within(list).getAllByRole("listitem");
    expect(cards).toHaveLength(2);
    const toggle = within(cards[1]).getByRole("button", { expanded: false });
    expect(within(cards[1]).queryByText("Insufficient margin")).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(within(cards[1]).getByText("Insufficient margin")).toBeInTheDocument();
  });
});
