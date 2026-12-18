import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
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
  it("switches a leg with the Buy / Sell tabs, by click or arrow keys, keeping focus on the tabs", () => {
    let latest: BasketLeg[] = [];
    render(<Harness onLegs={(l) => (latest = l)} />);
    const group = screen.getByRole("radiogroup", { name: "Side for NIFTY 25000 CE" });
    const buy = within(group).getByRole("radio", { name: "Buy" });
    expect(buy).toHaveAttribute("aria-checked", "true");
    buy.focus();
    fireEvent.keyDown(buy, { key: "ArrowRight" });
    expect(latest[0].side).toBe("SELL");
    const sell = within(screen.getByRole("radiogroup", { name: "Side for NIFTY 25000 CE" })).getByRole("radio", { name: "Sell" });
    expect(sell).toHaveAttribute("aria-checked", "true");
    expect(document.activeElement).toBe(sell);
    fireEvent.click(within(group).getByRole("radio", { name: "Buy" }));
    expect(latest[0].side).toBe("BUY");
    expect(screen.getByLabelText("NIFTY basket preview")).toHaveTextContent(/Charges approx\./);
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
