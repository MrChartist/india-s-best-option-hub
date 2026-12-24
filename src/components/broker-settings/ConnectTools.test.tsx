import { choose } from "@/test/choose";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mcpSettings } from "@/lib/api/localApi";
import { ConnectTools } from "./ConnectTools";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const leg = { ltp: 100, oi: 1000 };
const META = { source: "dhan", stale: false, marketOpen: false };
const good = (url: string) =>
  url.includes("/option-chain")
    ? { data: { expiry: "2027-01-07", atmStrike: 25000, rows: [{ strike: 25000, ce: leg, pe: { ltp: null, oi: null } }] }, meta: META }
    : { data: { symbol: "NIFTY", expiry: "2027-01-07", spot: 25010.4, pcr: 1.2, maxPain: 25100, atmIv: null, atmStrike: 25000 }, meta: META };

function show(answer: (url: string) => unknown = good, status = 200) {
  const writeText = vi.fn(async () => undefined);
  vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText } }));
  vi.stubGlobal("fetch", vi.fn(async (u: string) => new Response(JSON.stringify(answer(String(u))), { status })));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ConnectTools />
    </QueryClientProvider>,
  );
  return writeText;
}

describe("ConnectTools", () => {
  it("previews real numbers and copies the chosen formula", async () => {
    const writeText = show();
    expect(await screen.findByText("25,010.40")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Ready · data from Dhan · market closed");
    choose(screen.getByLabelText("Index"), "SENSEX");
    fireEvent.click(screen.getByRole("button", { name: "Max pain" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy Max pain formula" }));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("symbol=SENSEX&field=maxPain"));
  });

  it("shows the chain and copies Python code", async () => {
    const writeText = show();
    fireEvent.click(screen.getByRole("button", { name: /Python and CSV/ }));
    expect(await screen.findByText("25,000")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "20" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy Python code" }));
    expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/read_csv\(".*strikes=20&format=csv"\)/));
  });

  it("needs the folder before copying desktop app settings", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: /AI assistant/ }));
    expect(screen.getByRole("button", { name: "Copy setup command" })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Claude Desktop, Cursor" }));
    expect((screen.getByRole("button", { name: "Copy settings" }) as HTMLButtonElement).disabled).toBe(true);
    expect(JSON.parse(mcpSettings("C:\\hub\\")).mcpServers["option-hub"].args).toEqual(["C:\\hub\\server\\tools\\mcp.mjs"]);
    expect(JSON.parse(mcpSettings("/home/me/hub")).mcpServers["option-hub"].args).toEqual(["/home/me/hub/server/tools/mcp.mjs"]);
  });

  it("says why there is no data and shows no numbers", async () => {
    show(() => ({ error: "NO_DATA", reason: "No live option chain for NIFTY right now" }), 502);
    expect(await screen.findByText("No live option chain for NIFTY right now")).toBeTruthy();
    expect(screen.getAllByText("—")).toHaveLength(5);
  });
});
