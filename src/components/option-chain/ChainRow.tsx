import { Profiler, memo, useLayoutEffect, useRef, type ProfilerOnRenderCallback } from "react";
import { cn } from "@/lib/utils";
import { formatStrike, type OptionType, type Side } from "@/lib/options";
import type { RowView } from "./chainModel";
import type { CellContext, ColumnDef } from "./columns";
import { GAMMA_BADGE_TITLE, type GammaBadge } from "./gammaLevels";
import { OiDepth, StrikeOIBars, TradeButtons } from "./cells";
import { changedCells, flashRowCells } from "./tickFlash";

export type DeltaMark = "16Δ" | "30Δ";

export interface ChainRowProps {
  row: RowView;
  ceCols: ColumnDef[];
  peCols: ColumnDef[];
  cellModel: CellContext["model"];
  onTrade: (strike: number, type: OptionType, side: Side) => void;
  onFocusRow: (strike: number, side: OptionType) => void;
  isATM: boolean;
  /** Within ±3 strikes of ATM (trade buttons stay faintly visible). */
  nearATM: boolean;
  isMaxPain: boolean;
  focused: boolean;
  focusedSide: OptionType;
  ceDelta?: DeltaMark;
  peDelta?: DeltaMark;
  gamma?: GammaBadge[];
  /** Draw call / put OI bars under the strike (the "OI bar" column is on). */
  showOiBars?: boolean;
  /** Optional React Profiler callback, called once per commit of this row (performance tests). */
  onRender?: ProfilerOnRenderCallback;
  /** Phone layout: no B / S column, the strike is a button that opens the trade dock. */
  phone?: boolean;
  /** Flash cells whose LTP, bid / ask, volume or OI changed (on while ticks are live). */
  flash?: boolean;
}

/** Level tags beside the strike: 10px uppercase text, muted (colour stays reserved for gain / loss). */
const LEVEL_TAG = "shrink-0 text-[10px] font-semibold uppercase leading-3 tracking-[0.04em] text-muted-foreground";

/**
 * Row height per density (46px, 32px compact, 64px on phones), with the matching content-visibility
 * placeholder size. The value comes from --chain-row-h (chain.css), which follows the app density.
 */
const ROW_HEIGHT = "h-[var(--chain-row-h)] [contain-intrinsic-size:auto_var(--chain-row-h)]";

/** Soft row hover that also works on the opaque sticky strike cell (a tint layered over its fill). */
const HOVER_TINT = "group-hover/row:[background-image:linear-gradient(hsl(var(--foreground)/0.03),hsl(var(--foreground)/0.03))]";

