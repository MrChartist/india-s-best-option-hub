import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SnapshotRecorderCard } from "./SnapshotRecorderCard";
import { formatBytes, parseSymbolList, unlockedPatch } from "@/lib/history/recorderConfig";

// Radix Switch measures itself with ResizeObserver, which jsdom does not provide.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as unknown as { ResizeObserver: typeof ResizeObserverStub }).ResizeObserver ??= ResizeObserverStub;

const payload = (over: Record<string, unknown> = {}) => ({
  data: {
    config: { enabled: true, symbols: ["NIFTY", "SENSEX"], intervalSec: 90, expiries: 1, retentionDays: 30 },
    locked: { enabled: false, symbols: false, intervalSec: true, expiries: false, retentionDays: false },
    lockedBy: { intervalSec: "RECORD_INTERVAL_SEC" },
    saved: true,
    savedAt: null,
    running: true,
    lastWriteAt: null,
    lastError: null,
    limits: { symbols: { max: 10 }, intervalSec: { min: 60, max: 180 }, expiries: { min: 1, max: 3 }, retentionDays: { min: 1, max: 365 } },
    disk: { bytes: 5 * 1024 * 1024, files: 12, symbols: [{ symbol: "NIFTY", bytes: 5 * 1024 * 1024, files: 12, from: "2026-12-01", to: "2026-12-16" }] },
    ivHistory: { enabled: true, symbols: 2, since: "2026-11-02", until: "2026-12-16", retentionDays: 730, minDaysForRank: 60, perSymbol: [] },
    ...over,
  },
  meta: { source: "cache", asOf: 1, stale: false },
});
const ok = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

afterEach(() => vi.unstubAllGlobals());

describe("SnapshotRecorderCard", () => {
  it("shows settings, disk use, IV history and the env lock; saves only unlocked fields", async () => {
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => (init?.method === "POST" ? ok(payload({ config: { ...payload().data.config, symbols: ["NIFTY", "BANKNIFTY"] } })) : ok(payload())));
    vi.stubGlobal("fetch", fetchMock);
    render(<SnapshotRecorderCard />);

    const symbols = await screen.findByLabelText("Symbols");
    expect(symbols).toHaveValue("NIFTY, SENSEX");
    expect(screen.getByLabelText("Interval")).toBeDisabled();
    expect(screen.getByText(/Fixed in the proxy's start-up settings/)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/RECORD_|npm run/);
    expect(screen.getByLabelText("Retention (days)")).not.toBeDisabled();
    expect(screen.getByText(/5\.0 MB · 12 day files/)).toBeInTheDocument();
    expect(screen.getByText(/IV history: 2 symbols, since/)).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Record chains" })).toBeChecked();

    fireEvent.change(symbols, { target: { value: "nifty, banknifty" } });
    fireEvent.click(screen.getByRole("button", { name: /save on proxy/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toMatch(/\/api\/x\/recorder\/config$/);
    const sent = JSON.parse(String(init?.body));
    expect(sent).toEqual({ enabled: true, symbols: ["NIFTY", "BANKNIFTY"], expiries: 1, retentionDays: 30 });
    expect(sent).not.toHaveProperty("intervalSec");
  });

  it("explains a native proxy, a forbidden client and a missing proxy", async () => {
    vi.stubGlobal("fetch", vi.fn(() => ok({ data: null, code: "RECORDER_CONFIG_NOT_PORTED", meta: { reason: "x" } }, 501)));
    const a = render(<SnapshotRecorderCard />);
    expect(await screen.findByText(/desktop app cannot manage recorder settings/)).toBeInTheDocument();
    a.unmount();
    vi.stubGlobal("fetch", vi.fn(() => ok({ data: null, code: "FORBIDDEN", meta: { reason: "x" } }, 403)));
    const b = render(<SnapshotRecorderCard />);
    expect(await screen.findByText(/only be changed from this computer/)).toBeInTheDocument();
    b.unmount();
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))));
    render(<SnapshotRecorderCard />);
    expect(await screen.findByText(/proxy is not running/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Setup guide/ })).toHaveAttribute("target", "_blank");
    expect(document.body).not.toHaveTextContent(/RECORD_|npm run|PROXY_TRUSTED_NETS/);
  });
});

describe("recorder config helpers", () => {
  it("parses symbol lists, drops locked fields and formats bytes", () => {
    expect(parseSymbolList("nifty, BANKNIFTY;nifty  M&M bad!")).toEqual({ symbols: ["NIFTY", "BANKNIFTY", "M&M"], invalid: ["BAD!"] });
    expect(unlockedPatch({ enabled: true, intervalSec: 90, retentionDays: 5 }, { intervalSec: true })).toEqual({ enabled: true, retentionDays: 5 });
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
  });
});
