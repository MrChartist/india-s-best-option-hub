import { cloneElement, type ReactElement } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { toISTDate } from "@/lib/options";
import type { ChainSnapshot } from "@/lib/snapshotStore";
import { DEFAULT_SETTINGS, SHARE_PARAM, encodeShareState } from "@/lib/backtest";
import Backtest from "@/pages/Backtest";

const load = vi.hoisted(() => ({ snapshots: [] as ChainSnapshot[], symbolsRecorded: [] as string[] }));

vi.mock("@/lib/backtest/intradayData", () => ({
  loadIntradaySnapshots: async () => ({ snapshots: load.snapshots, symbolsRecorded: load.symbolsRecorded, days: 0 }),
  intradayAvailability: async () => ({ days: load.snapshots.length > 0 ? 1 : 0, symbolsRecorded: load.symbolsRecorded }),
}));

vi.mock("recharts", async (importOriginal) => {
  const mod = await importOriginal<typeof import("recharts")>();
  return { ...mod, ResponsiveContainer: ({ children }: { children: ReactElement }) => cloneElement(children, { width: 800, height: 300 }) };
});

beforeAll(() => {
  if (!("ResizeObserver" in window)) {
    class RO {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    Object.defineProperty(window, "ResizeObserver", { value: RO, configurable: true, writable: true });
    Object.defineProperty(globalThis, "ResizeObserver", { value: RO, configurable: true, writable: true });
  }
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
});

function setViewport(width: number) {
  Object.defineProperty(window, "innerWidth", { value: width, configurable: true, writable: true });
  window.dispatchEvent(new Event("resize"));
}

/** A full 09:15–15:30 day of one-minute snapshots on a flat index. */
function recordedDay(date: string, expiry: string): ChainSnapshot[] {
  const out: ChainSnapshot[] = [];
  for (let m = 555; m <= 930; m++) {
    const ts = toISTDate(date, `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`).getTime();
    const tv = 60 * Math.sqrt(Math.max(1, 930 - m) / 375);
    const rows: ChainSnapshot["rows"] = [];
    for (let K = 24_600; K <= 25_400; K += 50) {
      const t = Math.round(tv * Math.exp(-Math.abs(25_000 - K) / 200) * 20) / 20;
      rows.push({ strike: K, side: "CE", ltp: Math.max(0.05, Math.max(25_000 - K, 0) + t), oi: 0, vol: 0, iv: 0, bid: 0, ask: 0 });
      rows.push({ strike: K, side: "PE", ltp: Math.max(0.05, Math.max(K - 25_000, 0) + t), oi: 0, vol: 0, iv: 0, bid: 0, ask: 0 });
    }
    out.push({ id: `NIFTY|${expiry}|${ts}`, symbol: "NIFTY", expiry, ts, spot: 25_000, rows });
  }
  return out;
}

function renderPage(path = "/backtest") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <TooltipProvider>
        <Backtest />
      </TooltipProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
  load.snapshots = [];
  load.symbolsRecorded = [];
});

afterEach(() => {
  cleanup();
  setViewport(1024);
});

const VIEWPORTS = [
  ["desktop", 1280],
  ["phone (375 px)", 375],
] as const;

describe.each(VIEWPORTS)("Backtest page at %s", (_name, width) => {
  beforeEach(() => setViewport(width));

  it("runs a daily sample backtest with summary, in-sample warning, monthly heatmap, sweep and trade cards", async () => {
    localStorage.setItem("mc_backtest_mode_v1", JSON.stringify("daily"));
    localStorage.setItem("mc_backtest_v1", JSON.stringify({ ...DEFAULT_SETTINGS, data: "sample", months: 3 }));
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Backtester" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Run backtest/ }));
    await screen.findByRole("list", { name: "Backtest summary" }, { timeout: 20_000 });
    expect(screen.getAllByText("Sample data").length).toBeGreaterThan(0);
    expect(screen.getByText("In-sample only.")).toBeInTheDocument();
    expect(screen.getByText("Avg win / loss")).toBeInTheDocument();
    // Trades render twice: cards for phones and a table for wider screens (CSS picks one).
    expect(screen.getByRole("list", { name: /Backtest trades for NIFTY/ })).toHaveClass("sm:hidden");
    expect(screen.getByRole("region", { name: "Backtest trades" })).toHaveClass("hidden", "sm:block");
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Monthly" }), { button: 0 });
    fireEvent.click(screen.getByRole("tab", { name: "Monthly" }));
    await waitFor(() => expect(screen.getAllByRole("listitem", { name: /2026: / }).length).toBeGreaterThan(0));
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Sweep" }), { button: 0 });
    fireEvent.click(screen.getByRole("tab", { name: "Sweep" }));
    expect(await screen.findByRole("button", { name: /Run 36 backtests/ })).toBeInTheDocument();
  }, 40_000);

  it("shows how to record snapshots and no results when the device has none", async () => {
    localStorage.setItem("mc_backtest_mode_v1", JSON.stringify("intraday"));
    load.symbolsRecorded = ["BANKNIFTY"];
    renderPage();
    expect(screen.getByText("On-device snapshots")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "No NIFTY snapshots on this device yet" })).toBeInTheDocument();
    const run = screen.getByRole("button", { name: /Run intraday backtest/ });
    expect(run).toBeDisabled();
    expect(run).toHaveAccessibleDescription(/Nothing to replay: this device has no NIFTY snapshots yet/);
    expect(screen.getByRole("link", { name: "setup guide" })).toHaveAttribute("href", expect.stringMatching(/#quick-start$/));
    expect(document.body).not.toHaveTextContent(/RECORD_|npm run/);
    expect(screen.getByRole("link", { name: /Snapshot recorder history/ })).toHaveAttribute("href", "/broker-settings");
    expect(screen.getByText(/recordings for BANKNIFTY/)).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Backtest summary" })).toBeNull();
  });

  it("runs an intraday backtest on recorded snapshots and lists the coverage", async () => {
    localStorage.setItem("mc_backtest_mode_v1", JSON.stringify("intraday"));
    load.snapshots = [...recordedDay("2026-02-09", "2026-02-10"), ...recordedDay("2026-02-10", "2026-02-10").filter((s, i) => i < 100 || i > 130)];
    renderPage();
    await waitFor(() => expect(screen.getByRole("button", { name: /Run intraday backtest/ })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: /Run intraday backtest/ }));
    const cov = await screen.findByRole("region", { name: "Data coverage" });
    expect(within(cov).getByText("Gap in recording")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Backtest summary" })).toBeInTheDocument();
    const cards = screen.getByRole("list", { name: /Backtest trades for NIFTY/ });
    expect(within(cards).getByText(/09:20 → 15:15/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Export CSV/ })).toBeInTheDocument();
  });
});

describe("share links", () => {
  it("opens the page with shared settings", () => {
    const link = encodeShareState({ mode: "daily", daily: { ...DEFAULT_SETTINGS, symbol: "BANKNIFTY", data: "sample" } });
    renderPage(`/backtest?${SHARE_PARAM}=${link}`);
    expect(screen.getByRole("radio", { name: "Daily (EOD)" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("combobox", { name: "Underlying" })).toHaveTextContent("BANKNIFTY");
  });
});
