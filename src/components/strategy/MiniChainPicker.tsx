import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ListTree } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { OptionData } from "@/lib/mockData";
import { findATMStrike, formatDateIST, formatStrike, type OptionType, type Side } from "@/lib/options";
import { quoteLeg, type PriceMode } from "@/lib/strategyTemplates";
import { cn } from "@/lib/utils";
import { Segmented } from "./Segmented";

export interface MiniChainPickerProps {
  chain: OptionData[];
  spot: number;
  expiry: string;
  priceMode: PriceMode;
  loading?: boolean;
  /** Strikes already in the strategy, highlighted. */
  usedStrikes?: Set<string>;
  /** When set, the B/S buttons are disabled and this explains why (e.g. the leg limit). */
  disabledReason?: string;
  onAdd: (o: { type: OptionType; side: Side; strike: number; premium: number; ivPct: number }) => void;
}

const RANGES = [6, 10, 15] as const;

export function MiniChainPicker({ chain, spot, expiry, priceMode, loading, usedStrikes, disabledReason, onAdd }: MiniChainPickerProps) {
  const [range, setRange] = useState<(typeof RANGES)[number]>(6);
  const rows = useMemo(() => {
    const sorted = [...chain].filter((r) => r.strikePrice > 0).sort((a, b) => a.strikePrice - b.strikePrice);
    if (sorted.length === 0) return [];
    const atmK = findATMStrike(sorted, spot);
    const idx = Math.max(0, sorted.findIndex((r) => r.strikePrice === atmK));
    return sorted.slice(Math.max(0, idx - range), idx + range + 1).map((r) => ({ row: r, atm: r.strikePrice === atmK }));
  }, [chain, spot, range]);

  // Open on the strikes that matter: the ATM row in the middle of the box.
  const scroller = useRef<HTMLDivElement>(null);
  const atmKey = rows.find((r) => r.atm)?.row.strikePrice;
  useLayoutEffect(() => {
    const box = scroller.current;
    const row = box?.querySelector<HTMLElement>("[data-atm]");
    if (box && row) box.scrollTop = row.offsetTop - box.offsetTop - box.clientHeight / 2 + row.clientHeight / 2;
  }, [atmKey, range]);

  const cell = (row: OptionData, type: OptionType) => {
    const leg = type === "CE" ? row.ce : row.pe;
    const buy = quoteLeg(leg, "BUY", priceMode);
    const sell = quoteLeg(leg, "SELL", priceMode);
    const itm = type === "CE" ? row.strikePrice < spot : row.strikePrice > spot;
    const used = usedStrikes?.has(`${row.strikePrice}${type}`);
    const label = `${formatStrike(row.strikePrice)} ${type}`;
    return (
      <div className={cn("flex min-w-0 items-center gap-1.5 px-2 py-1 max-[359px]:px-1 max-[359px]:gap-1 [@media(pointer:coarse)]:py-1.5", "justify-between", itm && (type === "CE" ? "shadow-[inset_2px_0_0_hsl(var(--chart-call)/0.7)]" : "shadow-[inset_-2px_0_0_hsl(var(--chart-put)/0.7)]"))}>
        {type === "PE" && <QuickButtons label={label} disabled={!(buy > 0) || !!disabledReason} title={disabledReason} onBuy={() => onAdd({ type, side: "BUY", strike: row.strikePrice, premium: buy, ivPct: leg.iv })} onSell={() => onAdd({ type, side: "SELL", strike: row.strikePrice, premium: sell, ivPct: leg.iv })} />}
        <div className={cn("min-w-[44px] font-num text-body-sm tabular-nums", type === "PE" && "text-right", used && "font-semibold text-primary-ink")}>
          {buy > 0 ? buy.toFixed(2) : "—"}
          <div className="text-[11px] leading-4 text-muted-foreground">{leg.iv > 0 ? `${leg.iv.toFixed(1)}%` : ""}</div>
        </div>
        {type === "CE" && <QuickButtons label={label} disabled={!(buy > 0) || !!disabledReason} title={disabledReason} onBuy={() => onAdd({ type, side: "BUY", strike: row.strikePrice, premium: buy, ivPct: leg.iv })} onSell={() => onAdd({ type, side: "SELL", strike: row.strikePrice, premium: sell, ivPct: leg.iv })} />}
      </div>
    );
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex min-w-0 items-center whitespace-nowrap gap-2">
            <ListTree className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" /> Option chain
            <span className="text-body-sm font-normal text-muted-foreground">{expiry ? formatDateIST(expiry).replace(/ \d{4}$/, "") : ""}</span>
          </CardTitle>
          <Segmented
            ariaLabel="Strikes around ATM"
            value={String(range)}
            onChange={(v) => setRange(Number(v) as (typeof RANGES)[number])}
            options={RANGES.map((n) => ({ value: String(n), label: `±${n}` }))}
          />
        </div>
        {disabledReason ? <p className="text-body-sm font-medium text-warning">{disabledReason}</p> : null}
        <p className="text-body-sm text-muted-foreground">Tap B or S to add a leg at the {priceMode === "natural" ? "natural (ask to buy, bid to sell)" : priceMode === "ltp" ? "last traded" : "mid"} price.</p>
      </CardHeader>
      <CardContent className="px-0 pb-3">
        {loading && rows.length === 0 ? (
          <div className="space-y-1.5" role="status" aria-busy="true" aria-label="Loading chain">
            {["s1", "s2", "s3", "s4", "s5", "s6"].map((k) => <Skeleton key={k} className="h-8 w-full" />)}
          </div>
        ) : rows.length === 0 ? (
          <p className="py-6 text-center text-body text-muted-foreground">No chain for this expiry yet. You can still add legs by hand.</p>
        ) : (
          <div ref={scroller} tabIndex={0} role="group" aria-label="Strikes" className="max-h-[430px] overflow-y-auto border-y border-border focus-visible:shadow-focus focus-visible:outline-none">
            <div className="sticky top-0 z-10 grid grid-cols-[1fr_auto_1fr] bg-card text-[12px] font-semibold text-muted-foreground shadow-[inset_0_calc(-1*var(--hairline))_0_hsl(var(--separator-strong))]">
              <div className="px-2 py-2 text-chart-call">Calls</div>
              <div className="w-[62px] py-2 text-center sm:w-[76px]">Strike</div>
              <div className="px-2 py-2 text-right text-chart-put">Puts</div>
            </div>
            {rows.map(({ row, atm }) => (
              <div key={row.strikePrice} data-atm={atm || undefined} className={cn("grid grid-cols-[1fr_auto_1fr] border-b border-separator last:border-0", atm && "shadow-[inset_0_0_0_1.5px_hsl(var(--primary))]")}>
                {cell(row, "CE")}
                <div className="flex w-[62px] items-center justify-center sm:w-[76px] font-num text-body-sm font-semibold">
                  {formatStrike(row.strikePrice)}
                </div>
                {cell(row, "PE")}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

const QUICK = "h-7 w-7 rounded-full p-0 text-[12px] font-semibold [@media(pointer:coarse)]:h-8 [@media(pointer:coarse)]:w-8 [@media(pointer:coarse)]:text-[13px]";

function QuickButtons({ label, disabled, title, onBuy, onSell }: { label: string; disabled: boolean; title?: string; onBuy: () => void; onSell: () => void }) {
  return (
    // Touch: a 12px gap so B's and S's 44px hit areas (from Button) sit side by side without
    // overlapping; S may then reach 6px left into the gap like B reaches right.
    <div className="flex gap-1 [@media(pointer:coarse)]:gap-3 max-[359px]:!gap-1" title={title}>
      <Button type="button" variant="ghost" className={cn(QUICK, "border-bullish/50 text-bullish hover:bg-bullish hover:text-bullish-foreground")} disabled={disabled} onClick={onBuy} aria-label={`Buy ${label}`}>
        B
      </Button>
      <Button type="button" variant="ghost" className={cn(QUICK, "border-bearish/50 text-bearish hover:bg-bearish hover:text-bearish-foreground [@media(pointer:coarse)]:after:!left-[-6px]")} disabled={disabled} onClick={onSell} aria-label={`Sell ${label}`}>
        S
      </Button>
    </div>
  );
}
