import { useMemo, type ProfilerOnRenderCallback } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { generateSampleChain } from "@/lib/options";
import { ChainTable } from "./ChainTable";
import { buildChainModel, deltaTargets, sliceAroundATM } from "./chainModel";
import { visibleColumns } from "./columns";
import { presetColumns } from "./preferences";
import { spotPinSide } from "./spotPinSide";

const NOW = new Date("2026-10-15T05:00:00Z");
const SPOT = 24512.3;
const EXPIRY = "2026-10-20";
const chain = generateSampleChain({ symbol: "NIFTY", spot: SPOT, expiry: EXPIRY, now: NOW, seed: 21, strikes: 41 }).chain;
const columns = visibleColumns(presetColumns("sensibull"));
const noop = () => {};

type IOCallback = (entries: Partial<IntersectionObserverEntry>[]) => void;
let ioCallback: IOCallback | null = null;
let observed: Element[] = [];
const disconnect = vi.fn();

class FakeIO {
  constructor(cb: IOCallback) {
    ioCallback = cb;
  }
  observe(el: Element) {
    observed.push(el);
  }
  unobserve() {}
  disconnect() {
    disconnect();
  }
  takeRecords() {
    return [];
  }
}

function Harness({ onJump, onRowRender }: { onJump?: () => void; onRowRender?: ProfilerOnRenderCallback }) {
  const model = useMemo(() => buildChainModel(chain, { spot: SPOT, expiry: EXPIRY, lotSize: 65, symbol: "NIFTY", now: NOW }), []);
  const rows = useMemo(() => sliceAroundATM(model.rows, model.atmStrike, 10), [model]);
  const deltas = useMemo(() => deltaTargets(model.rows), [model]);
  const gammaMap = useMemo(() => new Map(), []);
  return (
    <ChainTable
      symbol="NIFTY"
      expiry={EXPIRY}
      model={model}
      rows={rows}
      columns={columns}
      deltaView={false}
      deltas={deltas}
      gammaMap={gammaMap}
      focusedStrike={null}
      focusedSide="CE"
      onFocusRow={noop}
      sigmaPoints={300}
      onTrade={noop}
      onStraddle={noop}
      onStrangle={noop}
      onIronFly={noop}
      onAlert={noop}
      onOIAnalysis={noop}
      onOpenContract={noop}
      onJumpToSpot={onJump}
      onRowRender={onRowRender}
    />
  );
}

const rootBounds = { top: 100, height: 400, bottom: 500 } as DOMRectReadOnly;
const fire = (isIntersecting: boolean, top: number) =>
  act(() => ioCallback?.([{ isIntersecting, boundingClientRect: { top, height: 20 } as DOMRectReadOnly, rootBounds }]));

describe("pinned spot pill", () => {
  beforeEach(() => {
    ioCallback = null;
    observed = [];
    disconnect.mockClear();
    vi.stubGlobal("IntersectionObserver", FakeIO);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("observes the spot pill and pins to the edge the spot left by", () => {
    render(<Harness onJump={noop} />);
    expect(observed).toHaveLength(1);
    expect(observed[0].hasAttribute("data-spot-pill")).toBe(true);
    expect(screen.queryByRole("button", { name: /spot .* back to ATM/i })).toBeNull();

    fire(false, 20);
    const pinTop = screen.getByRole("button", { name: /NIFTY spot 24,512\.30 is above the visible strikes\. Scroll back to ATM/ });
    expect(pinTop.getAttribute("data-spot-pin")).toBe("top");

    fire(false, 700);
    expect(screen.getByRole("button", { name: /is below the visible strikes/ }).getAttribute("data-spot-pin")).toBe("bottom");

    fire(true, 300);
    expect(screen.queryByRole("button", { name: /back to ATM/i })).toBeNull();
  });

  it("calls onJumpToSpot on click and from the keyboard", () => {
    const onJump = vi.fn();
    render(<Harness onJump={onJump} />);
    fire(false, 20);
    const btn = screen.getByRole("button", { name: /back to ATM/i });
    fireEvent.click(btn);
    expect(onJump).toHaveBeenCalledTimes(1);
    btn.focus();
    expect(document.activeElement).toBe(btn);
  });

  it("does not re-render chain rows when the pin appears or moves", () => {
    const commits = vi.fn<ProfilerOnRenderCallback>();
    render(<Harness onJump={noop} onRowRender={commits} />);
    commits.mockClear();
    fire(false, 20);
    fire(false, 700);
    fire(true, 300);
    expect(commits).not.toHaveBeenCalled();
  });

  it("disconnects on unmount and renders nothing without IntersectionObserver", () => {
    const { unmount } = render(<Harness onJump={noop} />);
    unmount();
    expect(disconnect).toHaveBeenCalled();
    vi.unstubAllGlobals();
    vi.stubGlobal("IntersectionObserver", undefined);
    render(<Harness onJump={noop} />);
    expect(screen.queryByRole("button", { name: /back to ATM/i })).toBeNull();
  });
});

describe("spotPinSide", () => {
  it("maps an observer entry to an edge", () => {
    expect(spotPinSide({ isIntersecting: true, boundingClientRect: { top: 0, height: 20 } as DOMRectReadOnly, rootBounds })).toBeNull();
    expect(spotPinSide({ isIntersecting: false, boundingClientRect: { top: 0, height: 20 } as DOMRectReadOnly, rootBounds })).toBe("top");
    expect(spotPinSide({ isIntersecting: false, boundingClientRect: { top: 900, height: 20 } as DOMRectReadOnly, rootBounds })).toBe("bottom");
    expect(spotPinSide({ isIntersecting: false, boundingClientRect: { top: 0, height: 20 } as DOMRectReadOnly, rootBounds: null })).toBeNull();
  });
});
