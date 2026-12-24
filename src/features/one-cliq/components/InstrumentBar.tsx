import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatDateIST } from "@/lib/options";
import { daysToExpiryIST } from "@/lib/futures/carry";
import { LOT_PRESETS } from "../hooks/useTerminalConfig";
import type { TerminalConfig } from "../types";

interface Props {
  config: TerminalConfig;
  symbols: string[];
  expiries: { label: string; value: string }[];
  /** Display-only lot size; undefined when the contract's lot size is not known locally. */
  lotSize: number | undefined;
  onSymbol: (symbol: string) => void;
  onUpdate: <K extends keyof TerminalConfig>(key: K, value: TerminalConfig[K]) => void;
  onStepLots: (direction: 1 | -1) => void;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1 min-w-0">
      <Label className="text-[12px] text-muted-foreground font-medium">{label}</Label>
      {children}
    </div>
  );
}

/** Compact on desktop; 44px touch targets on phones. */
const TRIGGER = "h-9 text-body-sm max-sm:h-11";
const STEP_BTN = "shrink-0 max-sm:h-11 max-sm:w-11";

/** "29 Dec · 11d" for the closed expiry select (the year stays in the list). */
function expiryShortLabel(e: { label: string; value: string }, now: Date): string {
  const days = daysToExpiryIST(now, e.value);
  if (days === null) return e.label;
  return `${formatDateIST(e.value).replace(/ \d{4}$/, "")} · ${days}d`;
}

/** Days left, for the expiry list ("29 Dec 2026" then a quiet "11d"). */
function expiryDays(e: { value: string }, now: Date): string | null {
  const days = daysToExpiryIST(now, e.value);
  return days === null ? null : `${days}d`;
}

/**
 * The instrument row: exchange, segment, symbol, expiry, strikes, lots, product.
 *
 * Strikes are shown as read-only values here because they are driven by the
 * steppers on the quote cards and by Shift+arrow — two editable copies of the
 * same number is how a user ends up trading a strike they did not intend.
 */
export function InstrumentBar({ config, symbols, expiries, lotSize, onSymbol, onUpdate, onStepLots }: Props) {
  const now = new Date();
  const selectedExpiry = expiries.find((e) => e.value === config.expiry);
  return (
    <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-2">
      <Field label="Exchange">
        <Select value={config.exchange} onValueChange={(v) => onUpdate("exchange", v as TerminalConfig["exchange"])}>
          <SelectTrigger aria-label="Exchange" className={TRIGGER}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="NSE">NSE</SelectItem>
            <SelectItem value="BSE">BSE</SelectItem>
            <SelectItem value="MCX">MCX</SelectItem>
          </SelectContent>
        </Select>
      </Field>

      <Field label="Segment">
        <Select value={config.segment} onValueChange={(v) => onUpdate("segment", v as TerminalConfig["segment"])}>
          <SelectTrigger aria-label="Segment" className={TRIGGER}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="OPTIONS">Options</SelectItem>
            <SelectItem value="FUTURES">Futures</SelectItem>
          </SelectContent>
        </Select>
      </Field>

      <Field label="Symbol">
        <Select value={config.symbol} onValueChange={onSymbol}>
          <SelectTrigger aria-label="Symbol" className={TRIGGER}><SelectValue /></SelectTrigger>
          <SelectContent>
            {symbols.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
          </SelectContent>
        </Select>
      </Field>

      <Field label="Expiry">
        <Select
          value={config.expiry ?? ""}
          onValueChange={(v) => onUpdate("expiry", v)}
          disabled={expiries.length === 0}
        >
          <SelectTrigger aria-label="Expiry" className={TRIGGER}>
            <SelectValue placeholder={expiries.length ? "Select" : "Loading…"}>
              {selectedExpiry ? expiryShortLabel(selectedExpiry, now) : undefined}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {expiries.map((e) => {
              const days = expiryDays(e, now);
              return (
                <SelectItem key={e.value} value={e.value}>
                  {e.label}
                  {days ? <span className="text-muted-foreground tabular-nums"> · {days}</span> : null}
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
      </Field>

      <Field label="Call strike">
        <div className="h-9 max-sm:h-11 flex items-center px-3 rounded-pill border bg-card font-mono text-body-sm tabular-nums">
          {config.callStrike || "—"}
        </div>
      </Field>

      <Field label="Put strike">
        <div className="h-9 max-sm:h-11 flex items-center px-3 rounded-pill border bg-card font-mono text-body-sm tabular-nums">
          {config.putStrike || "—"}
        </div>
      </Field>

      <Field label={`Qty (1 lot = ${lotSize ?? "—"})`}>
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" className={STEP_BTN} onClick={() => onStepLots(-1)} disabled={config.lots <= 1} tabIndex={-1} aria-label="Fewer lots">
            <Minus className="h-3 w-3" />
          </Button>
          <Input aria-label="Quantity in lots"
            className="h-9 max-sm:h-11 text-body-sm text-center font-mono tabular-nums"
            value={config.lots}
            inputMode="numeric"
            onChange={(e) => {
              const n = parseInt(e.target.value, 10);
              onUpdate("lots", Number.isFinite(n) && n > 0 ? n : 1);
            }}
          />
          <Button variant="outline" size="icon" className={STEP_BTN} onClick={() => onStepLots(1)} tabIndex={-1} aria-label="More lots">
            <Plus className="h-3 w-3" />
          </Button>
        </div>
        <div className="flex gap-1 mt-0.5">
          {LOT_PRESETS.map((n, i) => (
            <button
              key={n}
              type="button"
              tabIndex={-1}
              onClick={() => onUpdate("lots", n)}
              className={`flex-1 min-h-7 text-[12px] py-0.5 max-sm:min-h-11 max-sm:text-body-sm rounded border transition-colors ${
                config.lots === n ? "border-primary text-primary-ink bg-primary/10" : "border-border text-muted-foreground hover:bg-accent"
              }`}
              title={`Press ${i + 1}`}
            >
              {n}
            </button>
          ))}
        </div>
      </Field>

      <Field label="Product type">
        <Select value={config.productType} onValueChange={(v) => onUpdate("productType", v as TerminalConfig["productType"])}>
          <SelectTrigger aria-label="Product type" className={TRIGGER}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="INTRADAY">Intraday</SelectItem>
            <SelectItem value="MARGIN">Margin</SelectItem>
          </SelectContent>
        </Select>
      </Field>
    </div>
  );
}
