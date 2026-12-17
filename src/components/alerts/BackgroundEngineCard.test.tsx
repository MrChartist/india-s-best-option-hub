import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BackgroundEngineCard } from "./BackgroundEngineCard";
import { engineStore, type EngineStatus } from "@/lib/alerts/serverEngine";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }) }));

const TOKEN = "123456789:AAH-very_secret_token_value_0123456789xyz";

function status(over: Partial<EngineStatus> = {}): EngineStatus {
  return {
    available: true,
    enabled: true,
    running: true,
    intervalSec: 30,
    window: { open: false, reason: "Market closed (09:15–15:30 IST)", istDate: "2026-12-17" },
    lastEvalAt: null,
    lastFireAt: null,
    lastError: null,
    alerts: { syncedAt: Date.parse("2026-12-17T05:00:00Z"), rules: 3, evaluated: 2, browserOnly: 1, browserOpen: true },
    paper: { syncedAt: null, positions: 0, orders: 0, pendingFills: 0, browserOpen: false },
    telegram: { configured: false },
    webhook: { configured: false, enabled: false, host: null },
    ...over,
  };
}

const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => ({ data, meta: { source: "engine", asOf: 0 } }) }) as Response;

/** A fake proxy: routes → handlers. Records every call. */
function fakeProxy(routes: Record<string, (init?: RequestInit) => Response | Promise<Response>>) {
  const calls: Array<{ route: string; init?: RequestInit }> = [];
  const f = vi.fn(async (url: string, init?: RequestInit) => {
    const route = url.split("/api/x/engine/")[1]?.split("?")[0] ?? "";
    calls.push({ route, init });
    const h = routes[route];
    return h ? h(init) : ({ ok: false, status: 404, json: async () => ({}) } as Response);
  });
  vi.stubGlobal("fetch", f);
  return calls;
}

beforeEach(() => {
  engineStore.resetForTests();
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe("Background alerts card", () => {
  it("says plainly when there is no proxy", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    render(<BackgroundEngineCard />);
    expect(await screen.findByTestId("engine-unavailable")).toHaveTextContent(/need the local proxy/);
    expect(screen.getByText("Unavailable")).toBeInTheDocument();
  });

  it("says plainly when the desktop build's native proxy has no engine", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 501, json: async () => ({ code: "ENGINE_NOT_PORTED", meta: { reason: "Run the Node proxy" } }) }) as Response));
    render(<BackgroundEngineCard />);
    expect(await screen.findByTestId("engine-unavailable")).toHaveTextContent(/need the desktop\/Node proxy/);
  });

  it("shows on/off, last sync and the empty log, and toggles the engine", async () => {
    const calls = fakeProxy({
      status: () => ok(status()),
      log: () => ok({ entries: [], next: null }),
      enable: (init) => ok(status({ enabled: JSON.parse(String(init?.body)).enabled })),
    });
    render(<BackgroundEngineCard />);
    expect(await screen.findByText("On")).toBeInTheDocument();
    expect(screen.getByTestId("engine-last-sync")).not.toHaveTextContent("never");
    expect(screen.getByText("2 of 3")).toBeInTheDocument();
    expect(screen.getByText(/1 rule \(flow prints/)).toBeInTheDocument();
    expect(await screen.findByTestId("engine-log-empty")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch", { name: "Run alerts in the background" }));
    await waitFor(() => expect(calls.some((c) => c.route === "enable")).toBe(true));
    expect(await screen.findByText("Off")).toBeInTheDocument();
  });

  it("posts the Telegram token to the proxy, clears it from the form and never stores it", async () => {
    let configured = false;
    const calls = fakeProxy({
      status: () => ok(status({ telegram: configured ? { configured: true, chat: "…7890" } : { configured: false } })),
      log: () => ok({ entries: [], next: null }),
      telegram: () => {
        configured = true;
        return ok(status({ telegram: { configured: true, chat: "…7890" } }));
      },
      "telegram/test": () => ok({ ok: true }),
    });
    render(<BackgroundEngineCard />);
    const tokenInput = await screen.findByLabelText("Bot token");
    expect(tokenInput).toHaveAttribute("type", "password");
    fireEvent.change(tokenInput, { target: { value: TOKEN } });
    fireEvent.change(screen.getByLabelText("Chat id"), { target: { value: "-1001234567890" } });
    fireEvent.click(screen.getByRole("button", { name: "Save to proxy" }));
    expect(await screen.findByTestId("telegram-status")).toHaveTextContent("Connected to chat …7890");
    const save = calls.find((c) => c.route === "telegram");
    expect(JSON.parse(String(save?.init?.body))).toEqual({ token: TOKEN, chatId: "-1001234567890" });
    // Nothing secret left in the page or in browser storage.
    expect(document.body.innerHTML).not.toContain(TOKEN.split(":")[1]);
    expect(JSON.stringify({ ...localStorage })).not.toContain(TOKEN.split(":")[1]);
    fireEvent.click(screen.getByRole("button", { name: /Send test message/ }));
    await waitFor(() => expect(calls.some((c) => c.route === "telegram/test")).toBe(true));
  });

  it("lists what fired in the background with its delivery", async () => {
    fakeProxy({
      status: () => ok(status({ telegram: { configured: true, chat: "…7890" } })),
      log: () =>
        ok({
          entries: [
            { seq: 1, id: "p:1", kind: "alert", ruleId: "p", symbol: "NIFTY", ts: Date.now(), title: "NIFTY crossed above 25,000", message: "Last 25,010.", tone: "bullish", delivery: { telegram: "sent", webhook: "rate-limited" }, browserOpen: false },
          ],
          next: null,
        }),
    });
    render(<BackgroundEngineCard />);
    expect(await screen.findByText("NIFTY crossed above 25,000")).toBeInTheDocument();
    expect(screen.getByText("Telegram: sent")).toBeInTheDocument();
    expect(screen.getByText("Webhook: rate-limited")).toBeInTheDocument();
    expect(screen.getByText(/app closed/)).toBeInTheDocument();
  });
});
