import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { BasketDrawer } from "./BasketDrawer";
import type { BasketLeg } from "./basket";

function Harness({ onLegs }: { onLegs?: (legs: BasketLeg[]) => void }) {
  const [legs, setLegs] = useState<BasketLeg[]>([{ symbol: "NIFTY", expiry: "2026-12-22", strike: 25000, type: "CE", side: "BUY", lots: 2, premium: 100, iv: null }]);
  return (
    <BasketDrawer
      open
      onOpenChange={() => {}}
      legs={legs}
      onChange={(next) => {
        setLegs(next);
        onLegs?.(next);
      }}
      lotSizeFor={() => 65}
      onSend={() => {}}
    />
  );
}

describe("BasketDrawer", () => {
  it("keeps keyboard focus on the side button after flipping B/S", () => {
    render(<Harness />);
    const btn = screen.getByRole("button", { name: /switch side/ });
    btn.focus();
    fireEvent.click(btn);
    const after = screen.getByRole("button", { name: /^Sell NIFTY 25000 CE; switch side/ });
    expect(after).toBe(btn);
    expect(document.activeElement).toBe(after);
  });

  it("lets the lots field be cleared and retyped, and restores it on blur when left blank", () => {
    let latest: BasketLeg[] = [];
    render(<Harness onLegs={(l) => (latest = l)} />);
    const lots = screen.getByLabelText("Lots") as HTMLInputElement;
    fireEvent.change(lots, { target: { value: "" } });
    expect(lots.value).toBe("");
    fireEvent.change(lots, { target: { value: "7" } });
    expect(lots.value).toBe("7");
    expect(latest[0].lots).toBe(7);
    fireEvent.change(lots, { target: { value: "" } });
    fireEvent.blur(lots);
    expect(lots.value).toBe("7");
    fireEvent.change(lots, { target: { value: "900" } });
    fireEvent.blur(lots);
    expect(lots.value).toBe("500");
    expect(latest[0].lots).toBe(500);
  });
});
