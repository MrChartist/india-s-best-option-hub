import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { generateSampleChain, getExpiries, getLotSize } from "@/lib/options";
import type { GuardResult } from "@/lib/paperTrading";
import type { FeedSnapshot } from "@/components/positions/helpers";
import { TooltipProvider } from "@/components/ui/tooltip";
import { OrderTicket, type TicketOrder } from "./OrderTicket";

const EXPIRY = getExpiries("NIFTY", new Date(), 2)[1].date;
const LOT = getLotSize("NIFTY", EXPIRY) ?? 0;

function feed(): FeedSnapshot {
  const { chain } = generateSampleChain({ symbol: "NIFTY", spot: 25_000, expiry: EXPIRY, seed: 3 });
  const rows = chain.map((r) => (r.strikePrice === 25_000 ? { ...r, ce: { ...r.ce, bidPrice: 149.5, askPrice: 150.5, ltp: 150 } } : r));
  return { key: `NIFTY|${EXPIRY}`, symbol: "NIFTY", expiry: EXPIRY, expiryMatch: true, spot: 25_000, chain: rows, source: "nse", isLive: true, stale: false, asOf: Date.now(), loading: false, error: false };
}

const okGuard = (): GuardResult => ({ ok: true, blockers: [], reducing: false, risk: { loss: 1000, unlimited: false, charges: 20, basis: "premium" }, maxLossPct: 0.2 });

function setup(over: Partial<Parameters<typeof OrderTicket>[0]> = {}) {
  const onPlace = vi.fn((_o: TicketOrder) => true);
  render(
    <TooltipProvider>
    <OrderTicket
      symbol="NIFTY"
      onSymbol={() => {}}
      expiry={EXPIRY}
      onExpiry={() => {}}
      feed={feed()}
      slippagePct={0}
      allowSampleFills
      brokerId="zerodha"
      capital={500_000}
      available={400_000}
      maxRiskPct={2}
      beginnerMode={false}
      guard={okGuard}
      wouldBeNaked={() => false}
      onPlace={onPlace}
      {...over}
    />
    </TooltipProvider>,
  );
  return { onPlace, ticket: screen.getByTestId("order-ticket") };
}

const submit = () => screen.getByRole("button", { name: /(Buy|Sell) \d+ lots? NIFTY/ });
const openProtect = () => fireEvent.click(screen.getByRole("button", { name: /Protect/ }));

beforeEach(() => localStorage.clear());

