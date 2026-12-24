import { SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { usePhone } from "@/components/strategy/usePhone";
import { Select, SelectContent, SelectHint, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { SymbolPicker } from "@/components/strategy/SymbolPicker";
import { formatCompactIN, formatDateIST } from "@/lib/options";
import { MARGIN_CHOICES, type IdeasSettings } from "@/lib/ideas";
import type { ExpiryDate } from "@/lib/mockData";

export interface IdeasControlsProps {
  symbol: string;
  expiry: string;
  expiries: ExpiryDate[];
  settings: IdeasSettings;
  onChange: (patch: Partial<IdeasSettings>) => void;
}

const ANY = "any";
/** 44 px controls on phones, the regular 36 px from sm up. */
const TOUCH = "h-11 sm:h-9 [@media(pointer:coarse)]:h-11";

/**
 * Symbol, expiry, risk preference and max margin. Every change is persisted by the ideas store. On
 * phones the last two sit behind one Filters button, so the ideas start near the top of the screen.
 */
export function IdeasControls({ symbol, expiry, expiries, settings, onChange }: IdeasControlsProps) {
  const phone = usePhone();
  const options = expiries.length ? expiries : expiry ? [{ label: formatDateIST(expiry), value: expiry, daysToExpiry: 0 }] : [];
  const dateText = (d: string) => (phone ? formatDateIST(d).replace(/ \d{4}$/, "") : formatDateIST(d));

  const symbolPicker = <SymbolPicker value={symbol} onChange={(s) => onChange({ symbol: s, expiry: null })} />;
  const expirySelect = (
    <Select value={expiry ?? ""} onValueChange={(v) => onChange({ expiry: v })}>
      <SelectTrigger className={phone ? "h-11 min-w-0 flex-1 whitespace-nowrap font-semibold" : `${TOUCH} w-[170px]`} aria-label="Expiry">
        <SelectValue placeholder="Nearest" />
      </SelectTrigger>
      <SelectContent>
        {options.map((e) => (
          <SelectItem key={e.value} value={e.value}>
            {dateText(e.value)}
            {e.daysToExpiry > 0 ? <SelectHint>{e.daysToExpiry}d</SelectHint> : null}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  const marginSelect = (
    <Select value={settings.maxMargin ? String(settings.maxMargin) : ANY} onValueChange={(v) => onChange({ maxMargin: v === ANY ? null : Number(v) })}>
      <SelectTrigger className={phone ? "h-11 w-full" : `${TOUCH} w-[210px]`} aria-label="Max margin per idea">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ANY}>{phone ? "Any amount" : "Any margin"}</SelectItem>
        {MARGIN_CHOICES.map((m) => (
          <SelectItem key={m} value={String(m)}>
            {phone ? "Up to" : "Margin up to"} {formatCompactIN(m, { symbol: true })}
          </SelectItem>
        ))}
        {settings.maxMargin && !MARGIN_CHOICES.includes(settings.maxMargin) ? (
          <SelectItem value={String(settings.maxMargin)}>
            {phone ? "Up to" : "Margin up to"} {formatCompactIN(settings.maxMargin, { symbol: true })}
          </SelectItem>
        ) : null}
      </SelectContent>
    </Select>
  );
  const definedSwitch = (
    <label htmlFor="ideas-defined" className={`flex ${phone ? "min-h-11" : `${TOUCH} rounded-pill border border-border px-3.5`} cursor-pointer items-center justify-between gap-3 text-[14px]`}>
      Defined risk only
      <Switch id="ideas-defined" checked={settings.definedRiskOnly} onCheckedChange={(v) => onChange({ definedRiskOnly: v })} />
    </label>
  );

  if (!phone) {
    return (
      <div role="group" aria-label="Idea settings" className="flex flex-wrap items-center gap-2">
        {symbolPicker}
        {expirySelect}
        {marginSelect}
        {definedSwitch}
      </div>
    );
  }

  const active = (settings.maxMargin ? 1 : 0) + (settings.definedRiskOnly ? 1 : 0);
  return (
    <div role="group" aria-label="Idea settings" className="context-bar">
      <div className="min-w-0 flex-1 [&>button]:h-11 [&>button]:w-full">{symbolPicker}</div>
      {expirySelect}
      <Sheet>
        <SheetTrigger asChild>
          <Button variant="outline" size="icon" className="relative h-11 w-11 shrink-0 rounded-full" aria-label={`Filters, ${active} on`}>
            <SlidersHorizontal aria-hidden="true" />
            {active ? (
              <span className="absolute right-0.5 top-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-primary px-1 font-num text-[11px] font-semibold leading-none text-primary-foreground" aria-hidden="true">
                {active}
              </span>
            ) : null}
          </Button>
        </SheetTrigger>
        <SheetContent side="bottom" className="space-y-4 rounded-t-[22px] p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          <SheetHeader className="text-left">
            <SheetTitle>Filters</SheetTitle>
            <SheetDescription>Ideas update as you change these. Saved on this device.</SheetDescription>
          </SheetHeader>
          <div className="space-y-1.5">
            <p className="text-[13px] font-medium">Max margin per idea</p>
            {marginSelect}
          </div>
          {definedSwitch}
        </SheetContent>
      </Sheet>
    </div>
  );
}
