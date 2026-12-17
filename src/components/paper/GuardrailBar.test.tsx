import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { DEFAULT_GUARDRAILS } from "@/lib/paperTrading";
import { GuardrailBar } from "./GuardrailBar";

const killSwitch = { at: Date.now(), until: Date.now() + 3_600_000, reason: "Daily loss cap reached" };

function renderBar(capReached: boolean) {
  const onRelease = vi.fn();
  render(<GuardrailBar guardrails={DEFAULT_GUARDRAILS} todayPnl={-12_000} killSwitch={killSwitch} killActive openPositions={0} capReached={capReached} onKill={vi.fn()} onRelease={onRelease} />);
  return onRelease;
}

describe("GuardrailBar kill switch release", () => {
  it("disables the release and says why while the daily loss cap is breached", () => {
    const onRelease = renderBar(true);
    const btn = screen.getByRole("button", { name: "Release kill switch" });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAccessibleDescription(/Daily loss cap reached/);
    fireEvent.click(btn);
    expect(onRelease).not.toHaveBeenCalled();
  });

  it("allows the release when the switch was turned on by hand", () => {
    const onRelease = renderBar(false);
    const btn = screen.getByRole("button", { name: "Release kill switch" });
    expect(btn).toBeEnabled();
    fireEvent.click(btn);
    expect(onRelease).toHaveBeenCalledTimes(1);
  });
});
