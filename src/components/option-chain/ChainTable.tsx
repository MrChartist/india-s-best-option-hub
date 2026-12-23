import { Fragment, forwardRef, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ProfilerOnRenderCallback } from "react";
import { Bell, BarChart3, FileSearch, Layers, TrendingDown, TrendingUp, Crosshair } from "lucide-react";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { cn } from "@/lib/utils";
import { formatDateIST, formatINR, formatNumberIN, formatStrike, type OptionType, type Side } from "@/lib/options";
import { spotDividerIndex, type ChainModel, type DeltaTargets, type RowView } from "./chainModel";
import type { CellContext, ColumnDef } from "./columns";
import { ChainRow, type DeltaMark } from "./ChainRow";
import type { GammaBadge } from "./gammaLevels";
import { STRIKE_INLINE_COLUMNS, type ChainDensity, type PhoneMetric } from "./preferences";
import { SpotPin } from "./SpotPin";
import { SPOT_PILL_SELECTOR } from "./spotPinSide";
import { MAX_OI_VAR } from "./cells";
import "./chain.css";
import { touchHitArea } from "@/components/ui/touch-target";

export interface ChainMenuActions {
  onTrade: (strike: number, type: OptionType, side: Side) => void;
  onStraddle: (strike: number, side: Side) => void;
  onStrangle: (strike: number, side: Side) => void;
  onIronFly: (strike: number) => void;
  onAlert: (strike: number, type: OptionType) => void;
  onOIAnalysis: (strike: number) => void;
  /** Open the single-contract page for this strike and side. */
  onOpenContract: (strike: number, type: OptionType) => void;
}

export interface ChainTableProps extends ChainMenuActions {
  symbol: string;
  expiry: string;
  model: ChainModel;
  rows: RowView[];
  columns: ColumnDef[];
  deltaView: boolean;
  deltas: DeltaTargets;
  gammaMap: Map<number, GammaBadge[]>;
  focusedStrike: number | null;
  focusedSide: OptionType;
  onFocusRow: (strike: number, side: OptionType) => void;
  sigmaPoints: number;
  /**
   * Row height: "auto" (default) follows Personalise › Density through `html[data-density]`;
   * "comfortable" (52px two-line rows) and "compact" (32px rows) override it. Sizes come from CSS
   * variables in chain.css, so a density or text-size change never re-renders the rows.
   */
  density?: ChainDensity;
  /** Phone layout (below 640px): taller rows, stacked B / S, rupee change under the price. */
  phone?: boolean;
  /** Phone only: the Price | OI switch in the strike header (shown when both are given). */
  phoneMetric?: PhoneMetric;
  onPhoneMetric?: (m: PhoneMetric) => void;
  /** Optional per-row React Profiler callback (performance tests). */
  onRowRender?: ProfilerOnRenderCallback;
  /** Flash cells that a live tick changed (600 ms, off under reduced motion). */
  flashTicks?: boolean;
  /**
   * Click on the pinned spot pill (shown while the spot line is scrolled out of view): scroll back to
   * ATM. Without it the pill scrolls the spot line into the middle of the chain.
   */
  onJumpToSpot?: () => void;
}

/** Sticky strike column: the shared spine between calls and puts, one hairline on each side. */
const STRIKE_COL = "sticky left-0 right-0 z-[2] border-x border-border bg-card";
/** Columns dropped, in this order, when the table would otherwise scroll sideways on desktop. */
const FIT_DROP_ORDER = ["volume", "bidAsk"];
/** Column header cell: 11px uppercase, muted, a little tracking (calm, Groww-like). */
const HEAD_CELL = "h-8 whitespace-nowrap !px-3 [.chain-wide_&]:!px-2 !py-0 text-[11px] font-semibold uppercase leading-[14px] tracking-[0.04em] !text-muted-foreground";
/** Calls / Strike / Puts super-header: muted too (colour stays for gain / loss). */
const GROUP_CELL = "h-7 !pb-0 !pt-1.5 text-[11px] font-semibold uppercase leading-[14px] tracking-[0.06em] !text-muted-foreground";
/** Spot rule: one ink hairline across the full width. */
const SPOT_RULE = "absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-foreground/55";
/**
 * The outermost column on each side takes all spare width, so the numbers cluster around the strike
 * (calls are right-aligned, puts left-aligned) instead of spreading across a wide screen.
 */
