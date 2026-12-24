import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { IdeasControls } from "@/components/ideas/IdeasControls";
import { RunCard } from "@/components/backtest/RunCard";
import { describeRules, testTitle } from "@/components/backtest/describe";
import { AnswerBar } from "@/components/calculators/CalcUi";
import { DEFAULT_SETTINGS } from "@/lib/backtest";
import { analyseStrategy } from "@/lib/strategy/analysis";
import { StrategyHeadline } from "./StrategyHeadline";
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

  it("Calculators pin the answer above the inputs and build only the calculators you open, from a list of questions", () => {
    render(
      <TooltipProvider>
        <MemoryRouter initialEntries={["/calculators"]}>
          <Calculators />
        </MemoryRouter>
      </TooltipProvider>,
    );
    // It opens on a plain list of questions, with no calculator built yet.
    expect(screen.queryByRole("status", { name: "Answer" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /What will this trade cost me/ }));
    expect(within(screen.getByRole("status", { name: "Answer" })).getByText("Total charges")).toBeInTheDocument();
    expect(screen.queryByText("Trading capital")).toBeNull();
    // Detail is one tap away.
    expect(screen.queryByLabelText("Trade date")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Lot size and trade date" }));
    expect(screen.getByLabelText("Lot size")).toBeInTheDocument();
    // The value you typed is still there after a round trip to another calculator.
    fireEvent.change(screen.getByLabelText("Entry price"), { target: { value: "99" } });
    fireEvent.click(screen.getByRole("button", { name: "All calculators" }));
    fireEvent.click(screen.getByRole("button", { name: /How many lots can I take/ }));
    expect(screen.getByLabelText("Trading capital")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "All calculators" }));
    fireEvent.click(screen.getByRole("button", { name: /What will this trade cost me/ }));
    expect(screen.getByLabelText("Entry price")).toHaveValue("99");
  });

  it("the strategy headline says in one sentence when the trade makes money", () => {
    const legs = [
      { id: "a", side: "SELL", type: "CE", strike: 24500, premium: 80 },
      { id: "b", side: "SELL", type: "PE", strike: 24000, premium: 70 },
    ].map((l) => ({ ...l, lots: 1, lotSize: 65, expiry: "2026-12-29", enabled: true, iv: 0.13 })) as unknown as Parameters<typeof analyseStrategy>[0]["legs"];
    const a = analyseStrategy({ legs, spot: 24250, now: new Date("2026-12-24T05:00:00Z"), r: 0.065, q: 0.013, atmIv: 0.13, smile: () => 0.13, roundTrip: true });
    render(
      <TooltipProvider>
        <StrategyHeadline a={a} name="Strangle" subtitle="" symbol="NIFTY" spot={24250} />
      </TooltipProvider>,
    );
    expect(screen.getByText("You make money if NIFTY ends between 23,850 and 24,650 on 29 Dec.")).toBeInTheDocument();
  });

  it("an answer that cannot be worked out shows a dash", () => {
    render(<AnswerBar items={[{ label: "Implied vol", value: "—" }]} />);
    expect(screen.getByText("—")).toBeInTheDocument();
  });
});
