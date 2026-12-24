import { useId } from "react";
import { Info, Play, RotateCcw, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Segmented } from "@/components/strategy/Segmented";
import { INTRADAY_STRATEGIES, INTRADAY_STRATEGY_LABEL, parseHhmm, type IntradayConfig, type IntradayStopMode, type IntradayStrategy } from "@/lib/backtest";
import { BROKER_PRESETS } from "@/lib/options";
import { FieldLabel, NumberField, Section } from "./BacktestForm";

export const INTRADAY_SYMBOLS = ["NIFTY", "BANKNIFTY", "SENSEX", "FINNIFTY", "MIDCPNIFTY"] as const;

const SHORT_LABEL: Record<IntradayStrategy, string> = { "short-straddle": "Straddle", "short-strangle": "Strangle", "iron-fly": "Iron fly" };

export interface IntradayFormProps {
  settings: IntradayConfig;
  onChange: (patch: Partial<IntradayConfig>) => void;
  onRun: () => void;
  onCancel: () => void;
  onReset: () => void;
  busy: boolean;
  resetKey: number;
  /** Why Run is unavailable (e.g. nothing recorded for this symbol); the button is disabled and this is shown. */
  disabledReason?: string | null;
}

function TimeField({ id, value, onChange, label }: { id: string; value: string; onChange: (v: string) => void; label: string }) {
  return (
    <div className="space-y-1">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        type="time"
        min="09:15"
        max="15:30"
        step={60}
        value={value}
        onChange={(e) => {
          if (Number.isFinite(parseHhmm(e.target.value))) onChange(e.target.value);
        }}
        className="font-num tabular-nums"
      />
    </div>
  );
}

