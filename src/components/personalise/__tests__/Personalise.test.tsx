import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import Personalise from "@/pages/Personalise";
import { __resetPreferencesCache, getPreferences } from "@/lib/preferences";
import { setNumberGrouping } from "@/lib/options/format";
import { startApplyingPreferences } from "@/lib/personalise/apply";

let stop: () => void = () => {};
beforeAll(() => {
  stop = startApplyingPreferences();
});
afterAll(() => {
  stop();
  setNumberGrouping("indian");
});
beforeEach(() => {
  localStorage.clear();
  __resetPreferencesCache();
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/personalise"]}>
      <TooltipProvider>
        <Personalise />
      </TooltipProvider>
    </MemoryRouter>,
  );
}

describe("Personalise page", () => {
  it("renders every section and the preview", () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Personalise" })).toBeInTheDocument();
    for (const name of ["Appearance", "Startup and defaults", "Toolbar", "Backup"]) {
      expect(screen.getByRole("heading", { level: 2, name })).toBeInTheDocument();
    }
    expect(screen.getByTestId("personalise-preview")).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "Theme" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: /Clock and expiry countdown/ })).toBeChecked();
  });

  it("changing the accent sets data-accent on <html>", () => {
    renderPage();
    const accent = screen.getByRole("radiogroup", { name: "Accent" });
    fireEvent.click(within(accent).getByRole("radio", { name: "Blue" }));
    expect(document.documentElement.getAttribute("data-accent")).toBe("blue");
    expect(getPreferences().appearance.accent).toBe("blue");
    expect(within(accent).getByRole("radio", { name: "Blue" })).toHaveAttribute("aria-checked", "true");
  });

  it("moves through a segmented control with the arrow keys", () => {
    renderPage();
    const density = screen.getByRole("radiogroup", { name: "Density" });
    const comfortable = within(density).getByRole("radio", { name: "Comfortable" });
    expect(comfortable).toHaveAttribute("tabindex", "0");
    fireEvent.keyDown(comfortable, { key: "ArrowRight" });
    expect(document.documentElement.getAttribute("data-density")).toBe("compact");
  });

  it("previews number grouping and the points toggle", () => {
    renderPage();
    const preview = screen.getByTestId("personalise-preview");
    expect(within(preview).getByText("12,34,567")).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Number grouping" })).getByRole("radio", { name: /International/ }));
    expect(within(preview).getByText("1,234,567")).toBeInTheDocument();
    expect(within(preview).getByText(/\+125\.40/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch", { name: /Show points next to %/ }));
    expect(within(preview).queryByText(/\+125\.40/)).toBeNull();
  });

  it("toolbar switches update the toolbar preferences", () => {
    renderPage();
    fireEvent.click(screen.getByRole("switch", { name: /Refresh button/ }));
    expect(getPreferences().toolbar.refresh).toBe(false);
  });
});
