import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { IdeasControls } from "@/components/ideas/IdeasControls";
import { RunCard } from "@/components/backtest/RunCard";
import { describeRules, testTitle } from "@/components/backtest/describe";
import { AnswerBar } from "@/components/calculators/CalcUi";
import { DEFAULT_SETTINGS } from "@/lib/backtest";
import Calculators from "@/pages/Calculators";

const real = window.matchMedia;
beforeEach(() => {
  window.matchMedia = ((q: string) => ({ matches: q.includes("639px"), media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false, onchange: null })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  window.matchMedia = real;
});

vi.mock("@/hooks/useMarketData", () => ({
  useLiveIndices: () => ({ data: { data: [], isLive: false, source: "none", asOf: 0, stale: true }, isLoading: false }),
}));

describe("phone layouts of the strategy pages", () => {
  it("Ideas keeps risk and margin behind one Filters button that counts what is on", () => {
    const onChange = vi.fn();
    render(<IdeasControls symbol="NIFTY" expiry="" expiries={[]} settings={{ symbol: "NIFTY", expiry: null, definedRiskOnly: true, maxMargin: null }} onChange={onChange} />);
    expect(screen.queryByRole("switch")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Filters, 1 on" }));
    fireEvent.click(screen.getByRole("switch", { name: "Defined risk only" }));
    expect(onChange).toHaveBeenCalledWith({ definedRiskOnly: false });
  });

  it("Backtest shows the rules in words with Run beside them, and the form in a sheet", () => {
    const onRun = vi.fn();
    render(<RunCard title={testTitle(DEFAULT_SETTINGS)} rules={describeRules(DEFAULT_SETTINGS)} busy={false} onRun={onRun} onCancel={vi.fn()} sheetTitle="Backtest rules" form={(close) => <button onClick={close}>form</button>} />);
    expect(within(screen.getByRole("list", { name: "Rules" })).getAllByRole("listitem").length).toBeGreaterThan(3);
    fireEvent.click(screen.getByRole("button", { name: "Run backtest" }));
    expect(onRun).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Edit rules" }));
    fireEvent.click(screen.getByRole("button", { name: "form" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("describes rules with no exits as held to expiry", () => {
    expect(describeRules({ ...DEFAULT_SETTINGS, profitPct: null, stopPct: null, maxDaysHeld: null, exitDte: null })).toContainEqual({ label: "Exit", value: "Hold to expiry" });
  });

  it("Calculators pin the answer above the inputs and build only the calculators you open", () => {
    render(
      <TooltipProvider>
        <MemoryRouter initialEntries={["/calculators"]}>
          <Calculators />
        </MemoryRouter>
      </TooltipProvider>,
    );
    expect(within(screen.getByRole("status", { name: "Answer" })).getByText("Total charges")).toBeInTheDocument();
    expect(document.querySelector('[aria-label="Position size"][role="tab"]')).not.toBeNull();
    expect(screen.queryByText("Trading capital")).toBeNull();
    // The value you typed is still there after a round trip to another calculator.
    fireEvent.change(screen.getByLabelText("Entry premium"), { target: { value: "99" } });
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Position size" }), { button: 0 });
    expect(screen.getByLabelText("Trading capital")).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Charges" }), { button: 0 });
    expect(screen.getByLabelText("Entry premium")).toHaveValue("99");
  });

  it("an answer that cannot be worked out shows a dash", () => {
    render(<AnswerBar items={[{ label: "Implied vol", value: "—" }]} />);
    expect(screen.getByText("—")).toBeInTheDocument();
  });
});
