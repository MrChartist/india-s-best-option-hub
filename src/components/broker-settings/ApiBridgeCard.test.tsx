import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ApiBridgeCard } from "./ApiBridgeCard";
import { API_BRIDGE_ID, getActiveBroker, getSavedBrokers, saveBrokerCredentials, wipeAllCredentials } from "@/lib/brokerConfig";

const answer = (body: unknown) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } })));

beforeEach(() => wipeAllCredentials());
afterEach(() => vi.unstubAllGlobals());

describe("ApiBridgeCard", () => {
  it("connects in one click with the address filled in, and becomes the active source", async () => {
    await saveBrokerCredentials({ brokerId: "zerodha", values: { apiKey: "k", accessToken: "t" }, addedAt: "2026-12-23T00:00:00Z" });
    answer({ status: "success", message: "API Bridge 2.0.0 connected through zerodha" });
    render(<ApiBridgeCard isActive={false} disabled={false} />);
    expect(screen.getByLabelText("Bridge address")).toHaveValue("http://127.0.0.1:4300");
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(await screen.findByText(/connected through zerodha/)).toBeInTheDocument();
    await waitFor(() => expect(getActiveBroker()?.brokerId).toBe(API_BRIDGE_ID));
    expect(getSavedBrokers()).toHaveLength(2);
  });

  it("saves nothing when the check fails, and says why", async () => {
    answer({ status: "error", message: "The API Bridge is in demo mode, so its prices are samples." });
    render(<ApiBridgeCard isActive={false} disabled={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(await screen.findByText(/demo mode/)).toBeInTheDocument();
    expect(getSavedBrokers()).toEqual([]);
  });

  it("asks for the vault to be unlocked first, and shows no developer wording", () => {
    render(<ApiBridgeCard isActive={false} disabled />);
    expect(screen.getByText(/Unlock the vault/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Connect" })).toBeNull();
    expect(document.body).not.toHaveTextContent(/API_BRIDGE_|PROXY_|npm run/);
  });

  it("can be removed", async () => {
    const saved = { brokerId: API_BRIDGE_ID, values: { baseUrl: "http://127.0.0.1:4300", apiKey: "" }, addedAt: "2026-12-23T00:00:00Z", isActive: true };
    await saveBrokerCredentials(saved);
    render(<ApiBridgeCard saved={saved} isActive disabled={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove API Bridge" }));
    await waitFor(() => expect(getSavedBrokers()).toEqual([]));
  });
});
