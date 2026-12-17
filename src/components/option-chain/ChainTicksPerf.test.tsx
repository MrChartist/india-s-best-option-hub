import { useMemo, type ProfilerOnRenderCallback } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { generateSampleChain } from "@/lib/options";
import type { OptionData } from "@/lib/mockData";
import { mergeTicksIntoChain, type TickPatch, type TickPatchMap } from "@/lib/ticks/chainTicks";
import { ChainTable } from "./ChainTable";
import { buildChainModel, deltaTargets, sliceAroundATM } from "./chainModel";
import { visibleColumns } from "./columns";
import { presetColumns } from "./preferences";
import { useLatestCallback, useStableBadgeMap, useStableRows } from "./stableRows";
import type { GammaBadge } from "./gammaLevels";

const NOW = new Date("2026-10-15T05:00:00Z");
const SPOT = 24512.3;
const EXPIRY = "2026-10-20";
const STRIKES = 200;
const raw = generateSampleChain({ symbol: "NIFTY", spot: SPOT, expiry: EXPIRY, now: NOW, seed: 11, strikes: STRIKES }).chain;
// Dhan-style feed ids: CE 10000+i, PE 20000+i.
const base: OptionData[] = raw.map((r, i) => ({ ...r, ce: { ...r.ce, securityId: String(10000 + i) }, pe: { ...r.pe, securityId: String(20000 + i) } }));
const columns = visibleColumns(presetColumns("oiFocus"));
const noop = () => {};

function Harness({ patches, onRowRender, flash }: { patches: TickPatchMap; onRowRender: ProfilerOnRenderCallback; flash: boolean }) {
  // Same pipeline as the page: REST chain + tick patches → model → stable rows → memoised rows.
  const chain = useMemo(() => mergeTicksIntoChain(base, patches, { symbol: "NIFTY", spot: SPOT, expiry: EXPIRY, now: NOW, asOf: 0 }).chain, [patches]);
  const model = useMemo(() => buildChainModel(chain, { spot: SPOT, expiry: EXPIRY, lotSize: 65, symbol: "NIFTY", now: NOW }), [chain]);
  const rows = useStableRows(useMemo(() => sliceAroundATM(model.rows, model.atmStrike, "all"), [model]));
  const gammaMap = useStableBadgeMap(new Map<number, GammaBadge[]>());
  const onTrade = useLatestCallback(() => model.rows.length);
  return (
    <ChainTable
      symbol="NIFTY"
      expiry={EXPIRY}
      model={model}
      rows={rows}
      columns={columns}
      deltaView={false}
      deltas={deltaTargets(model.rows)}
      gammaMap={gammaMap}
      focusedStrike={null}
      focusedSide="CE"
      onFocusRow={noop}
      sigmaPoints={300}
      onTrade={onTrade}
      onStraddle={noop}
      onStrangle={noop}
      onIronFly={noop}
      onAlert={noop}
      onOIAnalysis={noop}
      onOpenContract={noop}
      onRowRender={onRowRender}
      flashTicks={flash}
    />
  );
}

/** Deterministic pseudo-random sequence. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("tick-live chain render performance", () => {
  it("200 rows at 10 tick batches a second re-render only the rows a tick touched", () => {
    const commits = vi.fn<ProfilerOnRenderCallback>();
    let patches = new Map<string, TickPatch>();
    const { rerender, container } = render(<Harness patches={patches} onRowRender={commits} flash={false} />);
    const rowCount = container.querySelectorAll("tbody tr[data-strike]").length;
    expect(rowCount).toBe(base.length);
    expect(rowCount).toBeGreaterThanOrEqual(200);
    expect(commits).toHaveBeenCalledTimes(rowCount);

    // Find the busiest leg: its volume grows with every batch (the bar scale must not re-render all rows).
    const maxVolIdx = base.reduce((b, r, i) => (r.ce.volume > base[b].ce.volume ? i : b), 0);
    const rand = rng(42);
    const legs = new Map<string, { ltp: number; oi: number; volume: number }>();
    const read = (i: number, side: "ce" | "pe") => {
      const key = `NSE_FNO:${(side === "ce" ? 10000 : 20000) + i}`;
      const leg = base[i][side];
      return [key, legs.get(key) ?? { ltp: leg.ltp, oi: leg.oi, volume: leg.volume }] as const;
    };

    let at = 1;
    for (let batch = 0; batch < 10; batch++) {
      // One batch = 100 ms of ticks on 12 random legs (about 10 ticks a second across the chain).
      const touched = new Set<number>([maxVolIdx]);
      const next = new Map(patches);
      const tick = (i: number, side: "ce" | "pe", bump: (v: { ltp: number; oi: number; volume: number }) => void) => {
        const [key, v] = read(i, side);
        const nv = { ...v };
        bump(nv);
        legs.set(key, nv);
        next.set(key, { key, at: ++at, ltp: nv.ltp, oi: nv.oi, volume: nv.volume });
        touched.add(i);
      };
      tick(maxVolIdx, "ce", (v) => (v.volume += 25));
      for (let n = 0; n < 12; n++) {
        const i = 20 + Math.floor(rand() * (STRIKES - 40));
        tick(i, rand() < 0.5 ? "ce" : "pe", (v) => {
          v.ltp = Math.max(0.05, Math.round((v.ltp + (rand() < 0.5 ? -1 : 1) * 0.05 * (1 + Math.floor(rand() * 5))) * 100) / 100);
          v.oi += 75;
        });
      }
      patches = next;
      commits.mockClear();
      rerender(<Harness patches={patches} onRowRender={commits} flash={false} />);
      const rendered = new Set(commits.mock.calls.map((c) => Number(String(c[0]).replace("chain-row-", ""))));
      const touchedStrikes = new Set([...touched].map((i) => base[i].strikePrice));
      for (const k of rendered) expect(touchedStrikes.has(k)).toBe(true);
      expect(rendered.size).toBeLessThanOrEqual(touched.size);
      expect(rendered.size).toBeGreaterThan(0);
    }
  });

  it("flashes only the changed cells, and not under reduced motion", () => {
    const animate = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "animate", { value: animate, configurable: true, writable: true });
    const commits = vi.fn<ProfilerOnRenderCallback>();
    const { rerender } = render(<Harness patches={new Map()} onRowRender={commits} flash />);
    const i = 100;
    const key = `NSE_FNO:${10000 + i}`;
    rerender(<Harness patches={new Map([[key, { key, at: 5, ltp: base[i].ce.ltp + 0.5 }]])} onRowRender={commits} flash />);
    expect(animate).toHaveBeenCalledTimes(1);
    const td = animate.mock.contexts[0] as HTMLElement;
    expect(td.getAttribute("data-col")).toBe("ltp");
    expect(td.getAttribute("data-side")).toBe("CE");

    animate.mockClear();
    document.documentElement.setAttribute("data-motion", "reduced");
    try {
      rerender(<Harness patches={new Map([[key, { key, at: 6, ltp: base[i].ce.ltp + 1 }]])} onRowRender={commits} flash />);
      expect(animate).not.toHaveBeenCalled();
    } finally {
      document.documentElement.removeAttribute("data-motion");
      delete (HTMLElement.prototype as { animate?: unknown }).animate;
    }
  });
});
