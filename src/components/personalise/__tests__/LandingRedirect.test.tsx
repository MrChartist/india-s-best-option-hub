import { beforeEach, describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { __resetPreferencesCache, updatePreferences } from "@/lib/preferences";
import { __resetLandingState } from "@/lib/personalise/landing";
import { LandingRedirect } from "../LandingRedirect";

let go: (to: string) => void = () => {};
function NavProbe() {
  go = useNavigate();
  return null;
}

function renderApp(initial = "/") {
  return render(
    <MemoryRouter initialEntries={[initial]}>
      <LandingRedirect />
      <NavProbe />
      <Routes>
        <Route path="/" element={<p>Dashboard page</p>} />
        <Route path="/option-chain" element={<p>Option chain page</p>} />
        <Route path="/flow" element={<p>Flow page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  __resetPreferencesCache();
  __resetLandingState();
  updatePreferences((p) => ({ ...p, defaults: { ...p.defaults, landingPath: "/option-chain" } }));
});

describe("LandingRedirect", () => {
  it("opens the landing page once, then lets the Dashboard through", () => {
    renderApp("/");
    expect(screen.getByText("Option chain page")).toBeInTheDocument();
    act(() => go("/"));
    expect(screen.getByText("Dashboard page")).toBeInTheDocument();
  });

  it("does not redirect again in the same session (a remount or reload)", () => {
    const first = renderApp("/");
    expect(screen.getByText("Option chain page")).toBeInTheDocument();
    first.unmount();
    renderApp("/");
    expect(screen.getByText("Dashboard page")).toBeInTheDocument();
  });

  it("leaves a deep link alone and does not redirect a later visit to /", () => {
    renderApp("/flow");
    expect(screen.getByText("Flow page")).toBeInTheDocument();
    act(() => go("/"));
    expect(screen.getByText("Dashboard page")).toBeInTheDocument();
  });

  it("stays on the Dashboard when the landing page is the Dashboard", () => {
    updatePreferences((p) => ({ ...p, defaults: { ...p.defaults, landingPath: "/" } }));
    renderApp("/");
    expect(screen.getByText("Dashboard page")).toBeInTheDocument();
  });
});
