import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { ActionBar, PANIC_GROUP_CLASS } from "./ActionBar";
import { DayRangeMeter } from "./DayRangeMeter";
import { TradingLockBanner } from "./TradingLockBanner";
import { LOCK_STATES } from "../lib/panicApi";
import { MemoryRouter } from "react-router-dom";
import { TerminalHeaderBar } from "./TerminalHeaderBar";

function renderBar(over: Partial<React.ComponentProps<typeof ActionBar>> = {}) {
  const props = {
    armState: "SAFE" as const, busy: false, panicBusy: false, awaitingCloseAllConfirm: false,
    onBuyCall: vi.fn(), onSellCall: vi.fn(), onBuyPut: vi.fn(), onSellPut: vi.fn(),
    onCloseAll: vi.fn(), onCancelAll: vi.fn(), onRefresh: vi.fn(),
    ...over,
  };
  render(<ActionBar {...props} />);
  return props;
}

describe("ActionBar layout", () => {
  it("puts the panic exits in their own group container, apart from every order button", () => {
    renderBar();
    const panic = screen.getByRole("group", { name: "Panic exits" });
    expect(panic).toHaveAttribute("data-testid", "oneclick-panic-group");
    for (const cls of PANIC_GROUP_CLASS.split(" ")) expect(panic).toHaveClass(cls);
    // Stacks on phones, one row from sm; tinted and bordered so it reads as a separate zone.
    expect(panic).toHaveClass("flex-col", "sm:flex-row", "rounded-xl", "border", "p-2");

    const panicButtons = within(panic).getAllByRole("button");
    expect(panicButtons.map((b) => b.textContent)).toEqual([
      expect.stringContaining("Close all positions"),
      expect.stringContaining("Cancel all orders"),
    ]);
    // No order button lives inside the panic group, and no panic button inside an order group.
    expect(within(panic).queryByRole("button", { name: /buy|sell/i })).toBeNull();
    for (const name of ["Call orders", "Put orders"]) {
      const g = screen.getByRole("group", { name });
      expect(within(g).getAllByRole("button")).toHaveLength(2);
      expect(g.contains(panic)).toBe(false);
      expect(panic.contains(g)).toBe(false);
    }
  });

  it("never uses the shrink-to-zero middle group that let order buttons draw over F6/F7", () => {
    renderBar();
    const bar = screen.getByTestId("oneclick-action-bar");
    expect(bar.querySelector(".min-w-0.flex-1")).toBeNull();
    expect(bar).toHaveClass("grid", "grid-cols-1", "sm:grid-cols-2");
  });

  it("gives phones 44px full-width panic buttons in the destructive style", () => {
    renderBar();
    for (const name of [/Close all positions/, /Cancel all orders/]) {
      const b = screen.getByRole("button", { name });
      expect(b).toHaveClass("max-sm:h-11", "max-sm:w-full", "max-sm:bg-destructive", "text-bearish");
    }
  });

  it("uses sentence-case labels and keeps the shortcut keys", () => {
    renderBar();
    expect(screen.getByRole("button", { name: /^Close all positions\s*F6$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Cancel all orders\s*F7$/ })).toBeInTheDocument();
    for (const n of ["Sell call", "Buy call", "Buy put", "Sell put"]) {
      expect(screen.getByRole("button", { name: new RegExp(`^${n}`) })).toBeInTheDocument();
    }
  });

  it("keeps F6/F7 clickable while unarmed and order buttons disabled (behaviour unchanged)", () => {
    const p = renderBar();
    fireEvent.click(screen.getByRole("button", { name: /Close all positions/ }));
    fireEvent.click(screen.getByRole("button", { name: /Cancel all orders/ }));
    expect(p.onCloseAll).toHaveBeenCalledTimes(1);
    expect(p.onCancelAll).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /^Buy call/ })).toBeDisabled();
  });

  it("shows the confirm copy while F6 awaits its second press", () => {
    renderBar({ awaitingCloseAllConfirm: true });
    expect(screen.getByRole("button", { name: /Press F6 again to confirm/ })).toBeInTheDocument();
  });
});

describe("1Cliq copy with missing values", () => {
  it("shows one quiet day-range label instead of 'L: — … — :H'", () => {
    const { container } = render(<DayRangeMeter low={null} high={null} current={null} />);
    expect(container.textContent).toContain("Day range —");
    expect(container.textContent).not.toMatch(/L:|:H/);
  });

  it("labels known ends as Low and High", () => {
    const { container } = render(<DayRangeMeter low={100} high={120.5} current={110} />);
    expect(container.textContent).toContain("Low 100.00");
    expect(container.textContent).toContain("High 120.50");
  });

  it("drops 'since unknown' when the lock has no timestamp", () => {
    render(
      <TradingLockBanner
        lock={{ state: LOCK_STATES.LOCKED_BY_ENGINE_FAULT, since: null, meta: null }}
        isLossTriggered={false} busy={false} unlockError={null}
        onUnlockDirect={vi.fn()} onRequestUnlock={vi.fn()}
      />,
    );
    const alert = screen.getByRole("alert");
    expect(alert.textContent).not.toMatch(/since/i);
    expect(alert.textContent).toContain("Engine could not confirm its own state");
  });

  it("shows the lock time in IST when it is known", () => {
    render(
      <TradingLockBanner
        lock={{ state: LOCK_STATES.LOCKED_BY_USER, since: Date.UTC(2026, 11, 17, 4, 0, 9), meta: null }}
        isLossTriggered={false} busy={false} unlockError={null}
        onUnlockDirect={vi.fn()} onRequestUnlock={vi.fn()}
      />,
    );
    expect(screen.getByRole("alert").textContent).toContain("since 09:30:09 IST");
  });
});

describe("1Cliq header clock", () => {
  it("uses the IST date and time formatters, not the dd/mm/yyyy locale string", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 11, 17, 21, 25, 53));
    try {
      const { container } = render(
        <MemoryRouter><TerminalHeaderBar feedConnected={false} onShowHelp={vi.fn()} /></MemoryRouter>,
      );
      expect(container.textContent).toContain("18 Dec 2026 · 02:55:53 IST");
      expect(container.textContent).not.toContain("18/12/2026");
    } finally {
      vi.useRealTimers();
    }
  });
});
