import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { SidebarProvider } from "@/components/ui/sidebar";
import { useSidebar } from "@/components/ui/sidebar-context";
import { prefetchRoute } from "@/lib/routes";
import { __resetPreferencesCache, getPreferences } from "@/lib/preferences";
import { MobileTabBar, MobileTabsEditor } from "./MobileTabBar";

vi.mock("@/lib/routes", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/routes")>();
  return { ...actual, prefetchRoute: vi.fn() };
});

function OpenState() {
  const { openMobile } = useSidebar();
  return <span data-testid="open">{String(openMobile)}</span>;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SidebarProvider>
        <MobileTabBar />
        <OpenState />
      </SidebarProvider>
    </MemoryRouter>,
  );
}

function storeTabs(mobileTabs: unknown) {
  localStorage.setItem("mc_prefs_v1", JSON.stringify({ nav: { favourites: [], hidden: [], mobileTabs } }));
  __resetPreferencesCache();
}

describe("MobileTabBar", () => {
  beforeEach(() => {
    localStorage.clear();
    __resetPreferencesCache();
  });

  it("links the four main pages and marks the current one", () => {
    renderAt("/option-chain");
    const nav = screen.getByRole("navigation", { name: "Quick navigation" });
    const links = nav.querySelectorAll("a");
    expect([...links].map((a) => a.getAttribute("href"))).toEqual(["/", "/option-chain", "/futures", "/strategy-builder"]);
    expect(screen.getByRole("link", { name: /Chain/ })).toHaveAttribute("aria-current", "page");
  });

  it("shows the tabs chosen in preferences, in order, with More last", () => {
    storeTabs(["/watchlist", "/option-chain", "/journal"]);
    renderAt("/watchlist");
    const nav = screen.getByRole("navigation", { name: "Quick navigation" });
    expect([...nav.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["/watchlist", "/option-chain", "/journal"]);
    const last = nav.lastElementChild as HTMLElement;
    expect(last).toHaveAccessibleName("More pages");
  });

  it("drops unknown stored tabs and falls back to the default below two", () => {
    storeTabs(["/nope", "/futures"]);
    renderAt("/");
    const nav = screen.getByRole("navigation", { name: "Quick navigation" });
    expect([...nav.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["/", "/option-chain", "/futures", "/strategy-builder"]);
  });

  it("opens the full navigation from More", () => {
    renderAt("/journal");
    expect(screen.getByTestId("open").textContent).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "More pages" }));
    expect(screen.getByTestId("open").textContent).toBe("true");
  });

  it("warms a tab's page on touch-down", () => {
    renderAt("/");
    fireEvent.pointerDown(screen.getByRole("link", { name: /Futures/ }));
    expect(prefetchRoute).toHaveBeenCalledWith("/futures");
  });

  describe("on-screen keyboard", () => {
    const original = Object.getOwnPropertyDescriptor(window, "visualViewport");
    afterEach(() => {
      if (original) Object.defineProperty(window, "visualViewport", original);
      else delete (window as { visualViewport?: unknown }).visualViewport;
    });

    it("steps aside while a text field has focus and the viewport has shrunk", () => {
      const vv = Object.assign(new EventTarget(), { height: window.innerHeight });
      Object.defineProperty(window, "visualViewport", { configurable: true, value: vv });
      render(
        <MemoryRouter>
          <SidebarProvider>
            <input aria-label="Symbol" />
            <MobileTabBar />
          </SidebarProvider>
        </MemoryRouter>,
      );
      const nav = screen.getByRole("navigation", { name: "Quick navigation" });
      act(() => {
        screen.getByLabelText("Symbol").focus();
        vv.height = window.innerHeight - 300;
        vv.dispatchEvent(new Event("resize"));
      });
      expect(nav).toHaveAttribute("data-keyboard", "open");
      act(() => {
        vv.height = window.innerHeight;
        vv.dispatchEvent(new Event("resize"));
      });
      expect(nav).not.toHaveAttribute("data-keyboard");
    });
  });

  describe("Edit tabs", () => {
    function renderEditor() {
      return render(
        <MemoryRouter>
          <SidebarProvider>
            <MobileTabsEditor open onOpenChange={() => {}} />
          </SidebarProvider>
        </MemoryRouter>,
      );
    }
    const preview = () => [...screen.getByTestId("tab-preview").children].map((c) => c.textContent);

    it("previews the bar live and saves up to four tabs in order", () => {
      renderEditor();
      expect(preview()).toEqual(["Home", "Chain", "Futures", "Strategy", "More"]);
      // Full: other pages cannot be added until one is removed.
      expect(screen.getByRole("checkbox", { name: "Add Watchlist to the tab bar" })).toBeDisabled();
      fireEvent.click(screen.getByRole("checkbox", { name: "Remove Futures & rollover from the tab bar" }));
      fireEvent.click(screen.getByRole("checkbox", { name: "Add Watchlist to the tab bar" }));
      fireEvent.click(screen.getByRole("button", { name: "Move Watchlist left" }));
      expect(preview()).toEqual(["Home", "Chain", "Watchlist", "Strategy", "More"]);
      fireEvent.click(screen.getByRole("button", { name: "Save tabs" }));
      expect(getPreferences().nav.mobileTabs).toEqual(["/", "/option-chain", "/watchlist", "/strategy-builder"]);
    });

    it("keeps at least two tabs and restores the default", () => {
      storeTabs(["/", "/journal"]);
      renderEditor();
      const order = screen.getByRole("list", { name: "Tabs in order" });
      expect(within(order).getAllByRole("checkbox").every((c) => c.hasAttribute("disabled"))).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Restore default" }));
      fireEvent.click(screen.getByRole("button", { name: "Save tabs" }));
      expect(getPreferences().nav.mobileTabs).toEqual([]);
    });
  });
});
