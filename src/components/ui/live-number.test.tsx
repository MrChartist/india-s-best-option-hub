import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { LiveNumber } from "./live-number";

describe("LiveNumber", () => {
  it("always reads as the exact quoted price and splits off only the digits that changed", () => {
    const { container, rerender } = render(<LiveNumber value={24250} text="24,250.00" />);
    expect(container.textContent).toBe("24,250.00");
    rerender(<LiveNumber value={24251.5} text="24,251.50" />);
    expect(container.textContent).toBe("24,251.50");
    expect(container.querySelector(".inline-block")?.textContent).toBe("1.50");
    // A new length shifts every digit, so the whole number is the changed part.
    rerender(<LiveNumber value={9999} text="9,999.00" />);
    expect(container.querySelector(".inline-block")?.textContent).toBe("9,999.00");
  });
});
