import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { createPaperState, guardrailsOf, type Guardrails, type PaperState } from "@/lib/paperTrading";
import { AccountSheet } from "./AccountSheet";

function Harness({ onReset }: { onReset: (capital: number) => void }) {
  const [state, setState] = useState<PaperState>(() => {
    const s = createPaperState();
    return { ...s, settings: { ...s.settings, slippagePct: 0 } };
  });
  return (
    <AccountSheet
      state={state}
      onSettings={(patch) => setState((s) => ({ ...s, settings: { ...s.settings, ...patch } }))}
      onGuardrails={(patch: Partial<Guardrails>) => setState((s) => ({ ...s, settings: { ...s.settings, guardrails: { ...guardrailsOf(s), ...patch } } }))}
      onReset={onReset}
    />
  );
}

function open(onReset = vi.fn()) {
  render(<Harness onReset={onReset} />);
  fireEvent.click(screen.getByRole("button", { name: /Account/ }));
  return onReset;
}

describe("AccountSheet", () => {
  it("does not allow resetting the account below the ₹10,000 minimum", () => {
    open();
    const capital = screen.getByLabelText("Virtual capital (₹)") as HTMLInputElement;
    fireEvent.change(capital, { target: { value: "5" } });
    expect(screen.getByRole("button", { name: /Reset account/ })).toBeDisabled();
    expect(capital).toHaveAttribute("aria-invalid", "true");
    fireEvent.change(capital, { target: { value: "" } });
    expect(screen.getByRole("button", { name: /Reset account/ })).toBeDisabled();
    fireEvent.change(capital, { target: { value: "20000" } });
    expect(screen.getByRole("button", { name: /Reset account/ })).toBeEnabled();
  });

  it("shows the fallback in a cleared field even when the value was already the fallback", () => {
    open();
    const slip = screen.getByLabelText(/Slippage/) as HTMLInputElement;
    expect(slip.value).toBe("0");
    fireEvent.change(slip, { target: { value: "" } });
    fireEvent.blur(slip);
    expect(slip.value).toBe("0");
    const risk = screen.getByLabelText(/Max loss per trade/) as HTMLInputElement;
    fireEvent.change(risk, { target: { value: "" } });
    fireEvent.blur(risk);
    expect(risk.value).toBe("2");
  });

  it("still lets the daily loss cap be cleared to turn it off", () => {
    open();
    const cap = screen.getByLabelText(/Daily loss cap/) as HTMLInputElement;
    fireEvent.change(cap, { target: { value: "" } });
    fireEvent.blur(cap);
    expect(cap.value).toBe("");
  });
});
