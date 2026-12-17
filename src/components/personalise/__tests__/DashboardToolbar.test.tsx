import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { __resetPreferencesCache, resetPreferences, updatePreferences, type ToolbarPrefs } from "@/lib/preferences";

// The shell's data and chrome are out of scope here: only the toolbar widgets matter.
vi.mock("@/components/AppSidebar", () => ({ AppSidebar: () => null }));
vi.mock("@/components/MobileTabBar", () => ({ MobileTabBar: () => null }));
vi.mock("@/components/StatusFooter", () => ({ StatusFooter: () => null }));
vi.mock("@/components/SampleBanner", () => ({ SampleBanner: () => null }));
vi.mock("@/components/AlertSystem", () => ({ default: () => null }));
vi.mock("@/hooks/useMarketData", () => ({
  useLiveIndices: () => ({ data: undefined }),
  useMarketStatus: () => ({ data: undefined }),
  useAllIndices: () => ({ data: undefined }),
}));
vi.mock("@/hooks/useWebSocket", () => ({ useFeedStatus: () => ({ dhanConnected: false, zerodhaConnected: false }) }));
vi.mock("@/lib/api/proxyClient", () => ({
  probeProxy: vi.fn(async () => undefined),
  useProxyStatus: () => ({ status: "offline", sampleMode: true }),
}));
vi.mock("@/lib/websocketClient", () => ({ startMarketWS: vi.fn() }));
vi.mock("@/lib/brokerConfig", () => ({ getActiveBroker: () => null }));

import DashboardLayout from "@/components/DashboardLayout";

function renderShell() {
  const qc = new QueryClient();
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <MemoryRouter initialEntries={["/"]}>
          <Routes>
            <Route element={<DashboardLayout />}>
              <Route path="/" element={<p>Page</p>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

const widget = (name: string) => document.querySelector(`[data-toolbar-widget="${name}"]`);
const clock = () => document.querySelector('time[aria-label^="Indian Standard Time"]');

function setToolbar(patch: Partial<ToolbarPrefs>) {
  act(() => {
    updatePreferences((p) => ({ ...p, toolbar: { ...p.toolbar, ...patch } }));
  });
}

beforeEach(() => {
  localStorage.clear();
  __resetPreferencesCache();
  resetPreferences();
});

describe("toolbar widgets follow Personalise › Toolbar", () => {
  it("shows every widget by default, plus the Personalise button", () => {
    renderShell();
    expect(widget("market-status")).not.toBeNull();
    expect(widget("source-pill")).not.toBeNull();
    expect(clock()).not.toBeNull();
    expect(screen.getByRole("button", { name: "Refresh all data" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open alerts" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Personalise the terminal" })).toHaveAttribute("href", "/personalise");
  });

  it("hides each widget when its switch is off", () => {
    renderShell();
    setToolbar({ clock: false });
    expect(clock()).toBeNull();
    setToolbar({ marketStatus: false });
    expect(widget("market-status")).toBeNull();
    expect(widget("source-pill")).not.toBeNull();
    setToolbar({ sourcePill: false });
    expect(widget("source-pill")).toBeNull();
    expect(screen.queryByRole("group", { name: "Market status" })).toBeNull();
    setToolbar({ refresh: false });
    expect(screen.queryByRole("button", { name: "Refresh all data" })).toBeNull();
    setToolbar({ alerts: false });
    expect(screen.queryByRole("button", { name: "Open alerts" })).toBeNull();
    // Personalise stays reachable whatever is hidden.
    expect(screen.getByRole("link", { name: "Personalise the terminal" })).toBeInTheDocument();
  });
});
