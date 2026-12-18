import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PageHeader } from "./PageHeader";
import { touchHitArea } from "@/components/ui/touch-target";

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

describe("PageHeader compact (workspace pages)", () => {
  const desc = "Open interest walls, intraday OI change, buildup and PCR by strike for one expiry.";

  it("keeps a smaller visible h1 on one line with the source tag and actions, and hides the description", () => {
    const { container } = render(
      <PageHeader
        variant="compact"
        title="OI analysis"
        description={desc}
        source={<span>Sample data</span>}
        actions={<button type="button">Refresh</button>}
      />,
    );
    const h1 = screen.getByRole("heading", { level: 1, name: "OI analysis" });
    expect(h1.className).toContain("truncate");
    expect(h1.className).not.toContain("max-sm:text-[30px]");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByText("Sample data")).toBeVisible();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument();
    expect(container.querySelector("[data-page-header]")?.getAttribute("data-variant")).toBe("compact");
    // The description lives in the ⓘ popover, not on the page.
    expect(screen.queryByText(desc)).toBeNull();
  });

  it("opens the ⓘ popover from the keyboard and it contains the description", async () => {
    render(<PageHeader variant="compact" title="OI analysis" description={desc} />);
    const info = screen.getByRole("button", { name: "About OI analysis" });
    // A native, focusable <button>: browsers turn Enter and Space into a click (jsdom does not, so
    // the activation is dispatched as the browser would; the real keys are checked in Playwright).
    expect(info.tagName).toBe("BUTTON");
    expect(info).toHaveAttribute("type", "button");
    expect(info).toHaveAttribute("aria-haspopup", "dialog");
    expect(info).toHaveAttribute("aria-expanded", "false");
    act(() => info.focus());
    expect(info).toHaveFocus();
    fireEvent.keyDown(info, { key: "Enter" });
    fireEvent.click(info);
    expect(info).toHaveAttribute("aria-expanded", "true");
    const dialog = await screen.findByRole("dialog", { name: "About OI analysis" });
    expect(dialog).toHaveTextContent(desc);
    // Escape closes it and returns focus to the ⓘ.
    fireEvent.keyDown(document.activeElement ?? dialog, { key: "Escape" });
    expect(info).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(desc)).toBeNull();
    await waitFor(() => expect(info).toHaveFocus());
  });

  it("opens on tap and has a 44px touch area", async () => {
    render(<PageHeader variant="compact" title="Expiry day" description={<p>A 0DTE command centre.</p>} />);
    const info = screen.getByRole("button", { name: "About Expiry day" });
    expect(info.className).toContain(touchHitArea);
    fireEvent.pointerDown(info, { pointerType: "touch" });
    fireEvent.pointerUp(info, { pointerType: "touch" });
    fireEvent.click(info);
    expect(info).toHaveAttribute("aria-expanded", "true");
    expect(await screen.findByText("A 0DTE command centre.")).toBeInTheDocument();
  });

  it("draws no ⓘ without a description and keeps the quote line, tighter", () => {
    const { container } = render(
      <PageHeader variant="compact" title="Futures & rollover" quote={{ value: 24250.5, change: 120.25, changePct: 0.5, label: "NIFTY near-month future" }} />,
    );
    expect(screen.queryByRole("button", { name: /About/ })).toBeNull();
    expect(container.querySelector("[data-page-quote-value]")?.textContent).toBe("24,250.50");
    expect(container.querySelector("[data-page-quote-value]")?.className).not.toContain("text-num-hero");
    expect(screen.getByText("NIFTY near-month future")).toBeInTheDocument();
  });
});
