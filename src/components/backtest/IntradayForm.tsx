import { useId } from "react";
import { Play, RotateCcw, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Segmented } from "@/components/strategy/Segmented";
import { INTRADAY_STRATEGIES, INTRADAY_STRATEGY_LABEL, parseHhmm, type IntradayConfig, type IntradayStrategy } from "@/lib/backtest";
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
        if (!p.busy) p.onRun();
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
            <FieldLabel htmlFor={`${id}-re`} hint="per day">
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
        <p className="text-body-sm text-muted-foreground">
          Stop and target are a % of the premium collected, checked at every snapshot; fills are at that snapshot's prices. After a stop the strategy opens again at the next snapshot, up to {s.maxReentries} time{s.maxReentries === 1 ? "" : "s"} a day. Max DTE 0 trades expiry days only.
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

      <div className="sticky bottom-0 z-10 -mx-3 -mb-3 flex gap-2 rounded-b-tile border-t border-separator bg-card px-3 py-2.5">
        {p.busy ? (
          <Button type="button" variant="secondary" className="flex-1" onClick={p.onCancel}>
            <Square aria-hidden="true" /> Cancel
          </Button>
        ) : (
          <Button type="submit" className="flex-1">
            <Play aria-hidden="true" /> Run intraday backtest
          </Button>
        )}
        <Button type="button" variant="ghost" size="icon" onClick={p.onReset} aria-label="Reset intraday settings to defaults" title="Reset settings" disabled={p.busy}>
          <RotateCcw aria-hidden="true" />
        </Button>
      </div>
    </form>
  );
}
