import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { DEFAULT_KEY_LEVEL_TOGGLES, buildKeyLevels, floorPivots } from "@/lib/levels";
import { KeyLevelChips, KeyLevelLadder } from "./KeyLevels";

const levels = buildKeyLevels({
  spot: 24512,
  pivots: floorPivots({ high: 24620, low: 24410, close: 24580 }),
  callWall: 25000,
  putWall: 24000,
  maxPain: 24500,
  expectedMove: { upper: 24900, lower: 24100 },
});

describe("KeyLevelLadder", () => {
  it("draws one capsule per level with tone styling and no overlaps", () => {
    const { container } = render(<KeyLevelLadder levels={levels} height={280} spot={24512} />);
    const caps = Array.from(container.querySelectorAll<HTMLElement>("[data-level]"));
    expect(caps.map((c) => c.dataset.level)).toEqual(levels.map((l) => l.id));
    expect(container.querySelector('[data-level="spot"]')!.className).toMatch(/bg-foreground/);
    expect(container.querySelector('[data-level="R1"]')!.className).toMatch(/text-bearish/);
    expect(container.querySelector('[data-level="putWall"]')!.className).toMatch(/text-bullish/);
    const tops = caps.map((c) => parseFloat((c.parentElement as HTMLElement).style.top)).sort((a, b) => a - b);
    for (let i = 1; i < tops.length; i++) expect(tops[i] - tops[i - 1]).toBeGreaterThanOrEqual(19.99);
    expect(screen.getByRole("img").getAttribute("aria-label")).toMatch(/R1 24,663/);
  });
});

describe("KeyLevelChips", () => {
  it("toggles a group and leaves unavailable groups disabled", () => {
    const onChange = vi.fn();
    render(<KeyLevelChips toggles={DEFAULT_KEY_LEVEL_TOGGLES} onChange={onChange} available={new Set(["pivots", "walls", "maxPain", "expected"])} />);
    expect(screen.getByRole("button", { name: "Gamma" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Pivots" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Pivots" }));
    expect(onChange).toHaveBeenCalledWith({ ...DEFAULT_KEY_LEVEL_TOGGLES, pivots: false });
  });
});
