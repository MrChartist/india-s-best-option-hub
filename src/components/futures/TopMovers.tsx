import { useMemo, useState } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Signed } from "@/components/screener/ScreenerUi";
import { topMovers, type ScanRow } from "@/lib/futures/scan";
import { fmtOi, fmtPrice } from "./format";

export interface TopMoversProps {
  rows: ScanRow[];
  metric: "oiChgPct" | "priceChgPct";
  /** Accessible name of the list. */
  title: string;
  onSelect?: (symbol: string) => void;
  n?: number;
}

/** Ranked list of the stocks with the largest rise or fall in OI or price. */
export function TopMovers({ rows, metric, title, onSelect, n = 5 }: TopMoversProps) {
  const [side, setSide] = useState<"up" | "down">("up");
  const list = useMemo(() => topMovers(rows, metric, side, n), [rows, metric, side, n]);
  const upLabel = metric === "oiChgPct" ? "OI added" : "Gainers";
  const downLabel = metric === "oiChgPct" ? "OI shed" : "Losers";
  return (
    <div className="space-y-1 px-3.5 pb-2 sm:px-5 sm:pb-3">
      <ToggleGroup
        type="single"
        size="sm"
        value={side}
        onValueChange={(v) => v && setSide(v as "up" | "down")}
        aria-label={`${title}: direction`}
        className="justify-start"
      >
        <ToggleGroupItem value="up">{upLabel}</ToggleGroupItem>
        <ToggleGroupItem value="down">{downLabel}</ToggleGroupItem>
      </ToggleGroup>
      {list.length === 0 ? (
        <p className="py-6 text-center text-[13px] leading-5 text-muted-foreground">Nothing to rank on this side today.</p>
      ) : (
        <ol aria-label={`${title}: ${side === "up" ? upLabel : downLabel}`} className="divide-y divide-separator">
          {list.map((r, i) => (
            <li key={r.symbol} className="relative flex min-w-0 items-center gap-3 py-2">
              <span className="w-4 shrink-0 text-right font-num text-[13px] leading-5 tabular-nums text-muted-foreground">
                {i + 1}
              </span>
              <div className="min-w-0 flex-1">
                {onSelect ? (
                  <button
                    type="button"
                    onClick={() => onSelect(r.symbol)}
                    // Touch: the ::after (positioned against the row, so truncate does not clip it) makes the whole row the target.
                    className="block max-w-full truncate rounded-chip text-left font-medium hover:text-primary-ink focus-visible:shadow-focus focus-visible:outline-none [@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:inset-0 [@media(pointer:coarse)]:after:content-['']"
                  >
                    {r.symbol}
                  </button>
                ) : (
                  <p className="truncate font-medium">{r.symbol}</p>
                )}
                <p className="truncate text-[13px] leading-5 text-muted-foreground">
                  {metric === "oiChgPct" ? (
                    <>
                      OI <span className="font-num tabular-nums">{fmtOi(r.oi)}</span> · price{" "}
                      <Signed value={r.priceChgPct} />
                    </>
                  ) : (
                    <>
                      <span className="font-num tabular-nums">{fmtPrice(r.price)}</span> · OI{" "}
                      <Signed value={r.oiChgPct} />
                    </>
                  )}
                </p>
              </div>
              <span className="shrink-0 text-[15px] font-semibold">
                <Signed value={r[metric]} />
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
