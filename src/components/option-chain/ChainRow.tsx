import { Profiler, memo, useLayoutEffect, useRef, type ProfilerOnRenderCallback } from "react";
import { cn } from "@/lib/utils";
import { formatStrike, type OptionType, type Side } from "@/lib/options";
import type { RowView } from "./chainModel";
import type { CellContext, ColumnDef } from "./columns";
import { GAMMA_BADGE_TITLE, type GammaBadge } from "./gammaLevels";
import { StrikeOIBars, TradeButtons } from "./cells";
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
  /** Flash cells whose LTP, bid / ask, volume or OI changed (on while ticks are live). */
  flash?: boolean;
}

/** Level tags beside the strike: 10px uppercase text, muted (colour stays reserved for gain / loss). */
const LEVEL_TAG = "shrink-0 text-[10px] font-semibold uppercase leading-3 tracking-[0.04em] text-muted-foreground";

/** Row height per density, with the matching content-visibility placeholder size. */
const ROW_HEIGHT =
  "h-[52px] [contain-intrinsic-size:auto_52px] [.chain-compact_&]:h-8 [.chain-compact_&]:[contain-intrinsic-size:auto_32px] [.chain-phone:not(.chain-compact)_&]:h-16 [.chain-phone:not(.chain-compact)_&]:[contain-intrinsic-size:auto_64px]";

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
  const ceItm = row.ce.itm && !isATM;
  const peItm = row.pe.itm && !isATM;

  const sideCell = (itm: boolean, delta: DeltaMark | undefined, isFocusedSide: boolean) =>
    cn(
      "px-3 py-0 tabular-nums whitespace-nowrap transition-colors duration-fast [.chain-wide_&]:px-2 [.chain-compact_&]:px-2 [.chain-phone_&]:px-1.5",
      itm && "bg-wash-itm/60",
      delta && "bg-wash-info/70",
      focused && isFocusedSide && "bg-primary/[0.06]",
    );
  const tradeCell = (itm: boolean) =>
    cn("w-[60px] px-1 py-0 [.chain-wide_&]:w-[52px] [.chain-wide_&]:px-0.5 [@media(pointer:coarse)]:w-[72px] max-sm:!w-[32px] max-sm:!px-0.5", itm && "bg-wash-itm/60");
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
        <td key={`ce-${c.id}`} data-side="CE" data-col={c.id} className={cn(sideCell(ceItm, ceDelta, focusedSide === "CE"), c.width, "text-right")}>
          <div className="flex justify-end">{c.cell(row.ce, ceCtx)}</div>
        </td>
      ))}

      <td data-side="CE" className={tradeCell(ceItm)}>
        <TradeButtons strike={row.strike} side="CE" onTrade={onTrade} near={nearATM} />
      </td>

      <th
        scope="row"
        className={cn(
          "sticky left-0 right-0 z-[1] whitespace-nowrap border-x border-border bg-card !px-2 !py-0 !text-center font-normal",
          HOVER_TINT,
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
          <span className="text-[14px] font-semibold leading-[18px] tabular-nums text-foreground [.chain-phone_&]:order-first [.chain-phone_&]:w-full [.chain-compact_&]:text-[13px] [.chain-compact_&]:leading-4">{formatStrike(row.strike)}</span>
          <span className="flex justify-start gap-1 [.chain-phone_&]:empty:hidden">
            {isATM && (
              <span className={cn(LEVEL_TAG, "rounded-pill border border-foreground/25 px-1 text-foreground")} title="At the money: the strike nearest the spot price">
                ATM
              </span>
            )}
            {isMaxPain && (
              <span className={cn(LEVEL_TAG, "[.chain-phone_&]:hidden")} title="Max pain: settlement strike with the least writer payout">
                MP
              </span>
            )}
            {gamma?.map((g) => (
              <span key={g} className={cn(LEVEL_TAG, "[.chain-phone_&]:hidden")} title={GAMMA_BADGE_TITLE[g]}>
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
          <div className="mt-1.5 [.chain-compact_&]:mt-1">
            <StrikeOIBars ceOi={row.ce.leg.oi} peOi={row.pe.leg.oi} />
          </div>
        )}
      </th>

      <td data-side="PE" className={tradeCell(peItm)}>
        <TradeButtons strike={row.strike} side="PE" onTrade={onTrade} near={nearATM} />
      </td>

      {peCols.map((c, i) => (
        <td key={`pe-${c.id}`} data-side="PE" data-col={c.id} className={cn(sideCell(peItm, peDelta, focusedSide === "PE"), c.width, "text-left", i === lastPe && "pr-4")}>
          <div className="flex justify-start">{c.cell(row.pe, peCtx)}</div>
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
