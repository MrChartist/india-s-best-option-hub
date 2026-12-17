import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { generateSampleChain } from "@/lib/options";
import { ChainTable } from "./ChainTable";
import { buildChainModel, deltaTargets, sliceAroundATM } from "./chainModel";
import { visibleColumns } from "./columns";
import { presetColumns, type ChainDensity } from "./preferences";

// jsdom has no DOMRect, which Radix ContextMenu uses.
if (typeof globalThis.DOMRect === "undefined") {
  (globalThis as unknown as { DOMRect: unknown }).DOMRect = class {
    static fromRect() {
      return { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 };
    }
  };
}

const NOW = new Date("2026-10-15T05:00:00Z");
const SPOT = 24512.3;
const model = buildChainModel(generateSampleChain({ symbol: "NIFTY", spot: SPOT, expiry: "2026-10-20", now: NOW, seed: 11, strikes: 21 }).chain, {
  spot: SPOT,
  expiry: "2026-10-20",
  lotSize: 65,
  symbol: "NIFTY",
  now: NOW,
});

function renderTable(density?: ChainDensity, phone = false) {
  const { container } = render(
    <ChainTable
      symbol="NIFTY"
      expiry="2026-10-20"
      model={model}
      rows={sliceAroundATM(model.rows, model.atmStrike, 10)}
      columns={visibleColumns(presetColumns("full"))}
      deltaView={false}
      deltas={deltaTargets(model.rows)}
      gammaMap={new Map()}
      focusedStrike={null}
      focusedSide="CE"
      onFocusRow={vi.fn()}
      sigmaPoints={300}
      onTrade={vi.fn()}
      onStraddle={vi.fn()}
      onStrangle={vi.fn()}
      onIronFly={vi.fn()}
      onAlert={vi.fn()}
      onOIAnalysis={vi.fn()}
      onOpenContract={vi.fn()}
      density={density}
      phone={phone}
    />,
  );
  const table = container.querySelector("table") as HTMLTableElement;
  const v = (name: string) => getComputedStyle(table).getPropertyValue(name).trim();
  return { table, v };
}

describe("option chain density (chain.css variables)", () => {
  beforeAll(() => {
    // Vitest does not process CSS imports: load the real stylesheet so the cascade runs in jsdom.
    const style = document.createElement("style");
    style.textContent = readFileSync(path.resolve(__dirname, "chain.css"), "utf8");
    document.head.appendChild(style);
  });
  afterEach(() => {
    document.documentElement.removeAttribute("data-density");
  });

  it("follows Personalise › Density: compact shrinks the chain row height variable", () => {
    const comfy = renderTable();
    expect(comfy.table).toHaveAttribute("data-chain-density", "auto");
    expect(comfy.v("--chain-row-h")).toBe("52px");

    // No re-render: flipping the app attribute restyles the already-mounted table.
    document.documentElement.setAttribute("data-density", "compact");
    expect(comfy.v("--chain-row-h")).toBe("32px");
    expect(comfy.v("--chain-fs")).toContain("13px");
    expect(comfy.v("--chain-fs")).toContain("--text-scale");
  });

  it("keeps the chain's own Row height as an explicit override", () => {
    document.documentElement.setAttribute("data-density", "compact");
    expect(renderTable("comfortable").v("--chain-row-h")).toBe("52px");
    document.documentElement.setAttribute("data-density", "comfortable");
    expect(renderTable("compact").v("--chain-row-h")).toBe("32px");
  });

  it("uses 64px rows on phones unless compact", () => {
    expect(renderTable(undefined, true).v("--chain-row-h")).toBe("64px");
    document.documentElement.setAttribute("data-density", "compact");
    expect(renderTable(undefined, true).v("--chain-row-h")).toBe("32px");
  });

  it("rows, cells and the strike read the variables instead of fixed pixel sizes", () => {
    const { table } = renderTable();
    expect(table.className).toContain("text-[length:var(--chain-fs)]");
    expect(table.className).not.toContain("text-[14px]");
    const tr = table.querySelector("tbody tr[data-strike]") as HTMLElement;
    expect(tr.className).toContain("h-[var(--chain-row-h)]");
    expect(tr.querySelector('th[scope="row"] span.font-semibold')?.className).toContain("var(--chain-fs)");
  });
});
