import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { generateSampleChain } from "@/lib/options";
import { ChainTable } from "./ChainTable";
import { ChainSummaryBar } from "./ChainSummaryBar";
import { buildChainModel, deltaTargets, sliceAroundATM } from "./chainModel";
import { visibleColumns } from "./columns";
import { presetColumns } from "./preferences";

// jsdom has no DOMRect, which Radix ContextMenu uses (DOMRect.fromRect) to anchor at the pointer.
if (typeof globalThis.DOMRect === "undefined") {
  class DOMRectShim {
    constructor(public x = 0, public y = 0, public width = 0, public height = 0) {}
    get top() { return this.y; }
    get left() { return this.x; }
    get right() { return this.x + this.width; }
    get bottom() { return this.y + this.height; }
    toJSON() { return { x: this.x, y: this.y, width: this.width, height: this.height }; }
    static fromRect(r: { x?: number; y?: number; width?: number; height?: number } = {}) {
      return new DOMRectShim(r.x, r.y, r.width, r.height);
    }
  }
  (globalThis as unknown as { DOMRect: unknown }).DOMRect = DOMRectShim;
}

const NOW = new Date("2026-10-15T05:00:00Z");
const SPOT = 24512.3;
const model = buildChainModel(generateSampleChain({ symbol: "NIFTY", spot: SPOT, expiry: "2026-10-20", now: NOW, seed: 11, strikes: 41 }).chain, {
  spot: SPOT,
  expiry: "2026-10-20",
  lotSize: 65,
  symbol: "NIFTY",
  now: NOW,
});

function renderTable(
  preset: "oiFocus" | "greeks" | "compact" | "full" = "oiFocus",
  onTrade = vi.fn(),
  onOpenContract = vi.fn(),
  extra: Partial<Pick<ComponentProps<typeof ChainTable>, "density" | "phone">> = {},
) {
  const columns = visibleColumns(presetColumns(preset));
  const rows = sliceAroundATM(model.rows, model.atmStrike, 10);
  const utils = render(
    <ChainTable
      symbol="NIFTY"
      expiry="2026-10-20"
      model={model}
      rows={rows}
      columns={columns}
      deltaView
      deltas={deltaTargets(model.rows)}
      gammaMap={new Map([[model.atmStrike, ["AG" as const]]])}
      focusedStrike={null}
      focusedSide="CE"
      onFocusRow={vi.fn()}
      sigmaPoints={300}
      onTrade={onTrade}
      onStraddle={vi.fn()}
      onStrangle={vi.fn()}
      onIronFly={vi.fn()}
      onAlert={vi.fn()}
      onOIAnalysis={vi.fn()}
      onOpenContract={onOpenContract}
      {...extra}
    />,
  );
  return { ...utils, columns, rows, onTrade, onOpenContract };
}

