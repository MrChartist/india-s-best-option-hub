import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocalApiCard } from "./LocalApiCard";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const answer = (status: number, body: unknown) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));

describe("LocalApiCard", () => {
  it("copies the Excel formula", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    render(<LocalApiCard />);
    fireEvent.click(screen.getByRole("button", { name: "Copy Excel for Windows" }));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("/api/v1/value?symbol=NIFTY&field=spot"));
  });

  it("shows the price, its source and that the market is closed", async () => {
    answer(200, { data: { spot: 25000.5, pcr: 1.1 }, meta: { source: "dhan", stale: false, marketOpen: false } });
    render(<LocalApiCard />);
    fireEvent.click(screen.getByRole("button", { name: "Test it" }));
    expect(await screen.findByText("NIFTY 25000.5, PCR 1.1, from dhan (market closed)")).toBeTruthy();
  });

  it("shows the proxy's reason, and explains a proxy without the API", async () => {
    answer(502, { error: "NO_DATA", reason: "No live option chain for NIFTY right now" });
    render(<LocalApiCard />);
    fireEvent.click(screen.getByRole("button", { name: "Test it" }));
    expect(await screen.findByText("No live option chain for NIFTY right now")).toBeTruthy();
    answer(404, { error: "Not found" });
    fireEvent.click(screen.getByRole("button", { name: "Test it" }));
    expect(await screen.findByText(/not the desktop app yet/)).toBeTruthy();
  });
});