const OUTER_COL = "w-1/2";
/** With only a few columns per side there is room to breathe: the inner columns get a wider floor. */
const ROOMY_COL = "min-w-[112px]";
/** Greek-letter headers keep their case (uppercase would turn ρ into Ρ). */
const headCase = (h: string) => (/[\u0370-\u03FF]/.test(h) ? "!normal-case !tracking-normal !text-[12px]" : undefined);
const SPOT_LABEL = "absolute top-1/2 -translate-y-1/2 whitespace-nowrap bg-card px-1.5 text-[11px] font-medium leading-[14px] tabular-nums text-muted-foreground";

function deltaMark(strike: number, s16: number, s30: number): DeltaMark | undefined {
  if (strike === s16) return "16Δ";
  if (strike === s30) return "30Δ";
  return undefined;
}

/** Phone header switch: what each side shows, price or open interest (an ink capsule segment). */
function PhoneMetricSwitch({ value, onChange }: { value: PhoneMetric; onChange: (m: PhoneMetric) => void }) {
  const opts: Array<[PhoneMetric, string]> = [
    ["ltp", "Price"],
    ["oi", "OI"],
  ];
  return (
    <div role="radiogroup" aria-label="Show price or open interest" className="mx-auto inline-flex h-7 items-center rounded-pill bg-segment-track p-0.5">
      {opts.map(([m, label]) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={value === m}
          onClick={() => onChange(m)}
          className={cn(
            touchHitArea,
            "h-[24px] rounded-segment px-2 text-[11px] font-semibold [@media(pointer:coarse)]:min-w-11 max-sm:px-1.5 transition-colors duration-fast focus-visible:shadow-focus focus-visible:outline-none",
            value === m ? "bg-segment text-foreground shadow-segment" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export const ChainTable = forwardRef<HTMLDivElement, ChainTableProps>(function ChainTable(
  {
    symbol,
    expiry,
    model,
    rows,
    columns,
    deltaView,
    deltas,
    gammaMap,
    focusedStrike,
    focusedSide,
    onFocusRow,
    sigmaPoints,
    onTrade,
    onStraddle,
    onStrangle,
    onIronFly,
    onAlert,
    onOIAnalysis,
    onOpenContract,
    density = "auto",
    phone = false,
    phoneMetric,
    onPhoneMetric,
    onRowRender,
    flashTicks = false,
    onJumpToSpot,
  },
  ref,
) {
  // The scroll box, shared with the forwarded ref (the page scrolls it to centre ATM).
  const boxRef = useRef<HTMLDivElement | null>(null);
  const setBox = useCallback(
    (el: HTMLDivElement | null) => {
      boxRef.current = el;
      if (typeof ref === "function") ref(el);
      else if (ref) ref.current = el;
    },
    [ref],
  );
  const jumpToSpot = useCallback(() => {
    if (onJumpToSpot) return onJumpToSpot();
    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    boxRef.current?.querySelector(SPOT_PILL_SELECTOR)?.scrollIntoView({ block: "center", inline: "nearest", behavior: reduce ? "auto" : "smooth" });
  }, [onJumpToSpot]);
  const [menuStrike, setMenuStrike] = useState<number | null>(null);
  // The OI bar is drawn under the strike, not as a column of its own.
  const showOiBars = useMemo(() => columns.some((c) => STRIKE_INLINE_COLUMNS.has(c.id)), [columns]);
  // Fit to width: when the table would scroll sideways on desktop, hide the least essential columns
  // (Volume, then Bid / Ask) and bring each back once the box is as wide as it needed. A note says so.
  const columnKey = columns.map((c) => c.id).join(",");
  const [fitHidden, setFitHidden] = useState<string[]>([]);
  const fitHiddenRef = useRef<string[]>([]);
  const fitNeedRef = useRef<number[]>([]);
  const checkFit = useCallback(() => {
    const el = boxRef.current;
    if (!el || phone) return;
    const hidden = fitHiddenRef.current;
    let next = hidden;
    if (el.scrollWidth > el.clientWidth + 1) {
      const drop = FIT_DROP_ORDER.find((id) => !hidden.includes(id) && columnKey.split(",").includes(id));
      if (drop) {
        fitNeedRef.current = [...fitNeedRef.current, el.scrollWidth];
        next = [...hidden, drop];
      }
    } else if (hidden.length && el.clientWidth >= fitNeedRef.current[fitNeedRef.current.length - 1]) {
      fitNeedRef.current = fitNeedRef.current.slice(0, -1);
      next = hidden.slice(0, -1);
    }
    if (next !== hidden) {
      fitHiddenRef.current = next;
      setFitHidden(next);
    }
  }, [phone, columnKey]);
  // A new column set (or phone layout) starts from everything visible.
  useLayoutEffect(() => {
    fitNeedRef.current = [];
    if (fitHiddenRef.current.length === 0) return; // nothing hidden: no state change, no row re-render
    fitHiddenRef.current = [];
    setFitHidden([]);
  }, [columnKey, phone]);
  // Re-check after every hide/show (one more column may need to go) and whenever the box resizes.
  useLayoutEffect(() => {
    checkFit();
  }, [checkFit, fitHidden]);
  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => checkFit());
    ro.observe(el);
    return () => ro.disconnect();
  }, [checkFit]);
  const dataColumns = useMemo(
    () => columns.filter((c) => !STRIKE_INLINE_COLUMNS.has(c.id) && !fitHidden.includes(c.id)),
    [columns, fitHidden],
  );
  const peColumns = useMemo(() => [...dataColumns].reverse(), [dataColumns]);
  const n = dataColumns.length;
  const roomy = n <= 3 && !phone;
  // Depend on scalars only: the model (and its nested objects) is rebuilt on every poll and tick.
  const { ce: maxOiCe, pe: maxOiPe } = model.maxOiStrike;
  const { ce: maxVolCe, pe: maxVolPe } = model.maxVolStrike;
  const cellModel = useMemo<CellContext["model"]>(
    () => ({ maxOiStrike: { ce: maxOiCe, pe: maxOiPe }, maxVolStrike: { ce: maxVolCe, pe: maxVolPe } }),
    [maxOiCe, maxOiPe, maxVolCe, maxVolPe],
  );
  const divider = spotDividerIndex(rows, model.spot);
  const atmIdx = useMemo(() => rows.findIndex((r) => r.strike === model.atmStrike), [rows, model.atmStrike]);
  const menuRow = menuStrike !== null ? rows.find((r) => r.strike === menuStrike) : undefined;

  const handleContextMenu = useCallback((e: MouseEvent<HTMLDivElement>) => {
    const tr = (e.target as HTMLElement).closest("tr[data-strike]");
    const k = tr ? Number(tr.getAttribute("data-strike")) : NaN;
    setMenuStrike(Number.isFinite(k) ? k : null);
  }, []);

  // Between two strikes the spot row has no height: its ink pill sits on the line between the rows.
  // Above the first or below the last strike (and in compact rows) it takes a slim row of its own.
  const spotEdge = divider === -1 || divider === rows.length - 1;
  const spotCell = cn("relative z-[3] p-0", spotEdge ? "h-7" : "h-[var(--chain-spot-h)]");
  const spotRow = (
    <tr aria-hidden="true" className="pointer-events-none" data-spot-row="">
      <td colSpan={n + 1} className={spotCell}>
        <div className={SPOT_RULE} />
        {Number.isFinite(model.synthFuture) && (
          <span className={cn(SPOT_LABEL, "left-2 max-sm:hidden")}>Synth fut {formatNumberIN(model.synthFuture, 2, { minDecimals: 2 })}</span>
        )}
      </td>
      <td className={cn(spotCell, "sticky left-0 right-0 z-[4]")}>
        <div className={SPOT_RULE} />
        <span data-spot-pill="" className="absolute left-1/2 top-1/2 inline-flex h-5 -translate-x-1/2 -translate-y-1/2 items-center whitespace-nowrap rounded-pill bg-foreground px-2.5 text-[11px] font-semibold tabular-nums text-background">
          {formatNumberIN(model.spot, 2, { minDecimals: 2 })}
        </span>
      </td>
      <td colSpan={n + 1} className={spotCell}>
        <div className={SPOT_RULE} />
        <span className={cn(SPOT_LABEL, "right-2 max-sm:hidden")}>{symbol} spot</span>
      </td>
    </tr>
  );

  const spotWatchKey = `${divider}|${divider >= 0 ? rows[divider]?.strike : ""}|${rows.length}|${density}|${phone}`;

  return (
    <ContextMenu>
      <div className="relative">
        {fitHidden.length > 0 && (
          <p className="border-b border-border px-4 py-1.5 text-[12px] text-muted-foreground" role="note">
            {fitHidden.map((id) => columns.find((c) => c.id === id)?.label ?? id).join(" and ")} hidden to fit this width. Widen the window or
            collapse the sidebar to show {fitHidden.length > 1 ? "them" : "it"}.
          </p>
        )}
        <ContextMenuTrigger asChild>
          <div
            ref={setBox}
            onContextMenu={handleContextMenu}
            className="relative max-h-[68vh] overflow-auto overscroll-contain"
            role="region"
            aria-label={`${symbol} option chain, ${rows.length} strikes. Right-click a row for actions.`}
          >
            <table
              // The OI bars scale against this, so a new maximum restyles them without re-rendering rows.
              style={{ [MAX_OI_VAR]: model.maxOi > 0 ? model.maxOi : 1 } as CSSProperties}
              data-chain-density={density}
              className={cn(
                // Font size and line height follow the density and Personalise › Text size (chain.css).
                "chain-density w-full border-collapse font-num text-[length:var(--chain-fs)] leading-[var(--chain-lh)]",
                // Six or more columns a side (the Full view): tighter gutters so it fits a 1440 px screen.
                n >= 6 && !phone && "chain-wide",
                phone && "chain-phone",
              )}
            >
              {/* Opaque sticky header and footer with hairline edges: the numbers never show through. */}
              <thead className="sticky top-0 z-10 bg-card [&_tr:last-child_th]:shadow-[inset_0_-1px_0_hsl(var(--border))]">
                <tr>
                  <th colSpan={n + 1} scope="colgroup" className={cn(GROUP_CELL, "text-center")}>Calls</th>
                  <th scope="col" className={cn(STRIKE_COL, GROUP_CELL, "text-center")}>Strike</th>
                  <th colSpan={n + 1} scope="colgroup" className={cn(GROUP_CELL, "text-center")}>Puts</th>
                </tr>
                <tr>
                  {dataColumns.map((c, i) => (
                    <th key={`h-ce-${c.id}`} scope="col" title={`${c.label}: ${c.description}`} className={cn(HEAD_CELL, "text-right", c.width, headCase(c.header), phone && "!px-1.5", i === 0 ? OUTER_COL : roomy && ROOMY_COL)}>
                      {c.header}
                    </th>
                  ))}
                  <th scope="col" className={cn(HEAD_CELL, "!px-0.5 text-center")}>
                    <span className="sr-only">Trade calls</span>
                  </th>
                  <th scope="col" className={cn(STRIKE_COL, HEAD_CELL, "!px-2 text-center !normal-case !tracking-normal tabular-nums", phone && "!px-1")}>
                    {phone && phoneMetric && onPhoneMetric ? (
                      <PhoneMetricSwitch value={phoneMetric} onChange={onPhoneMetric} />
                    ) : expiry ? (
                      formatDateIST(expiry).replace(/ \d{4}$/, "")
                    ) : (
                      "—"
                    )}
                  </th>
                  <th scope="col" className={cn(HEAD_CELL, "!px-0.5 text-center")}>
                    <span className="sr-only">Trade puts</span>
                  </th>
                  {peColumns.map((c, i) => (
                    <th key={`h-pe-${c.id}`} scope="col" title={`${c.label}: ${c.description}`} className={cn(HEAD_CELL, "text-left", c.width, headCase(c.header), phone && "!px-1.5", i === n - 1 ? cn(OUTER_COL, "!pr-4") : roomy && ROOMY_COL)}>
                      {c.header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {divider === -1 && spotRow}
                {rows.map((row, i) => {
                  const el = (
                    <ChainRow
                      key={row.strike}
                      row={row}
                      ceCols={dataColumns}
                      peCols={peColumns}
                      cellModel={cellModel}
                      onTrade={onTrade}
                      onFocusRow={onFocusRow}
                      isATM={row.strike === model.atmStrike}
                      nearATM={atmIdx >= 0 && Math.abs(i - atmIdx) <= 3}
                      onRender={onRowRender}
                      isMaxPain={row.strike === model.maxPain}
                      focused={row.strike === focusedStrike}
                      focusedSide={row.strike === focusedStrike ? focusedSide : "CE"}
                      ceDelta={deltaView ? deltaMark(row.strike, deltas.ce16, deltas.ce30) : undefined}
                      peDelta={deltaView ? deltaMark(row.strike, deltas.pe16, deltas.pe30) : undefined}
                      gamma={gammaMap.get(row.strike)}
                      showOiBars={showOiBars}
                      flash={flashTicks}
                    />
                  );
                  return divider === i ? (
                    <Fragment key={row.strike}>
                      {el}
                      {spotRow}
                    </Fragment>
                  ) : (
                    el
                  );
                })}
              </tbody>
              <tfoot className="sticky bottom-0 z-10 bg-card [&_td]:shadow-[inset_0_1px_0_hsl(var(--border))]">
                <tr className="h-10 text-[12px] font-medium tabular-nums">
                  {dataColumns.map((c) => (
                    <td key={`f-ce-${c.id}`} className={cn("whitespace-nowrap px-3 py-0 text-right text-muted-foreground [.chain-wide_&]:px-2", phone && "px-1.5")}>
                      {c.footer ? <span className="text-foreground">{c.footer(model, "CE")}</span> : null}
                    </td>
                  ))}
                  <td aria-hidden="true" className="p-0" />
                  <td className={cn(STRIKE_COL, "px-2 py-0 text-center")}>
                    <span className="text-muted-foreground">PCR </span>
                    <span className={cn("font-semibold", model.pcrOi >= 1 ? "text-bullish" : "text-bearish")}>{Number.isFinite(model.pcrOi) ? model.pcrOi.toFixed(2) : "—"}</span>
                  </td>
                  <td aria-hidden="true" className="p-0" />
                  {peColumns.map((c, i) => (
                    <td key={`f-pe-${c.id}`} className={cn("whitespace-nowrap px-3 py-0 text-left text-muted-foreground [.chain-wide_&]:px-2", phone && "px-1.5", i === n - 1 && "pr-4")}>
                      {c.footer ? <span className="text-foreground">{c.footer(model, "PE")}</span> : null}
                    </td>
                  ))}
                </tr>
              </tfoot>
            </table>
          </div>
        </ContextMenuTrigger>
        <SpotPin scrollRef={boxRef} spot={model.spot} symbol={symbol} watchKey={spotWatchKey} onJump={jumpToSpot} />
      </div>

      <ContextMenuContent className="w-60">
        {!menuRow ? (
          <ContextMenuLabel className="font-normal text-muted-foreground">Right-click a strike row for actions</ContextMenuLabel>
        ) : (
          <>
            <ContextMenuLabel className="tabular-nums">
              {symbol} {formatStrike(menuRow.strike)}
              <span className="ml-1 font-normal text-muted-foreground">· {expiry ? formatDateIST(expiry) : ""}</span>
            </ContextMenuLabel>
            <ContextMenuSeparator />
            <ContextMenuSub>
              <ContextMenuSubTrigger className="gap-2"><TrendingUp className="h-3.5 w-3.5 text-bullish" /> Buy</ContextMenuSubTrigger>
              <ContextMenuSubContent>
                <ContextMenuItem onSelect={() => onTrade(menuRow.strike, "CE", "BUY")}>Buy CE @ {formatINR(menuRow.ce.mid || menuRow.ce.leg.ltp)}</ContextMenuItem>
                <ContextMenuItem onSelect={() => onTrade(menuRow.strike, "PE", "BUY")}>Buy PE @ {formatINR(menuRow.pe.mid || menuRow.pe.leg.ltp)}</ContextMenuItem>
              </ContextMenuSubContent>
            </ContextMenuSub>
            <ContextMenuSub>
              <ContextMenuSubTrigger className="gap-2"><TrendingDown className="h-3.5 w-3.5 text-bearish" /> Sell</ContextMenuSubTrigger>
              <ContextMenuSubContent>
                <ContextMenuItem onSelect={() => onTrade(menuRow.strike, "CE", "SELL")}>Sell CE @ {formatINR(menuRow.ce.mid || menuRow.ce.leg.ltp)}</ContextMenuItem>
                <ContextMenuItem onSelect={() => onTrade(menuRow.strike, "PE", "SELL")}>Sell PE @ {formatINR(menuRow.pe.mid || menuRow.pe.leg.ltp)}</ContextMenuItem>
              </ContextMenuSubContent>
            </ContextMenuSub>
            <ContextMenuSeparator />
            <ContextMenuSub>
              <ContextMenuSubTrigger className="gap-2"><Layers className="h-3.5 w-3.5" /> Straddle (CE + PE)</ContextMenuSubTrigger>
              <ContextMenuSubContent>
                <ContextMenuItem onSelect={() => onStraddle(menuRow.strike, "BUY")}>Long straddle</ContextMenuItem>
                <ContextMenuItem onSelect={() => onStraddle(menuRow.strike, "SELL")}>Short straddle</ContextMenuItem>
              </ContextMenuSubContent>
            </ContextMenuSub>
            <ContextMenuSub>
              <ContextMenuSubTrigger className="gap-2" disabled={!(sigmaPoints > 0)}>
                <Layers className="h-3.5 w-3.5" /> Strangle (±1σ)
              </ContextMenuSubTrigger>
              <ContextMenuSubContent>
                <ContextMenuItem onSelect={() => onStrangle(menuRow.strike, "BUY")}>Long strangle</ContextMenuItem>
                <ContextMenuItem onSelect={() => onStrangle(menuRow.strike, "SELL")}>Short strangle</ContextMenuItem>
              </ContextMenuSubContent>
            </ContextMenuSub>
            <ContextMenuItem className="gap-2" onSelect={() => onIronFly(menuRow.strike)}>
              <Crosshair className="h-3.5 w-3.5" /> Short iron fly
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem className="gap-2" onSelect={() => onAlert(menuRow.strike, focusedSide)}>
              <Bell className="h-3.5 w-3.5" /> Set alert…
            </ContextMenuItem>
            <ContextMenuItem className="gap-2" onSelect={() => onOpenContract(menuRow.strike, focusedSide)}>
              <FileSearch className="h-3.5 w-3.5" /> Open contract
              <ContextMenuShortcut>{focusedSide}</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem className="gap-2 pl-8 text-muted-foreground" onSelect={() => onOpenContract(menuRow.strike, focusedSide === "CE" ? "PE" : "CE")}>
              Open the {focusedSide === "CE" ? "PE" : "CE"} contract
            </ContextMenuItem>
            <ContextMenuItem className="gap-2" onSelect={() => onOIAnalysis(menuRow.strike)}>
              <BarChart3 className="h-3.5 w-3.5" /> View in OI Analysis
              <ContextMenuShortcut>↗</ContextMenuShortcut>
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
});