describe("ChainTable", () => {
  it("keeps header, body and footer column counts aligned from one column array", () => {
    const { container, columns, rows } = renderTable("greeks");
    // Each side: data columns + one trade (B / S) column; plus the strike column.
    const expected = columns.length * 2 + 3;
    const headCells = container.querySelectorAll("thead tr:nth-child(2) th");
    expect(headCells.length).toBe(expected);
    const firstRow = container.querySelector("tbody tr[data-strike]");
    expect(firstRow?.querySelectorAll("td, th").length).toBe(expected);
    expect(firstRow?.querySelectorAll('th[scope="row"]').length).toBe(1);
    expect(container.querySelectorAll("tfoot td").length).toBe(expected);
    const groupSpan = Array.from(container.querySelectorAll("thead tr:first-child th")).reduce((n, th) => n + Number(th.getAttribute("colspan") ?? 1), 0);
    expect(groupSpan).toBe(expected);
    expect(container.querySelectorAll("tbody tr[data-strike]").length).toBe(rows.length);
  });

  it("marks ATM, renders the spot divider and gamma badges", () => {
    const { container } = renderTable();
    const atm = container.querySelector(`tr[data-strike="${model.atmStrike}"]`) as HTMLElement;
    expect(within(atm).getByText("ATM")).toBeInTheDocument();
    expect(within(atm).getByText("AG")).toBeInTheDocument();
    expect(screen.getByText("NIFTY spot")).toBeInTheDocument();
  });

  it("marks ITM prices in bold on a plain background and keeps rows a fixed height", () => {
    const { container } = renderTable();
    const itmStrike = model.rows.find((r) => r.ce.itm && r.strike !== model.atmStrike && Math.abs(r.strike - model.atmStrike) <= 500)!.strike;
    const tr = container.querySelector(`tr[data-strike="${itmStrike}"]`) as HTMLElement;
    // Rows read their height from --chain-row-h (chain.css): 52px comfortable, 32px compact.
    expect(tr.className).toContain("h-[var(--chain-row-h)]");
    const ceCell = tr.querySelector('td[data-side="CE"]') as HTMLElement;
    expect(ceCell.className).not.toMatch(/\bbg-/);
    expect(tr.querySelector('td[data-side="CE"] [data-itm]')?.className).toContain("font-bold");
    expect(tr.querySelector('td[data-side="PE"] [data-itm]')).toBeNull();
    expect(ceCell.className).not.toContain("wash-warning");
    // ATM is marked by the spot line and an ATM tag, not an accent fill (the accent marks actions, not price).
    const atm = container.querySelector(`tr[data-strike="${model.atmStrike}"]`) as HTMLElement;
    expect(atm).toHaveAttribute("data-atm", "true");
    expect(atm.className).not.toMatch(/wash-brand|--primary\)\/0\.5/);
    expect(container.querySelector("tbody")?.className ?? "").not.toContain("zebra");
  });

  it("follows the app density by default and takes the density prop as an override", () => {
    const auto = renderTable("oiFocus");
    expect(auto.container.querySelector("table")).toHaveAttribute("data-chain-density", "auto");
    expect(auto.container.querySelector("table")?.className).toContain("chain-density");
    const { container } = renderTable("oiFocus", vi.fn(), vi.fn(), { density: "compact" });
    expect(container.querySelector("table")).toHaveAttribute("data-chain-density", "compact");
  });

  it("draws the OI bars under the strike instead of in a column of their own", () => {
    const { container, columns } = renderTable("oiFocus");
    expect(columns.some((c) => c.id === "oiBar")).toBe(true);
    const dataCols = columns.length - 1;
    const expected = dataCols * 2 + 3;
    expect(container.querySelectorAll("thead tr:nth-child(2) th").length).toBe(expected);
    const atm = container.querySelector(`tr[data-strike="${model.atmStrike}"]`) as HTMLElement;
    expect(atm.querySelectorAll("td, th").length).toBe(expected);
    expect(atm.querySelector('th[scope="row"] [title^="OI: calls"]')).not.toBeNull();
    // No bars without the OI bar column.
    const plain = renderTable("compact");
    expect(plain.container.querySelector('[title^="OI: calls"]')).toBeNull();
  });

  it("shows the spot price as a pill on the line between the bracketing strikes", () => {
    const { container } = renderTable();
    const spotRow = container.querySelector("tr[data-spot-row]") as HTMLElement;
    expect(spotRow).not.toBeNull();
    expect(spotRow.previousElementSibling?.getAttribute("data-strike")).toBe(String(model.rows.filter((r) => r.strike <= SPOT).at(-1)!.strike));
    expect(within(spotRow).getByText("24,512.30").className).toContain("bg-primary");
  });

  it("shows price and OI side by side on phones, with the strike as the trade button", () => {
    const { container } = renderTable("compact", vi.fn(), vi.fn(), { phone: true });
    const atm = container.querySelector(`tr[data-strike="${model.atmStrike}"]`) as HTMLElement;
    expect(within(atm).getByRole("button", { name: /^Trade / })).toBeInTheDocument();
    expect(within(atm).queryByRole("button", { name: /^Buy / })).not.toBeInTheDocument();
    expect(atm.querySelectorAll('td[data-col="ltp"]').length).toBe(2);
    expect(atm.querySelectorAll('td[data-col="oi"]').length).toBe(2);
    expect(container.querySelectorAll("thead tr:nth-child(2) th").length).toBe(atm.querySelectorAll("td, th").length);
  });

  it("keeps Greek letters in their own case in the column heads", () => {
    const { container } = renderTable("greeks");
    const rho = Array.from(container.querySelectorAll("thead th")).find((th) => th.textContent === "ρ") as HTMLElement;
    expect(rho.className).toContain("!normal-case");
  });

  it("puts B / S in their own column beside the strike, faint on ATM±3 only", () => {
    const { container } = renderTable();
    const atm = container.querySelector(`tr[data-strike="${model.atmStrike}"]`) as HTMLElement;
    const strikeCell = atm.querySelector('th[scope="row"]') as HTMLElement;
    const ceTrade = strikeCell.previousElementSibling as HTMLElement;
    const peTrade = strikeCell.nextElementSibling as HTMLElement;
    expect(within(ceTrade).getByRole("button", { name: `Buy ${model.atmStrike} CE: add to basket` })).toBeInTheDocument();
    expect(within(peTrade).getByRole("button", { name: `Sell ${model.atmStrike} PE: add to basket` })).toBeInTheDocument();
    expect((ceTrade.firstElementChild as HTMLElement).className).toContain("opacity-70");
    const far = container.querySelector("tbody tr[data-strike]") as HTMLElement;
    const farTrade = (far.querySelector('th[scope="row"]') as HTMLElement).previousElementSibling as HTMLElement;
    expect((farTrade.firstElementChild as HTMLElement).className).toContain("opacity-0");
    expect((farTrade.firstElementChild as HTMLElement).className).toContain("[@media(hover:none)]:opacity-100");
  });

  it("offers Open contract in the strike context menu", async () => {
    const onOpenContract = vi.fn();
    const { container } = renderTable("oiFocus", vi.fn(), onOpenContract);
    const atm = container.querySelector(`tr[data-strike="${model.atmStrike}"] td`) as HTMLElement;
    fireEvent.contextMenu(atm);
    fireEvent.click(await screen.findByRole("menuitem", { name: /Open contract/ }));
    expect(onOpenContract).toHaveBeenCalledWith(model.atmStrike, "CE");
    fireEvent.contextMenu(atm);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Open the PE contract" }));
    expect(onOpenContract).toHaveBeenCalledWith(model.atmStrike, "PE");
  });

  it("adds a leg through the B / S buttons beside the strike", () => {
    const onTrade = vi.fn();
    renderTable("oiFocus", onTrade);
    fireEvent.click(screen.getByRole("button", { name: `Buy ${model.atmStrike} CE: add to basket` }));
    expect(onTrade).toHaveBeenCalledWith(model.atmStrike, "CE", "BUY");
    fireEvent.click(screen.getByRole("button", { name: `Sell ${model.atmStrike} PE: add to basket` }));
    expect(onTrade).toHaveBeenCalledWith(model.atmStrike, "PE", "SELL");
  });
});

