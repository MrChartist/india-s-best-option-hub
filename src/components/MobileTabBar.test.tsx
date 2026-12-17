import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { SidebarProvider } from "@/components/ui/sidebar";
import { useSidebar } from "@/components/ui/sidebar-context";
import { prefetchRoute } from "@/lib/routes";
import { MobileTabBar } from "./MobileTabBar";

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

describe("MobileTabBar", () => {
  it("links the four main pages and marks the current one", () => {
    renderAt("/option-chain");
    const nav = screen.getByRole("navigation", { name: "Quick navigation" });
    const links = nav.querySelectorAll("a");
    expect([...links].map((a) => a.getAttribute("href"))).toEqual(["/", "/option-chain", "/futures", "/strategy-builder"]);
    expect(screen.getByRole("link", { name: /Chain/ })).toHaveAttribute("aria-current", "page");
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
});