describe("Paper order ticket", () => {
  it("switches Buy / Sell with B, S and the arrow keys, and labels the submit with side, lots and contract", () => {
    const { ticket } = setup();
    expect(submit()).toHaveTextContent("Buy 1 lot NIFTY 25,000 CE at market");
    expect(submit()).toHaveAttribute("data-side", "BUY");
    fireEvent.keyDown(ticket, { key: "s" });
    expect(screen.getByRole("radio", { name: "Sell" })).toHaveAttribute("aria-checked", "true");
    expect(submit()).toHaveTextContent("Sell 1 lot NIFTY 25,000 CE at market");
    expect(submit()).toHaveAttribute("data-side", "SELL");
    fireEvent.keyDown(screen.getByRole("radio", { name: "Sell" }), { key: "ArrowLeft" });
    expect(screen.getByRole("radio", { name: "Buy" })).toHaveAttribute("aria-checked", "true");
    // Typing an "s" into a field never flips the side.
    openProtect();
    fireEvent.keyDown(screen.getByLabelText(/Stop-loss in points/), { key: "s" });
    expect(screen.getByRole("radio", { name: "Buy" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("button", { name: "5" }));
    expect(submit()).toHaveTextContent("Buy 5 lots NIFTY 25,000 CE at market");
    expect(screen.getByText(new RegExp(`${5 * LOT} qty`))).toBeInTheDocument();
  });

  it("shows price fields only for the order types that need them", () => {
    setup();
    expect(screen.queryByLabelText(/Limit price/)).toBeNull();
    expect(screen.queryByLabelText(/Trigger price/)).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Limit" }));
    expect(screen.getByLabelText("Limit price (₹)")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Trigger price/)).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "SL" }));
    expect(screen.getByLabelText("Trigger price (₹)")).toBeInTheDocument();
    expect(screen.getByLabelText("Limit after trigger (₹)")).toBeInTheDocument();
    // IOC applies to market and limit orders only.
    expect(screen.getByRole("radio", { name: "IOC" })).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "SL-M" }));
    expect(screen.getByLabelText("Trigger price (₹)")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Limit after trigger/)).toBeNull();
    expect(screen.getByText("Enter a trigger price.")).toBeInTheDocument();
  });

  it("fills the limit from the ladder, nudges by a tick, snaps to the tick and explains a taker limit", () => {
    setup();
    fireEvent.click(screen.getByRole("radio", { name: "Limit" }));
    const input = screen.getByLabelText("Limit price (₹)") as HTMLInputElement;
    fireEvent.click(screen.getByRole("button", { name: /use Ask 150\.50/ }));
    expect(input.value).toBe("150.50");
    expect(screen.getByText(/will fill immediately as taker/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Limit price (₹): one tick higher" }));
    expect(input.value).toBe("150.55");
    fireEvent.change(input, { target: { value: "149.83" } });
    fireEvent.blur(input);
    expect(input.value).toBe("149.85");
    expect(screen.queryByText(/as taker/)).toBeNull();
    expect(submit()).toHaveTextContent("Buy 1 lot NIFTY 25,000 CE at 149.85 limit");
  });

  it("converts stop-loss units live, shows reward:risk and places the exits with the order", () => {
    const { onPlace } = setup();
    openProtect();
    fireEvent.change(screen.getByLabelText(/Stop-loss in points/), { target: { value: "10" } });
    expect(screen.getByText("premium 140.00")).toBeInTheDocument();
    const slUnit = screen.getByRole("radiogroup", { name: "Stop-loss unit" });
    fireEvent.click(within(slUnit).getByRole("radio", { name: "rupees per lot" }));
    expect((screen.getByLabelText(/Stop-loss in rupees per lot/) as HTMLInputElement).value).toBe(String(10 * LOT));
    fireEvent.click(within(slUnit).getByRole("radio", { name: "premium price" }));
    expect((screen.getByLabelText(/Stop-loss in premium price/) as HTMLInputElement).value).toBe("140");
    fireEvent.click(within(slUnit).getByRole("radio", { name: "percent" }));
    expect((screen.getByLabelText(/Stop-loss in percent/) as HTMLInputElement).value).toBe("6.67");
    fireEvent.click(within(slUnit).getByRole("radio", { name: "points" }));
    fireEvent.change(screen.getByLabelText(/Target in points/), { target: { value: "30" } });
    const rr = screen.getByTestId("ticket-rr");
    expect(rr).toHaveTextContent("R:R 1 : 3");
    expect(rr).toHaveTextContent(`Risk ₹${(10 * LOT).toLocaleString("en-IN")}`);
    expect(screen.getByText(/OCO bracket/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch", { name: "Trailing stop" }));
    fireEvent.change(screen.getByLabelText("Trail by"), { target: { value: "10" } });
    expect(screen.getByTestId("trail-example")).toHaveTextContent("SL moves to 150.00 when LTP reaches 160.00");
    fireEvent.change(screen.getByLabelText(/Max loss on this trade/), { target: { value: "5000" } });
    fireEvent.click(submit());
    expect(onPlace).toHaveBeenCalledTimes(1);
    expect(onPlace.mock.calls[0][0]).toMatchObject({ side: "BUY", lots: 1, orderType: "MARKET", sl: 140, target: 180, trail: { unit: "pts", amount: 10 } });
  });

  it("blocks the order with inline messages for a wrong-side stop or an incomplete trail", () => {
    setup();
    openProtect();
    const slUnit = screen.getByRole("radiogroup", { name: "Stop-loss unit" });
    fireEvent.click(within(slUnit).getByRole("radio", { name: "premium price" }));
    fireEvent.change(screen.getByLabelText(/Stop-loss in premium price/), { target: { value: "155" } });
    fireEvent.change(screen.getByLabelText(/Max loss on this trade/), { target: { value: "5000" } });
    expect(screen.getAllByText("Stop-loss must be below the entry for a buy.").length).toBeGreaterThan(0);
    expect(submit()).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Stop-loss in premium price/), { target: { value: "" } });
    fireEvent.click(screen.getByRole("switch", { name: "Trailing stop" }));
    expect(screen.getAllByText(/Trailing stop needs an amount/).length).toBeGreaterThan(0);
    expect(submit()).toBeDisabled();
  });

  it("keeps Sell disabled in beginner mode when it would be a naked short", () => {
    const { ticket } = setup({ beginnerMode: true, wouldBeNaked: (o) => o.side === "SELL" });
    expect(screen.getByRole("radio", { name: "Sell" })).toBeDisabled();
    fireEvent.keyDown(ticket, { key: "s" });
    expect(screen.getByRole("radio", { name: "Buy" })).toHaveAttribute("aria-checked", "true");
  });
});