describe("ChainSummaryBar", () => {
  it("labels sample data and shows the key stats", () => {
    render(
      <TooltipProvider>
        <ChainSummaryBar symbol="NIFTY" model={model} lotSize={65} lotEffectiveFrom="2025-12-31" dte="5 days" source={{ source: "sample", asOf: NOW.getTime(), stale: true }} />
      </TooltipProvider>,
    );
    expect(screen.getByText("Sample data")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Most put open interest at .*most call open interest at .*max pain/ })).toBeInTheDocument();
    for (const label of ["PCR", "Max pain", "Move", "ATM IV"]) expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /What is .*put-call ratio|What is PCR/i })).toBeInTheDocument();
    // Secondary stats sit behind the disclosure.
    expect(screen.queryByText("Lot size")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "More stats" }));
    expect(screen.getByText("Lot size")).toBeInTheDocument();
    expect(screen.getByText("OI build-up")).toBeInTheDocument();
    // Hidden, the panel keeps its price line; the choice is remembered.
    fireEvent.click(screen.getByRole("button", { name: "Hide stats" }));
    expect(screen.queryByText("PCR")).not.toBeInTheDocument();
    expect(screen.getByText("24,512.30")).toBeInTheDocument();
    expect(localStorage.getItem("mc_chain_stats_open_v2")).toBe("0");
  });
});

describe("fit to width (desktop)", () => {
  it("hides Volume, then Bid / Ask, while the table would scroll sideways, and says so", () => {
    // jsdom has no layout: the box reports a fixed width; the table needs ~95 px per data column.
    let boxWidth = 900;
    const sw = vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute("role") !== "region") return 0;
      const cols = this.querySelectorAll("thead tr:last-child th").length;
      return cols * 95;
    });
    const cw = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.getAttribute("role") === "region" ? boxWidth : 0;
    });
    try {
      renderTable("full");
      const heads = () => screen.getAllByRole("columnheader").map((h) => h.textContent ?? "");
      expect(screen.getByRole("note").textContent).toMatch(/Volume and Bid \/ ask hidden to fit/);
      expect(heads().some((h) => /Volume/i.test(h))).toBe(false);
      expect(heads().some((h) => /Bid \/ Ask/i.test(h))).toBe(false);
      expect(heads().some((h) => /^LTP$/i.test(h))).toBe(true);
      boxWidth = 900; // unchanged width keeps them hidden (no flip-flop)
    } finally {
      sw.mockRestore();
      cw.mockRestore();
    }
  });

  it("does not hide anything when the table fits", () => {
    renderTable("full");
    expect(screen.queryByRole("note")).toBeNull();
    expect(screen.getAllByRole("columnheader").some((h) => /Volume/i.test(h.textContent ?? ""))).toBe(true);
  });
});
