import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DepthPanel } from "./DepthPanel";
import { EMPTY_BOOK, bookFromQuote, bookFromTick } from "./depthModel";

const LIVE_FIXTURE = bookFromTick({
  depth: [
    { bid: 142.3, bidQty: 1950, bidOrders: 14, ask: 142.45, askQty: 975, askOrders: 6 },
    { bid: 142.25, bidQty: 3900, bidOrders: 22, ask: 142.5, askQty: 1300, askOrders: 9 },
    { bid: 142.2, bidQty: 650, bidOrders: 4, ask: 142.55, askQty: 2600, askOrders: 11 },
    { bid: 142.15, bidQty: 2275, bidOrders: 12, ask: 142.6, askQty: 325, askOrders: 2 },
    { bid: 142.1, bidQty: 1300, bidOrders: 8, ask: 142.65, askQty: 1625, askOrders: 7 },
  ],
  totalBuyQty: 186_550,
  totalSellQty: 114_335,
  timestamp: Date.UTC(2026, 9, 15, 5, 0, 0),
})!;

describe("DepthPanel", () => {
  it("draws five levels a side with bars, totals, split and spread", () => {
    const { container } = render(<DepthPanel book={LIVE_FIXTURE} lotSize={65} />);
    expect(container.querySelectorAll('[data-depth-row="bid"]')).toHaveLength(5);
    expect(container.querySelectorAll('[data-depth-row="ask"]')).toHaveLength(5);
    // Largest quantity on either side (3,900) is the full-width bar.
    const bars = [...container.querySelectorAll<HTMLElement>("[data-depth-bar]")].map((b) => parseFloat(b.style.width));
    expect(Math.max(...bars)).toBe(100);
    expect(bars).toContain(50);
    expect(screen.getByRole("img", { name: "Buyers 62% · Sellers 38%" })).toBeInTheDocument();
    expect(screen.getByText("All pending orders")).toBeInTheDocument();
    expect(screen.getByText("Bid total").nextSibling?.textContent).toBe("10,075");
    expect(container.querySelector("[data-spread-verdict]")?.getAttribute("data-spread-verdict")).toBe("tight");
    expect(screen.getByText(/3 ticks/)).toBeInTheDocument();
    expect(screen.getByText(/Live · five levels/)).toBeInTheDocument();
    const best = container.querySelector('[data-depth-row="bid"][data-best]');
    expect(within(best as HTMLElement).getByText("142.30")).toBeInTheDocument();
  });

  it("stacks asks over bids in the narrow layout", () => {
    const { container } = render(<DepthPanel book={LIVE_FIXTURE} layout="stacked" />);
    const rows = [...container.querySelectorAll<HTMLElement>("[data-depth-row]")];
    expect(rows.map((r) => r.dataset.depthRow)).toEqual(["ask", "ask", "ask", "ask", "ask", "bid", "bid", "bid", "bid", "bid"]);
    // Best ask sits right above the spread line, best bid right below it.
    expect(rows[4].hasAttribute("data-best")).toBe(true);
    expect(rows[5].hasAttribute("data-best")).toBe(true);
    expect(screen.getByText("Spread 0.15")).toBeInTheDocument();
  });

  it("shows top of book only for a chain quote, with no orders column or totals", () => {
    const { container } = render(<DepthPanel book={bookFromQuote({ bidPrice: 20, askPrice: 23, bidQty: 1300, askQty: 650 }, "chain")} lotSize={65} />);
    expect(container.querySelector("[data-depth-kind]")?.getAttribute("data-depth-kind")).toBe("top");
    expect(container.querySelectorAll("[data-depth-row]")).toHaveLength(2);
    expect(screen.queryByText("Orders")).toBeNull();
    expect(screen.queryByText("Bid total")).toBeNull();
    expect(screen.getByText("Best level only")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Buyers 67% · Sellers 33%" })).toBeInTheDocument();
    // 3 / 21.5 = 13.95%: Wide, and over 10% so drawn in the loss colour.
    expect(container.querySelector("[data-spread-verdict]")?.getAttribute("data-spread-verdict")).toBe("wide");
    expect(container.querySelector("[data-spread-pct]")?.className).toContain("text-bearish");
    expect(screen.getByText(/Five-level depth needs the live feed/)).toBeInTheDocument();
  });

  it("labels a sample chain's quote and draws no split without quantities", () => {
    render(<DepthPanel book={bookFromQuote({ bidPrice: 20, askPrice: 20.1 }, "sample")} />);
    expect(screen.getByText(/sample chain, not market data/)).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /Buyers/ })).toBeNull();
  });

  it("shows an empty state instead of inventing depth", () => {
    const { container } = render(
      <MemoryRouter>
        <DepthPanel book={EMPTY_BOOK} />
      </MemoryRouter>,
    );
    expect(screen.getByText("Depth needs the live feed")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Broker settings" })).toHaveAttribute("href", "/broker-settings");
    expect(container.querySelectorAll("[data-depth-row]")).toHaveLength(0);
  });
});