/** Settings for the intraday (snapshot) backtester: strategy, entry and exit times, stop, target and re-entries. */
export function IntradayForm(p: IntradayFormProps) {
  const id = useId();
  const s = p.settings;
  const k = p.resetKey;
  return (
    <form
      className="space-y-4"
      aria-label="Intraday backtest settings"
      onSubmit={(e) => {
        e.preventDefault();
        if (!p.busy && !p.disabledReason) p.onRun();
      }}
    >
      <Section title="Data" id={`${id}-data`}>
        <p className="text-body-sm text-muted-foreground" role="note">
          Uses option-chain snapshots recorded on this device (about one a minute while the recorder ran; older days are kept as 5-minute bars). Days with holes in the recording are skipped and listed, never filled in.
        </p>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <FieldLabel htmlFor={`${id}-sym`}>Underlying</FieldLabel>
            <Select value={s.symbol} onValueChange={(v) => p.onChange({ symbol: v })}>
              <SelectTrigger id={`${id}-sym`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {INTRADAY_SYMBOLS.map((sym) => (
                  <SelectItem key={sym} value={sym}>
                    {sym}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <FieldLabel htmlFor={`${id}-gap`} hint="min">
              Max gap
            </FieldLabel>
            <NumberField key={`gap-${k}`} id={`${id}-gap`} value={s.maxGapMin} min={1} max={60} onCommit={(v) => p.onChange({ maxGapMin: Math.round(v ?? 10) })} describedBy={`${id}-gap-h`} />
          </div>
        </div>
        <p id={`${id}-gap-h`} className="text-body-sm text-muted-foreground">
          A day is skipped when two snapshots between entry and exit are more than {s.maxGapMin} minutes apart.
        </p>
      </Section>

      <Section title="Strategy" id={`${id}-strategy`}>
        <p className="text-body-sm text-muted-foreground">All three sell premium: short straddle, short strangle, or an iron fly with bought wings.</p>
        <Segmented<IntradayStrategy>
          ariaLabel="Intraday strategy"
          value={s.strategy}
          onChange={(v) => p.onChange({ strategy: v })}
          options={INTRADAY_STRATEGIES.map((v) => ({ value: v, label: SHORT_LABEL[v], title: INTRADAY_STRATEGY_LABEL[v] }))}
          size="md"
          fill
        />
        <div className="grid grid-cols-2 gap-2">
          {s.strategy === "short-strangle" ? (
            <div className="space-y-1">
              <FieldLabel htmlFor={`${id}-sigma`} hint="σ">
                Distance
              </FieldLabel>
              <NumberField key={`sig-${k}`} id={`${id}-sigma`} value={s.sigma} min={0} max={4} onCommit={(v) => p.onChange({ sigma: v ?? 1 })} />
            </div>
          ) : s.strategy === "iron-fly" ? (
            <div className="space-y-1">
              <FieldLabel htmlFor={`${id}-wing`} hint="strikes">
                Wings
              </FieldLabel>
              <NumberField key={`wing-${k}`} id={`${id}-wing`} value={s.wingSteps} min={1} max={40} onCommit={(v) => p.onChange({ wingSteps: Math.round(v ?? 4) })} />
            </div>
          ) : (
            <div className="space-y-1">
              <FieldLabel>Strikes</FieldLabel>
              <p className="flex h-9 items-center text-body-sm text-muted-foreground">ATM call and put</p>
            </div>
          )}
          <div className="space-y-1">
            <FieldLabel htmlFor={`${id}-lots`}>Lots</FieldLabel>
            <NumberField key={`lots-${k}`} id={`${id}-lots`} value={s.lots} min={1} max={500} onCommit={(v) => p.onChange({ lots: Math.round(v ?? 1) })} />
          </div>
        </div>
        <p className="text-body-sm text-muted-foreground">
          {s.strategy === "short-strangle"
            ? `Sells the call and put nearest F·e^(±${s.sigma}σ√T), with σ the ATM implied vol at entry.`
            : s.strategy === "iron-fly"
              ? `Sells the ATM straddle and buys wings ${s.wingSteps} strikes either side.`
              : "Sells the call and put at the strike nearest the index."}{" "}
          Nearest recorded expiry.
        </p>
        <div className="space-y-1">
          <FieldLabel htmlFor={`${id}-cap`}>Capital</FieldLabel>
          <NumberField key={`cap-${k}`} id={`${id}-cap`} prefix="₹" value={s.capital} min={10_000} max={1e10} onCommit={(v) => p.onChange({ capital: v ?? 500_000 })} />
        </div>
      </Section>

      <Section title="Entry and exit" id={`${id}-rules`}>
        <div className="grid grid-cols-2 gap-2">
          <TimeField id={`${id}-in`} label="Entry time" value={s.entryTime} onChange={(v) => p.onChange({ entryTime: v })} />
          <TimeField id={`${id}-out`} label="Exit time" value={s.exitTime} onChange={(v) => p.onChange({ exitTime: v })} />
          <div className="space-y-1">
            <FieldLabel htmlFor={`${id}-sl`}>Stop loss</FieldLabel>
            <NumberField key={`sl-${k}`} id={`${id}-sl`} optional placeholder="Off" suffix="%" value={s.stopPct} min={1} max={1000} onCommit={(v) => p.onChange({ stopPct: v })} />
          </div>
          <div className="space-y-1">
            <FieldLabel htmlFor={`${id}-tp`}>Target</FieldLabel>
            <NumberField key={`tp-${k}`} id={`${id}-tp`} optional placeholder="Off" suffix="%" value={s.targetPct} min={1} max={1000} onCommit={(v) => p.onChange({ targetPct: v })} />
          </div>
          <div className="space-y-1">
            <FieldLabel htmlFor={`${id}-re`} hint={s.stopMode === "leg" ? "per leg" : "per day"}>
              Re-entries
            </FieldLabel>
            <NumberField key={`re-${k}`} id={`${id}-re`} value={s.maxReentries} min={0} max={10} onCommit={(v) => p.onChange({ maxReentries: Math.round(v ?? 0) })} />
          </div>
          <div className="space-y-1">
            <FieldLabel htmlFor={`${id}-dte`} hint={s.maxDte === null ? "Any" : undefined}>
              Max DTE
            </FieldLabel>
            <NumberField key={`dte-${k}`} id={`${id}-dte`} optional placeholder="Any" value={s.maxDte} min={0} max={90} onCommit={(v) => p.onChange({ maxDte: v === null ? null : Math.round(v) })} />
          </div>
        </div>
        <div className="space-y-1">
          <FieldLabel>Stop and target apply to</FieldLabel>
          <Segmented<IntradayStopMode>
            ariaLabel="Stop and target apply to"
            value={s.stopMode}
            onChange={(v) => p.onChange({ stopMode: v })}
            options={[
              { value: "position", label: "Whole position", title: "One stop and target on the combined premium; all legs exit together" },
              { value: "leg", label: "Each leg", title: "Each sold leg has its own stop and target; the others stay open" },
            ]}
            size="md"
            fill
          />
        </div>
        {s.stopMode === "leg" ? (
          <label htmlFor={`${id}-trail`} className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-[14px] border border-border px-3 py-2">
            <span className="text-body-sm">
              <span className="block font-semibold text-foreground">Move the other leg's stop to cost</span>
              <span className="block text-muted-foreground">After one leg stops, every leg still open exits if it trades back to its entry price.</span>
            </span>
            <Switch id={`${id}-trail`} checked={s.trailToCost} onCheckedChange={(v) => p.onChange({ trailToCost: v })} disabled={s.stopPct === null} />
          </label>
        ) : null}
        <p className="text-body-sm text-muted-foreground">
          {s.stopMode === "leg"
            ? `Each sold leg stops when its own premium rises ${s.stopPct ?? "the stop"}${s.stopPct !== null ? "%" : ""} above its entry${s.targetPct !== null ? ` and takes profit when it falls ${s.targetPct}% below` : ""}; the other leg stays open until its own exit or ${s.exitTime}. Bought wings close with their sold leg. Re-entries are per leg: a stopped leg is sold again at the next snapshot at a fresh strike, up to ${s.maxReentries} time${s.maxReentries === 1 ? "" : "s"} a day for each leg.`
            : `Stop and target are a % of the premium collected by the whole position; all legs exit together. After a stop the whole strategy opens again at the next snapshot, up to ${s.maxReentries} time${s.maxReentries === 1 ? "" : "s"} a day.`}{" "}
          Checked at every snapshot; fills are at that snapshot's recorded prices. Max DTE 0 trades expiry days only.
        </p>
      </Section>

      <Section title="Costs" id={`${id}-costs`}>
        <div className="grid grid-cols-[1fr_96px] gap-2">
          <div className="space-y-1">
            <FieldLabel htmlFor={`${id}-broker`}>Broker</FieldLabel>
            <Select value={s.brokerId} onValueChange={(v) => p.onChange({ brokerId: v })}>
              <SelectTrigger id={`${id}-broker`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BROKER_PRESETS.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name} {b.perOrder > 0 ? `· ₹${b.perOrder}/order` : "· no brokerage"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <FieldLabel htmlFor={`${id}-slip`}>Slippage</FieldLabel>
            <NumberField key={`slip-${k}`} id={`${id}-slip`} suffix="%" value={s.slippagePct} min={0} max={20} onCommit={(v) => p.onChange({ slippagePct: v ?? 0 })} />
          </div>
        </div>
        <p className="text-body-sm text-muted-foreground">Slippage worsens every fill by this % of the price. STT, exchange, SEBI, stamp duty and GST at each date's rates.</p>
      </Section>

      <div className="sticky bottom-0 z-10 -mx-4 -mb-4 border-t border-border bg-card px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        {p.disabledReason && !p.busy ? (
          <p id={`${id}-run-reason`} className="mb-2 flex items-start gap-1.5 text-body-sm text-muted-foreground" role="status">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{p.disabledReason}</span>
          </p>
        ) : null}
        <div className="flex gap-2">
          {p.busy ? (
            <Button type="button" variant="outline" className="h-11 flex-1 sm:h-9" onClick={p.onCancel}>
              <Square aria-hidden="true" /> Cancel
            </Button>
          ) : (
            <Button type="submit" className="h-11 flex-1 sm:h-9" disabled={!!p.disabledReason} aria-describedby={p.disabledReason ? `${id}-run-reason` : undefined}>
              <Play aria-hidden="true" /> Run intraday backtest
            </Button>
          )}
          <Button type="button" variant="outline" size="icon" className="rounded-full max-sm:h-11 max-sm:w-11" onClick={p.onReset} aria-label="Reset intraday settings to defaults" title="Reset settings" disabled={p.busy}>
            <RotateCcw aria-hidden="true" />
          </Button>
        </div>
      </div>
    </form>
  );
}
