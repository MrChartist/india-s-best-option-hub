import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SymbolCombobox } from "./SymbolCombobox";
import { symbolRank } from "./symbolGroups";

describe("SymbolCombobox", () => {
  it("finds a stock by its company name and closes after the choice", () => {
    const onChange = vi.fn();
    render(<SymbolCombobox label="Symbol" value="NIFTY" onChange={onChange} />);
    fireEvent.click(screen.getByRole("combobox", { name: "Symbol" }));
    fireEvent.change(screen.getByLabelText("Search a stock or index"), { target: { value: "state bank" } });
    fireEvent.click(screen.getByRole("option", { name: "SBIN" }));
    expect(onChange).toHaveBeenCalledWith("SBIN");
    expect(screen.queryByLabelText("Search a stock or index")).not.toBeInTheDocument();
  });

  it("offers what was typed only when the page allows other symbols", () => {
    const onChange = vi.fn();
    render(<SymbolCombobox label="Symbol" value="" onChange={onChange} allowOther />);
    fireEvent.click(screen.getByRole("combobox", { name: "Symbol" }));
    fireEvent.change(screen.getByLabelText("Search a stock or index"), { target: { value: "newco" } });
    fireEvent.click(screen.getByRole("button", { name: "Use NEWCO" }));
    expect(onChange).toHaveBeenCalledWith("NEWCO");
  });

  it("ranks an exact ticker above partial matches", () => {
    expect(symbolRank("NIFTY", "nifty")).toBeGreaterThan(symbolRank("BANKNIFTY", "nifty"));
    expect(symbolRank("HDFCBANK", "hdfc bank")).toBe(1);
    expect(symbolRank("TCS", "wipro")).toBe(0);
  });
});
