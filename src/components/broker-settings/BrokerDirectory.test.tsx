import { choose } from "@/test/choose";
import type { ReactElement } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { BrokerDirectory } from "./BrokerDirectory";
import { AUTH_COPY, MATRIX_COLUMNS } from "@/lib/brokerDirectory";
import { BrokerKeysCard } from "./BrokerKeysCard";
import { BROKERS, getBrokerInfo, getSavedBrokers, saveBrokerCredentials, wipeAllCredentials, type BrokerInfo } from "@/lib/brokerConfig";

beforeEach(() => {
  wipeAllCredentials();
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

const onOpenDhan = vi.fn();
const renderIt = (ui: ReactElement) => render(<TooltipProvider>{ui}</TooltipProvider>);
const compare = () => fireEvent.click(screen.getByRole("radio", { name: "Compare" }));
const get = (id: string) => getBrokerInfo(id) as BrokerInfo;
// Card-view tests render a few brokers: 41 full cards are slow under coverage instrumentation.
const FEW = ["dhan", "angelone", "samco", "zerodha"].map(get);

describe("BrokerDirectory", () => {
  it("shows a capability matrix of all 41 brokers and filters it by search", () => {
    renderIt(<BrokerDirectory brokers={BROKERS} saved={[]} locked={false} onOpenDhan={onOpenDhan} />);
    expect(screen.getByRole("heading", { name: /all brokers \(41\)/i })).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(41);
    compare();
    const table = screen.getByRole("table");
    // header row + 41 broker rows
    expect(within(table).getAllByRole("row")).toHaveLength(42);
    for (const col of ["Option chain", "Quotes", "Live feed", "Portfolio", "Orders"]) {
      expect(within(table).getByRole("columnheader", { name: col })).toBeInTheDocument();
    }
    expect(screen.getByRole("status")).toHaveTextContent("Showing 41 of 41 brokers");
    for (const name of ["Rupeezy (Vortex)", "ICICI Direct (Breeze)", "Goodwill (GWC)", "Bigul (Bigul Connect)", "Anand Rathi (Algozy, XTS)", "5paisa (XTS)", "Profitmart (ProfitMax API)", "Axis Direct (RAPID APIs)"]) {
      expect(within(table).getByRole("button", { name }), name).toBeInTheDocument();
    }

    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "upstox" } });
    expect(screen.getByRole("status")).toHaveTextContent("Showing 1 of 41 brokers");
    const row = within(screen.getByRole("table")).getAllByRole("row")[1];
    expect(row).toHaveTextContent("Upstox");
    expect(row).toHaveTextContent("OAuth login");
    expect(row).toHaveTextContent("Blocked");
    expect(row).toHaveTextContent("Unverified");

    fireEvent.click(screen.getByRole("button", { name: /clear/i }));
    expect(screen.getByRole("status")).toHaveTextContent("Showing 41 of 41 brokers");
  });

  it("filters by sign-in method and capability, and says when nothing matches", () => {
    renderIt(<BrokerDirectory brokers={BROKERS} saved={[]} locked={false} onOpenDhan={onOpenDhan} />);
    compare();
    choose(screen.getByLabelText("Sign-in method"), AUTH_COPY.sessionLogin.label);
    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    for (const r of rows) expect(r).toHaveTextContent("Session login");
    choose(screen.getByLabelText("Must offer"), MATRIX_COLUMNS.find((c) => c.key === "feed")!.label);
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "no-such-broker" } });
    expect(screen.getByText(/no broker matches/i)).toBeInTheDocument();
  });

  it("opens a broker's card from a tile or the matrix, with its unverified note and session-login hint", async () => {
    renderIt(<BrokerDirectory brokers={FEW} saved={[]} locked={false} onOpenDhan={onOpenDhan} />);
    fireEvent.click(screen.getByRole("button", { name: /Angel One/ }));
    const card = document.getElementById("broker-card-angelone") as HTMLElement;
    expect(card).toBeTruthy();
    expect(within(card).getByText(/^not yet verified with a live account/i)).toBeInTheDocument();
    expect(within(card).getByText(/session login\./i)).toBeInTheDocument();
    expect(within(card).getByText(/PIN \/ MPIN and 6-digit TOTP code/)).toBeInTheDocument();
    fireEvent.keyDown(card, { key: "Escape" });
    await waitFor(() => expect(document.getElementById("broker-card-angelone")).toBeNull());
    compare();
    fireEvent.click(screen.getByRole("button", { name: /SAMCO/i }));
    expect(document.getElementById("broker-card-samco")).toBeTruthy();
    fireEvent.keyDown(document.getElementById("broker-card-samco") as HTMLElement, { key: "Escape" });
    // Dhan's keys live on the Connection tab, not in a second copy here.
    fireEvent.click(await screen.findByRole("button", { name: /^Dhan/ }));
    expect(onOpenDhan).toHaveBeenCalled();
    expect(document.getElementById("broker-card-dhan")).toBeNull();
  });

  it("shows only saved brokers when asked", async () => {
    await saveBrokerCredentials({ brokerId: "samco", values: { apiKey: "k", apiSecret: "s" }, addedAt: "t" });
    renderIt(<BrokerDirectory brokers={FEW} saved={getSavedBrokers()} activeId="samco" locked={false} onOpenDhan={onOpenDhan} />);
    // Saved brokers come first and say which one is in use.
    expect(screen.getAllByRole("listitem")[0]).toHaveTextContent(/SAMCO.*Active/i);
    fireEvent.click(screen.getByLabelText("Saved only"));
    expect(screen.getByRole("status")).toHaveTextContent("Showing 1 of 4 brokers");
  });
});