function ChainRowInner({
  row,
  ceCols,
  peCols,
  cellModel,
  onTrade,
  onFocusRow,
  isATM,
  nearATM,
  isMaxPain,
  focused,
  focusedSide,
  ceDelta,
  peDelta,
  gamma,
  showOiBars = false,
  onRender,
  flash = false,
  phone = false,
}: ChainRowProps) {
  const trRef = useRef<HTMLTableRowElement>(null);
  const lastRow = useRef(row);
  // Runs only when this (memoised) row re-rendered with a new row object, i.e. its quotes moved.
  useLayoutEffect(() => {
    const prev = lastRow.current;
    lastRow.current = row;
    if (flash && prev !== row && trRef.current) flashRowCells(trRef.current, changedCells(prev, row));
  }, [row, flash]);
  const ceCtx: CellContext = { side: "CE", row, model: cellModel, onTrade };
  const peCtx: CellContext = { side: "PE", row, model: cellModel, onTrade };

  const sideCell = (delta: DeltaMark | undefined) =>
    cn(
      "px-[var(--chain-cell-px)] py-0 tabular-nums whitespace-nowrap transition-colors duration-fast",
      delta && "bg-wash-info/70",
    );
  const tradeCell =
    cn("w-[60px] px-1 py-0 [.chain-wide_&]:w-[52px] [.chain-wide_&]:px-0.5 [@media(pointer:coarse)]:w-[72px]");
  const isResistance = cellModel.maxOiStrike.ce === row.strike;
  const isSupport = cellModel.maxOiStrike.pe === row.strike;
  const lastPe = peCols.length - 1;

  const tr = (
    <tr
      ref={trRef}
      data-strike={row.strike}
      data-atm={isATM || undefined}
      aria-selected={focused}
      onClick={(e) => {
        const td = (e.target as HTMLElement).closest("td[data-side]");
        const side = (td?.getAttribute("data-side") as OptionType | null) ?? focusedSide;
        onFocusRow(row.strike, side);
      }}
      className={cn(
        "group/row transition-colors duration-fast [content-visibility:auto] hover:bg-foreground/[0.03]",
        ROW_HEIGHT,
        focused && "shadow-[inset_0_0_0_1.5px_hsl(var(--primary)/0.65)]",
      )}
    >
      {ceCols.map((c) => (
        <td key={`ce-${c.id}`} data-side="CE" data-col={c.id} className={cn(sideCell(ceDelta), c.width, "text-right", c.id === "oi" && "relative")}>
          {c.id === "oi" && <OiDepth oi={row.ce.leg.oi} side="CE" />}
          <div className="relative flex justify-end">{c.cell(row.ce, ceCtx)}</div>
        </td>
      ))}

      {phone ? null : (
        <td data-side="CE" className={tradeCell}>
          <TradeButtons strike={row.strike} side="CE" onTrade={onTrade} near={nearATM} />
        </td>
      )}

      <th
        scope="row"
        className={cn(
          "sticky left-0 right-0 z-[1] whitespace-nowrap border-x border-border bg-card !px-2 !py-0 !text-center font-normal",
          HOVER_TINT,
          // The two walls carry their colour down the strike column's edges.
          isResistance && "shadow-[inset_3px_0_0_hsl(var(--chart-call))]",
          isSupport && "shadow-[inset_-3px_0_0_hsl(var(--chart-put))]",
          isResistance && isSupport && "shadow-[inset_3px_0_0_hsl(var(--chart-call)),inset_-3px_0_0_hsl(var(--chart-put))]",
        )}
      >
        <div className="grid min-w-[164px] [.chain-wide_&]:min-w-[124px] [.chain-wide_&]:gap-1 grid-cols-[1fr_auto_1fr] items-center gap-1.5 [.chain-phone_&]:flex [.chain-phone_&]:min-w-[64px] [.chain-phone_&]:flex-wrap [.chain-phone_&]:justify-center [.chain-phone_&]:gap-x-1 [.chain-phone_&]:gap-y-0.5">
          <span className="flex justify-end gap-1 [.chain-phone_&]:empty:hidden">
            {ceDelta && (
              <span className={cn(LEVEL_TAG, "text-info")} title={`CE nearest ${ceDelta}`}>
                {ceDelta}
              </span>
            )}
          </span>
          <span className="text-[length:var(--chain-fs)] font-semibold leading-[var(--chain-lh)] tabular-nums text-foreground [.chain-phone_&]:order-first [.chain-phone_&]:w-full">
            {phone ? (
              <button type="button" aria-label={`Trade ${formatStrike(row.strike)}`} className="relative rounded-chip after:absolute after:-inset-x-3 after:-inset-y-3 after:content-[''] focus-visible:shadow-focus focus-visible:outline-none">
                {formatStrike(row.strike)}
              </button>
            ) : (
              formatStrike(row.strike)
            )}
          </span>
          <span className="flex justify-start gap-1 [.chain-phone_&]:empty:hidden">
            {isATM && (
              <span className={cn(LEVEL_TAG, "rounded-pill bg-primary px-1.5 text-primary-foreground")} title="At the money: the strike nearest the spot price">
                ATM
              </span>
            )}
            {isMaxPain && (
              <span className={cn(LEVEL_TAG, "text-[hsl(var(--tone-orange-ink))] [.chain-phone_&]:hidden")} title="Max pain: settlement strike with the least writer payout">
                MP
              </span>
            )}
            {gamma?.map((g) => (
              <span key={g} className={cn(LEVEL_TAG, "text-[hsl(var(--tone-teal-ink))] [.chain-phone_&]:hidden")} title={GAMMA_BADGE_TITLE[g]}>
                {g}
              </span>
            ))}
            {peDelta && (
              <span className={cn(LEVEL_TAG, "text-info")} title={`PE nearest ${peDelta}`}>
                {peDelta}
              </span>
            )}
          </span>
        </div>
        {showOiBars && (
          <div className="mt-[var(--chain-oi-gap)]">
            <StrikeOIBars ceOi={row.ce.leg.oi} peOi={row.pe.leg.oi} />
          </div>
        )}
      </th>

      {phone ? null : (
        <td data-side="PE" className={tradeCell}>
          <TradeButtons strike={row.strike} side="PE" onTrade={onTrade} near={nearATM} />
        </td>
      )}

      {peCols.map((c, i) => (
        <td key={`pe-${c.id}`} data-side="PE" data-col={c.id} className={cn(sideCell(peDelta), c.width, "text-left", i === lastPe && "pr-4", c.id === "oi" && "relative")}>
          {c.id === "oi" && <OiDepth oi={row.pe.leg.oi} side="PE" />}
          <div className="relative flex justify-start">{c.cell(row.pe, peCtx)}</div>
        </td>
      ))}
    </tr>
  );

  return onRender ? (
    <Profiler id={`chain-row-${row.strike}`} onRender={onRender}>
      {tr}
    </Profiler>
  ) : (
    tr
  );
}

export const ChainRow = memo(ChainRowInner);
