// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import {
  __resetRememberedToggles,
  isValidToggleId,
  readRememberedToggle,
  rememberedToggleKey,
  useRememberedToggle,
} from "./useRememberedToggle";
import { Disclosure, SectionRegion, SectionToggle } from "@/components/ui/section-toggle";

beforeEach(() => {
  window.localStorage.clear();
  __resetRememberedToggles();
});
afterEach(() => vi.restoreAllMocks());

describe("section ids", () => {
  it("accepts lower-case hyphenated ids and rejects anything else", () => {
    expect(isValidToggleId("oi-stats")).toBe(true);
    expect(isValidToggleId("gex2-explainer")).toBe(true);
    for (const bad of ["", "OI-stats", "oi stats", "oi--stats", "-oi", "oi-", "oi_stats", "a".repeat(49), "../x"]) {
      expect(isValidToggleId(bad)).toBe(false);
    }
    expect(rememberedToggleKey("oi-stats")).toBe("mc_ui_open_oi-stats_v1");
    expect(rememberedToggleKey("Bad Id")).toBeNull();
  });
});

describe("useRememberedToggle", () => {
  it("follows the default until the user chooses, then remembers the choice", () => {
    const { result, unmount } = renderHook(() => useRememberedToggle("oi-stats"));
    expect(result.current[0]).toBe(false);
    expect(window.localStorage.getItem("mc_ui_open_oi-stats_v1")).toBeNull();

    act(() => result.current[2]());
    expect(result.current[0]).toBe(true);
    expect(window.localStorage.getItem("mc_ui_open_oi-stats_v1")).toBe("1");
    unmount();

    // A fresh mount (another visit) starts from the remembered choice.
    const again = renderHook(() => useRememberedToggle("oi-stats"));
    expect(again.result.current[0]).toBe(true);
  });

  it("remembers an explicit close for a section that defaults to open", () => {
    const { result } = renderHook(() => useRememberedToggle("builder-stats", true));
    expect(result.current[0]).toBe(true);
    act(() => result.current[1](false));
    expect(result.current[0]).toBe(false);
    expect(window.localStorage.getItem("mc_ui_open_builder-stats_v1")).toBe("0");
    const again = renderHook(() => useRememberedToggle("builder-stats", true));
    expect(again.result.current[0]).toBe(false);
  });

  it("ignores stored values other than 0 and 1", () => {
    window.localStorage.setItem("mc_ui_open_flow-stats_v1", "yes");
    const { result } = renderHook(() => useRememberedToggle("flow-stats", true));
    expect(result.current[0]).toBe(true);
    expect(readRememberedToggle("flow-stats")).toBeNull();
  });

  it("keeps hooks with the same id in step", () => {
    const a = renderHook(() => useRememberedToggle("alerts-stats"));
    const b = renderHook(() => useRememberedToggle("alerts-stats"));
    act(() => a.result.current[2]());
    expect(b.result.current[0]).toBe(true);
  });

  it("picks up a change made in another tab", () => {
    const { result } = renderHook(() => useRememberedToggle("screener-stats"));
    act(() => {
      window.localStorage.setItem("mc_ui_open_screener-stats_v1", "1");
      window.dispatchEvent(new StorageEvent("storage", { key: "mc_ui_open_screener-stats_v1", newValue: "1" }));
    });
    expect(result.current[0]).toBe(true);
  });

  it("never writes an invalid id to storage, but still toggles in memory", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const { result } = renderHook(() => useRememberedToggle("Not Valid"));
    act(() => result.current[2]());
    expect(result.current[0]).toBe(true);
    expect(setItem).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("still works when storage throws (private mode)", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    const { result } = renderHook(() => useRememberedToggle("paper-stats"));
    act(() => result.current[2]());
    expect(result.current[0]).toBe(true);
  });
});

describe("SectionToggle / SectionRegion / Disclosure", () => {
  it("shows and hides the region with one remembered button", () => {
    render(
      <>
        <SectionToggle section="oi-stats" />
        <SectionRegion section="oi-stats" label="OI summary">
          <p>Max pain 23,900</p>
        </SectionRegion>
      </>,
    );
    const btn = screen.getByRole("button", { name: "Show stats" });
    expect(btn).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Max pain 23,900")).toBeNull();
    fireEvent.click(btn);
    expect(screen.getByRole("button", { name: "Hide stats" })).toHaveAttribute("aria-expanded", "true");
    const region = screen.getByRole("region", { name: "OI summary" });
    expect(btn).toHaveAttribute("aria-controls", region.id);
    expect(region).toHaveTextContent("Max pain 23,900");
    expect(window.localStorage.getItem("mc_ui_open_oi-stats_v1")).toBe("1");
  });

  it("collapses an explainer behind its summary line", () => {
    render(
      <Disclosure section="backtest-method" summary="How this was tested">
        <p>End-of-day closes with slippage.</p>
      </Disclosure>,
    );
    const btn = screen.getByRole("button", { name: "How this was tested" });
    expect(screen.queryByText(/End-of-day closes/)).toBeNull();
    fireEvent.click(btn);
    expect(btn).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/End-of-day closes/)).toBeInTheDocument();
  });
});
