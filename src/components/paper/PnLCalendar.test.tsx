import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { PnLCalendar } from "./PnLCalendar";

const bestWorst = () => screen.getByText("Best / worst").nextElementSibling?.textContent;

describe("PnLCalendar", () => {
  it("shows the real best and worst day of an all-loss month", () => {
    render(<PnLCalendar daily={{ "2026-11-03": -5000, "2026-11-04": -1200 }} initialMonth="2026-11" />);
    expect(bestWorst()).toBe("−₹1,200 / −₹5,000");
  });

  it("shows the real best and worst day of an all-win month", () => {
    render(<PnLCalendar daily={{ "2026-11-03": 800, "2026-11-04": 2500 }} initialMonth="2026-11" />);
    expect(bestWorst()).toBe("+₹2,500 / +₹800");
  });

  it("shows a dash when the month has no trading days", () => {
    render(<PnLCalendar daily={{ "2026-10-03": 800 }} initialMonth="2026-11" />);
    expect(bestWorst()).toBe("— / —");
  });
});
