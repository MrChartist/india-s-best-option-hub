import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Leg } from "@/lib/options";
import { PnlHeatTable } from "./PnlHeatTable";

const NOW = new Date("2026-12-17T05:00:00Z");
const EXPIRY = "2026-12-22";
const LEGS: Leg[] = [
  { symbol: "NIFTY", type: "CE", side: "BUY", strike: 24300, expiry: EXPIRY, lots: 1, lotSize: 75, premium: 150, iv: 0.13 },
];

function renderTable() {
  return render(
    <PnlHeatTable
      legs={LEGS}
      symbol="NIFTY"
      spot={24250}
      now={NOW}
      r={0.065}
      q={0}
      ivShift={0}
      frontExpiry={EXPIRY}
      T={5 / 365}
      atmIv={0.13}
      strikes={[24100, 24200, 24300, 24400]}
      maxRisk={11250}
      margin={0}
    />,
  );
}

const cells = () => Array.from(document.querySelectorAll<HTMLTableCellElement>("td[data-heat-cell]"));

describe("PnlHeatTable keyboard and touch access", () => {
  it("puts exactly one cell in the tab order, on the spot row, with a descriptive label", () => {
    renderTable();
    const tabbable = cells().filter((c) => c.tabIndex === 0);
    expect(tabbable).toHaveLength(1);
    expect(tabbable[0].dataset.heatCell).toBe("6-0"); // σ steps: the 7th row is spot
    for (const c of cells()) expect(c.getAttribute("aria-label")).toMatch(/^[\d,]+ \([+−-]?\d.*\), .+, T\+\d+: P&L /);
  });

  it("shows the tooltip on focus, moves with the arrow keys and hides on Escape", () => {
    renderTable();
    const start = cells().find((c) => c.tabIndex === 0)!;
    fireEvent.focus(start);
    expect(screen.getByRole("tooltip")).toHaveTextContent(/T\+0/);

    fireEvent.keyDown(start, { key: "ArrowRight" });
    const next = document.querySelector<HTMLTableCellElement>('[data-heat-cell="6-1"]')!;
    expect(document.activeElement).toBe(next);
    expect(next.tabIndex).toBe(0);
    expect(start.tabIndex).toBe(-1);
    expect(screen.getByRole("tooltip")).toHaveTextContent(/T\+1/);

    fireEvent.keyDown(next, { key: "ArrowUp" });
    expect(document.activeElement).toBe(document.querySelector('[data-heat-cell="5-1"]'));

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("shows the tooltip on tap (click) without a hover", () => {
    renderTable();
    const cell = document.querySelector<HTMLTableCellElement>('[data-heat-cell="0-2"]')!;
    fireEvent.click(cell);
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("₹");
    expect(tip.textContent).not.toMatch(/NaN|undefined/);
  });
});
