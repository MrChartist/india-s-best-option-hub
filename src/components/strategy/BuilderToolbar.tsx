/**
 * What the strategy is built on: the underlying, the expiry and how legs are priced. On phones the
 * pricing choices sit in one sheet, so the payoff starts near the top of the screen.
 */
import { useState, type ReactNode } from "react";
import { Keyboard, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { dteLabel, formatDateIST } from "@/lib/options";
import type { PriceMode } from "@/lib/strategyTemplates";
import { Segmented } from "./Segmented";
import { SymbolPicker } from "./SymbolPicker";

const PRICE_MODES = [
  { value: "mid", label: "Mid", title: "Midpoint of bid and ask" },
  { value: "ltp", label: "LTP", title: "Last traded price" },
  { value: "natural", label: "Natural", title: "Buy at ask, sell at bid" },
] as const;

export interface BuilderToolbarProps {
  phone: boolean;
  symbol: string;
  onSymbol: (s: string) => void;
  expiry: string;
  expiries: string[];
  onExpiry: (e: string) => void;
  now: Date;
  /** "Spot 24,250 · Lot 65 · IV 13.3%". */
  facts: ReactNode;
  priceMode: PriceMode;
  onPriceMode: (m: PriceMode) => void;
  autoRefresh: boolean;
  onAutoRefresh: (on: boolean) => void;
  refreshDisabled: boolean;
  shortcuts: ReadonlyArray<readonly [string, string]>;
}

function ExpirySelect({ expiry, expiries, onExpiry, now, phone }: BuilderToolbarProps) {
  const text = (e: string) => (phone ? formatDateIST(e).replace(/ \d{4}$/, "") : formatDateIST(e));
  return (
    <Select value={expiry} onValueChange={onExpiry}>
      <SelectTrigger className={phone ? "h-11 min-w-0 flex-1 whitespace-nowrap font-semibold" : "w-auto min-w-[170px] gap-2 whitespace-nowrap"} aria-label="Expiry for new legs">
        <SelectValue placeholder="Expiry" />
      </SelectTrigger>
      <SelectContent>
        {expiries.map((e) => (
          <SelectItem key={e} value={e} className="text-body-sm">
            {text(e)} <span className="text-muted-foreground">· {dteLabel(e, now)}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function RefreshSwitch({ autoRefresh, onAutoRefresh, refreshDisabled }: BuilderToolbarProps) {
  return (
    <div className="flex min-h-9 items-center gap-2">
      <Switch id="sb-refresh" checked={autoRefresh} onCheckedChange={onAutoRefresh} disabled={refreshDisabled} />
      <Label htmlFor="sb-refresh" className="text-[13px]" title="Leg prices follow the chain until you type your own">
        Refresh to market
      </Label>
    </div>
  );
}

function PhoneSheet(p: BuilderToolbarProps) {
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="outline" size="icon" className="h-11 w-11 shrink-0 rounded-full" aria-label="Pricing options">
          <SlidersHorizontal aria-hidden="true" />
        </Button>
      </SheetTrigger>
      <SheetContent side="bottom" className="max-h-[88dvh] space-y-4 overflow-y-auto rounded-t-[22px] p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
        <SheetHeader className="text-left">
          <SheetTitle>Pricing options</SheetTitle>
          <SheetDescription>{p.facts}</SheetDescription>
        </SheetHeader>
        <div className="space-y-1.5">
          <p className="text-[13px] font-medium">Price legs at</p>
          <Segmented size="md" fill ariaLabel="Price leg premiums at" value={p.priceMode} options={PRICE_MODES} onChange={p.onPriceMode} />
          <p className="text-[12.5px] text-muted-foreground">{PRICE_MODES.find((m) => m.value === p.priceMode)?.title}.</p>
        </div>
        <div>
          <RefreshSwitch {...p} />
          <p className="text-[12.5px] text-muted-foreground">Leg prices follow the chain until you type your own.</p>
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function BuilderToolbar(p: BuilderToolbarProps) {
  if (p.phone) {
    return (
      <section aria-label="Strategy controls" className="flex items-center gap-2">
        <div className="min-w-0 flex-1 [&>button]:h-11 [&>button]:w-full">
          <SymbolPicker value={p.symbol} onChange={p.onSymbol} />
        </div>
        <ExpirySelect {...p} />
        <PhoneSheet {...p} />
      </section>
    );
  }
  return (
    <section aria-label="Strategy controls" className="flex min-w-0 flex-wrap items-center gap-2">
      <SymbolPicker value={p.symbol} onChange={p.onSymbol} />
      <ExpirySelect {...p} />
      <span className="px-2 font-num text-[13px] tabular-nums text-muted-foreground">{p.facts}</span>
      <div className="ml-auto flex flex-wrap items-center gap-3">
        <RefreshSwitch {...p} />
        <Segmented size="md" ariaLabel="Price leg premiums at" value={p.priceMode} options={PRICE_MODES} onChange={p.onPriceMode} />
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" size="icon" aria-label="Keyboard shortcuts">
              <Keyboard />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-72 p-3" align="end">
            <p className="mb-2 text-[13px] font-semibold">Keyboard shortcuts</p>
            <dl className="space-y-1.5 text-body-sm">
              {p.shortcuts.map(([k, v]) => (
                <div key={k} className="flex items-center justify-between gap-2">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd>
                    <kbd className="rounded-chip bg-control-track px-1.5 py-0.5 font-mono text-micro">{v}</kbd>
                  </dd>
                </div>
              ))}
            </dl>
            <p className="mt-2 text-body-sm text-muted-foreground">Click or Tab to a leg to select it. Shortcuts pause while you type or view a shared snapshot.</p>
          </PopoverContent>
        </Popover>
      </div>
    </section>
  );
}
