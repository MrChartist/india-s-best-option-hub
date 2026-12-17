import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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

/** Symbol, expiry, risk preference and max margin. Every change is persisted by the ideas store. */
export function IdeasControls({ symbol, expiry, expiries, settings, onChange }: IdeasControlsProps) {
  const options = expiries.length ? expiries : expiry ? [{ label: formatDateIST(expiry), value: expiry, daysToExpiry: 0 }] : [];
  return (
    <div role="group" aria-label="Idea settings" className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:flex lg:flex-wrap lg:items-end">
      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="text-label text-muted-foreground" id="ideas-symbol-label">
          Symbol
        </span>
        <div className="[&>button]:h-11 [&>button]:w-full sm:[&>button]:h-9 lg:[&>button]:w-[160px] [@media(pointer:coarse)]:[&>button]:h-11">
          <SymbolPicker value={symbol} onChange={(s) => onChange({ symbol: s, expiry: null })} />
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor="ideas-expiry" className="text-label text-muted-foreground">
          Expiry
        </Label>
        <Select value={expiry || undefined} onValueChange={(v) => onChange({ expiry: v })}>
          <SelectTrigger id="ideas-expiry" className={`${TOUCH} lg:w-[170px]`} aria-label="Expiry">
            <SelectValue placeholder="Nearest" />
          </SelectTrigger>
          <SelectContent>
            {options.map((e) => (
              <SelectItem key={e.value} value={e.value}>
                {formatDateIST(e.value)}
                {e.daysToExpiry > 0 ? ` · ${e.daysToExpiry}d` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor="ideas-margin" className="text-label text-muted-foreground">
          Max margin per idea
        </Label>
        <Select value={settings.maxMargin ? String(settings.maxMargin) : ANY} onValueChange={(v) => onChange({ maxMargin: v === ANY ? null : Number(v) })}>
          <SelectTrigger id="ideas-margin" className={`${TOUCH} lg:w-[170px]`} aria-label="Max margin per idea">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>Any amount</SelectItem>
            {MARGIN_CHOICES.map((m) => (
              <SelectItem key={m} value={String(m)}>
                Up to {formatCompactIN(m, { symbol: true })}
              </SelectItem>
            ))}
            {settings.maxMargin && !MARGIN_CHOICES.includes(settings.maxMargin) ? (
              <SelectItem value={String(settings.maxMargin)}>Up to {formatCompactIN(settings.maxMargin, { symbol: true })}</SelectItem>
            ) : null}
          </SelectContent>
        </Select>
      </div>

      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="text-label text-muted-foreground" aria-hidden="true">
          Risk
        </span>
        <label
          htmlFor="ideas-defined"
          className={`flex ${TOUCH} cursor-pointer items-center justify-between gap-3 rounded-pill border border-border px-3 text-body text-foreground hover:border-separator-strong`}
        >
          Defined risk only
          <Switch id="ideas-defined" checked={settings.definedRiskOnly} onCheckedChange={(v) => onChange({ definedRiskOnly: v })} />
        </label>
      </div>
    </div>
  );
}
