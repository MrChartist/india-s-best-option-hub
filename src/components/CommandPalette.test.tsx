import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { __resetPreferencesCache, getPreferences } from "@/lib/preferences";
import { __resetRecentCache, recordPage, recordSymbol } from "@/lib/navPrefs/recent";
import { CommandPalette } from "./CommandPalette";

// cmdk measures its list and scrolls the selected item into view; jsdom has neither.
class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= NoopResizeObserver as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= function scrollIntoView() {};

vi.mock("@/hooks/useMarketData", () => ({ useLiveIndices: () => ({ data: undefined }) }));

let lastLocation = "";
function Probe() {
  const loc = useLocation();
  lastLocation = `${loc.pathname}${loc.search}`;
  return null;
}

function renderPalette(path = "/futures") {
  const onOpenChange = vi.fn();
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="*"
          element={
            <>
              <CommandPalette open onOpenChange={onOpenChange} />
              <Probe />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
  return onOpenChange;
}

describe("CommandPalette customisation", () => {
  beforeEach(() => {
    localStorage.clear();
    __resetPreferencesCache();
    __resetRecentCache();
  });

  it("lists recent pages and symbols first, and opens them", () => {
    recordPage("/journal");
    recordSymbol("INFY");
    renderPalette();
    const recent = screen.getByRole("group", { name: "Recent" });
    const items = within(recent).getAllByRole("option");
    expect(items.map((o) => o.textContent)).toEqual([expect.stringContaining("INFY"), expect.stringContaining("Trade journal")]);
    fireEvent.click(items[0]);
    expect(lastLocation).toBe("/option-chain?symbol=INFY");
  });

  it("pins, then offers to unpin, the current page", () => {
    const onOpenChange = renderPalette("/futures");
    fireEvent.click(screen.getByRole("option", { name: /Pin current page/ }));
    expect(getPreferences().nav.favourites).toEqual(["/futures"]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.getByRole("option", { name: /Unpin current page/ })).toBeInTheDocument();
  });

  it("hides the current page but never offers to hide the dashboard", () => {
    renderPalette("/journal");
    fireEvent.click(screen.getByRole("option", { name: /Hide current page/ }));
    expect(getPreferences().nav.hidden).toEqual(["/journal"]);
    // Hidden pages stay reachable from the palette.
    expect(screen.getByRole("option", { name: /^Trade journal/ })).toBeInTheDocument();
  });

  it("has no hide command on the dashboard", () => {
    renderPalette("/");
    expect(screen.queryByRole("option", { name: /Hide current page/ })).toBeNull();
  });

  it("toggles compact density and opens Personalise", () => {
    renderPalette();
    fireEvent.click(screen.getByRole("option", { name: /Toggle compact density/ }));
    expect(getPreferences().appearance.density).toBe("compact");
    fireEvent.click(screen.getByRole("option", { name: /Open Personalise/ }));
    expect(lastLocation).toBe("/personalise");
  });
});
