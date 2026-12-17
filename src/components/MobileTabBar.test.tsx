import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { SidebarProvider, useSidebar } from "@/components/ui/sidebar";
import { MobileTabBar } from "./MobileTabBar";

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
});
