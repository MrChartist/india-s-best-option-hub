import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { PageHeader } from "./PageHeader";

describe("PageHeader quote", () => {
  it("shows the hero number with the signed change in gain colour", () => {
    const { container } = render(<PageHeader title="Futures" quote={{ value: 24250.5, change: 120.25, changePct: 0.5, period: "1D", label: "NIFTY near-month future" }} source={<span>Live</span>} />);
    expect(screen.getByText("24,250.50")).toBeInTheDocument();
    const chg = container.querySelector("[data-page-quote-change]")!;
    expect(chg.textContent).toBe("+120.25 (0.50%)");
    expect(chg.className).toContain("text-bullish");
    expect(screen.getByText("NIFTY near-month future")).toBeInTheDocument();
    expect(screen.getByText("1D")).toBeInTheDocument();
    // The source badge stays visible next to the title.
    expect(screen.getByText("Live")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Futures" })).toBeInTheDocument();
  });

  it("uses a typographic minus and loss colour for a fall, and mutes zero", () => {
    const { container, rerender } = render(<PageHeader title="X" quote={{ value: "₹142.30", change: -12.5, changePct: -8.07 }} />);
    const chg = () => container.querySelector("[data-page-quote-change]")!;
    expect(chg().textContent).toBe("\u221212.50 (8.07%)");
    expect(chg().className).toContain("text-bearish");
    rerender(<PageHeader title="X" quote={{ value: 1, change: 0, changePct: 0 }} />);
    expect(chg().className).toContain("text-muted-foreground");
  });

  it("holds the line with a placeholder while loading and dashes a non-finite value", () => {
    const { container, rerender } = render(<PageHeader title="X" quote={{ value: "", loading: true }} />);
    expect(screen.getByLabelText("Loading price")).toBeInTheDocument();
    expect(container.querySelector("[data-page-quote-value]")).toBeNull();
    rerender(<PageHeader title="X" quote={{ value: NaN }} />);
    expect(container.querySelector("[data-page-quote-value]")?.textContent).toBe("—");
  });
});

describe("PageHeader title", () => {
  it("renders the sentence-case title as the only h1, as a large title on phones", () => {
    render(<PageHeader title="Max pain & PCR" />);
    const h1 = screen.getByRole("heading", { level: 1, name: "Max pain & PCR" });
    expect(h1.className).toContain("max-sm:text-[30px]");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("keeps the compact 20px title in the quote variant", () => {
    render(<PageHeader title="Futures" quote={{ value: 1 }} />);
    expect(screen.getByRole("heading", { level: 1 }).className).not.toContain("max-sm:text-[30px]");
  });
});
