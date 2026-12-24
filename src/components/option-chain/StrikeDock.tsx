/** Phones: tap a strike and trade it from big buttons above the tab bar, instead of tiny B / S in every row. */
import { FileSearch, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatNumberIN, formatStrike, type OptionType, type Side } from "@/lib/options";
import { ChangePct } from "./cells";
import type { LegView, RowView } from "./chainModel";

interface Props {
  row: RowView;
  sample: boolean;
  onTrade: (strike: number, type: OptionType, side: Side) => void;
  onOpenContract: (strike: number, type: OptionType) => void;
  onClose: () => void;
}

const ROUND = "grid h-11 w-11 place-items-center rounded-full text-muted-foreground focus-visible:shadow-focus focus-visible:outline-none";

export function StrikeDock({ row, sample, onTrade, onOpenContract, onClose }: Props) {
  const k = formatStrike(row.strike);
  const leg = (type: OptionType, lv: LegView) => {
    const name = type === "CE" ? "Call" : "Put";
    return (
      <div className={"min-w-0 flex-1 rounded-[16px] border border-border p-2.5"}>
        <div className="flex items-start justify-between gap-1">
          <div className="min-w-0">
            <p className={cn("text-[12px] font-semibold leading-4", type === "CE" ? "text-chart-call" : "text-chart-put")}>{name}</p>
            <p className="font-num text-[17px] font-semibold leading-6 tabular-nums">{lv.leg.ltp > 0 ? formatNumberIN(lv.leg.ltp, 2, { minDecimals: 2 }) : "—"}</p>
            {lv.ltpChgPct !== null ? <ChangePct pct={lv.ltpChgPct} className="block text-[12px] font-medium leading-4 tabular-nums" /> : null}
          </div>
          <button type="button" className={cn(ROUND, "-mr-1.5 -mt-1.5")} aria-label={`Open the ${k} ${type} contract page`} onClick={() => onOpenContract(row.strike, type)}>
            <FileSearch className="h-[18px] w-[18px]" aria-hidden="true" />
          </button>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-1.5">
          {(["BUY", "SELL"] as const).map((side) => (
            <button
              key={side}
              type="button"
              onClick={() => onTrade(row.strike, type, side)}
              aria-label={`${side === "BUY" ? "Buy" : "Sell"} ${row.strike} ${type}: add to basket`}
              className={cn(
                "h-11 rounded-[12px] text-[14px] font-semibold active:scale-[0.97] motion-safe:transition-transform focus-visible:shadow-focus focus-visible:outline-none",
                side === "BUY" ? "bg-bullish text-bullish-foreground" : "bg-bearish text-bearish-foreground",
              )}
            >
              {side === "BUY" ? "Buy" : "Sell"}
            </button>
          ))}
        </div>
      </div>
    );
  };
  return (
    <section aria-label={`Trade ${k}`} className="chain-dock fixed inset-x-3 z-40 rounded-[24px] border border-border bg-card p-3 shadow-float md:hidden">
      <div className="mb-1.5 flex items-center justify-between pl-1">
        <h2 className="text-[17px] font-semibold tabular-nums">
          {k} <span className="text-[12px] font-normal text-muted-foreground">Adds to your basket{sample ? " at sample prices" : ""}</span>
        </h2>
        <button type="button" onClick={onClose} aria-label="Close" className={cn(ROUND, "-my-2 -mr-1")}>
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      <div className="flex gap-2">
        {leg("CE", row.ce)}
        {leg("PE", row.pe)}
      </div>
    </section>
  );
}