describe("BrokerKeysCard", () => {
  it("marks Dhan as verified and every other broker as unverified", () => {
    const { unmount } = render(<BrokerKeysCard broker={get("dhan")} isActive={false} disabled={false} />);
    expect(screen.getByText(/verified live/i)).toBeInTheDocument();
    expect(screen.queryByText(/^not yet verified/i)).toBeNull();
    unmount();
    render(<BrokerKeysCard broker={get("kotak")} isActive={false} disabled={false} />);
    expect(screen.getByText(/^not yet verified with a live account/i)).toBeInTheDocument();
  });

  it("needs one complete alternative before saving, then saves", async () => {
    render(<BrokerKeysCard broker={get("groww")} isActive={false} disabled={false} />);
    fireEvent.click(screen.getByRole("button", { name: /save keys/i }));
    await new Promise((r) => setTimeout(r, 10));
    expect(getSavedBrokers()).toEqual([]);
    fireEvent.change(screen.getByLabelText(/^Access Token \(daily\)/), { target: { value: "tok-123" } });
    fireEvent.click(screen.getByRole("button", { name: /save keys/i }));
    await waitFor(() => expect(getSavedBrokers()[0]?.values.accessToken).toBe("tok-123"));
  });

  it("logs out by removing only the broker's own session keys", async () => {
    const values = { apiToken: "t", apiSecret: "s", apiSessionKey: "sess", uid: "u", sessionExpiresAt: String(Date.now() + 60_000) };
    await saveBrokerCredentials({ brokerId: "definedge", values, addedAt: "t" });
    render(<BrokerKeysCard broker={get("definedge")} saved={getSavedBrokers()[0]} isActive disabled={false} />);
    expect(screen.getByText(/logged in until/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /log out/i }));
    await waitFor(() => expect(getSavedBrokers()[0].values).toEqual({ apiToken: "t", apiSecret: "s" }));
  });

  it("asks to unlock when the vault is locked", () => {
    render(<BrokerKeysCard broker={get("zerodha")} isActive={false} disabled />);
    expect(screen.getByText(/unlock the vault/i)).toBeInTheDocument();
  });
});
