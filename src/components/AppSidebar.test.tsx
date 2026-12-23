import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { SidebarProvider } from "@/components/ui/sidebar";
import { __resetPreferencesCache, getPreferences } from "@/lib/preferences";
import { AppSidebar } from "./AppSidebar";

vi.mock("@/lib/routes", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/routes")>();
  return { ...actual, prefetchRoute: vi.fn() };
});

function renderSidebar(path = "/", defaultOpen = true) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SidebarProvider defaultOpen={defaultOpen}>
        <AppSidebar />
      </SidebarProvider>
    </MemoryRouter>,
  );
}

const main = () => screen.getByRole("navigation", { name: "Main" });

describe("AppSidebar customisation", () => {
  beforeEach(() => {
    localStorage.clear();
    __resetPreferencesCache();
  });

  it("pins a page with its star into a Favourites group on top", () => {
    renderSidebar();
    expect(within(main()).queryByText("Favourites")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Pin Futures & rollover to favourites" }));
    expect(getPreferences().nav.favourites).toEqual(["/futures"]);
    const groups = main().querySelectorAll('[data-sidebar="group"]');
    expect(within(groups[0] as HTMLElement).getByText("Favourites")).toBeInTheDocument();
    expect(within(groups[0] as HTMLElement).getByRole("link", { name: /Futures/ })).toHaveAttribute("href", "/futures");
    // Unpin from the favourite row itself.
    fireEvent.click(within(groups[0] as HTMLElement).getByRole("button", { name: "Unpin Futures & rollover" }));
    expect(getPreferences().nav.favourites).toEqual([]);
  });

  it("reorders favourites and hides pages in edit mode", () => {
    renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: "Pin Futures & rollover to favourites" }));
    fireEvent.click(screen.getByRole("button", { name: "Pin Watchlist to favourites" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit sidebar" }));
    const editor = screen.getByTestId("sidebar-editor");

    fireEvent.click(within(editor).getByRole("button", { name: "Move Watchlist up" }));
    expect(getPreferences().nav.favourites).toEqual(["/watchlist", "/futures"]);

    fireEvent.click(within(editor).getByRole("button", { name: "Hide Trade journal" }));
    expect(getPreferences().nav.hidden).toEqual(["/journal"]);
    // Still listed (greyed) while editing, with a way back.
    expect(within(editor).getByRole("button", { name: "Show Trade journal" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(within(main()).queryByRole("link", { name: /Trade journal/ })).toBeNull();
    const favLinks = within(main().querySelectorAll('[data-sidebar="group"]')[0] as HTMLElement).getAllByRole("link");
    expect(favLinks.map((a) => a.getAttribute("href"))).toEqual(["/watchlist", "/futures"]);
  });

  it("folds a section from its caption, flags it when the current page is inside, and remembers it", () => {
    const { unmount } = renderSidebar("/option-chain");
    const caption = () => within(main()).getByRole("button", { name: "Chain & OI" });
    expect(caption()).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(caption());
    expect(caption()).toHaveAttribute("aria-expanded", "false");
    unmount();
    renderSidebar("/option-chain");
    expect(caption()).toHaveAttribute("aria-expanded", "false");
  });

  it("never lets the dashboard be hidden", () => {
    renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: "Edit sidebar" }));
    const lock = within(screen.getByTestId("sidebar-editor")).getByRole("button", { name: "Dashboard is always shown" });
    expect(lock).toBeDisabled();
    fireEvent.click(lock);
    expect(getPreferences().nav.hidden).toEqual([]);
  });

  it("restores the default sidebar", () => {
    renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: "Pin Futures & rollover to favourites" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit sidebar" }));
    fireEvent.click(within(screen.getByTestId("sidebar-editor")).getByRole("button", { name: "Hide Trade journal" }));
    fireEvent.click(screen.getByRole("button", { name: "Restore default" }));
    expect(getPreferences().nav).toMatchObject({ favourites: [], hidden: [] });
  });

  it("keeps the icon rail working: favourites as icons, no stars, edit opens the island", () => {
    localStorage.setItem("mc_prefs_v1", JSON.stringify({ nav: { favourites: ["/futures"], hidden: ["/journal"], mobileTabs: [] } }));
    __resetPreferencesCache();
    renderSidebar("/", false);
    expect(screen.queryByRole("button", { name: /to favourites/ })).toBeNull();
    const links = within(main()).getAllByRole("link");
    expect(links[0]).toHaveAttribute("href", "/futures");
    expect(links.map((a) => a.getAttribute("href"))).not.toContain("/journal");
    fireEvent.click(screen.getByRole("button", { name: "Edit sidebar" }));
    expect(screen.getByTestId("sidebar-editor")).toBeInTheDocument();
  });
});
