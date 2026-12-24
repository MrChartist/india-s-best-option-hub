/** Quantity in lots: a stepper, quick chips (1, 2, 5, 10, max affordable), units and the freeze-limit note. */
import { useEffect, useId, useState } from "react";
import { AlertTriangle, Minus, Plus } from "lucide-react";
import { Label } from "@/components/ui/label";
import { touchHitArea } from "@/components/ui/touch-target";
import { formatNumberIN } from "@/lib/options";
import { cn } from "@/lib/utils";

const QUICK = [1, 2, 5, 10];
const MAX_LOTS = 500;
const clamp = (n: number) => Math.max(1, Math.min(MAX_LOTS, Math.round(n)));
const STEP =
  "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-pill text-muted-foreground transition-colors duration-fast hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none disabled:opacity-40 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11";
const CHIP =
  "inline-flex h-7 items-center justify-center rounded-pill px-2.5 text-body-sm font-medium tabular-nums transition-colors duration-fast focus-visible:shadow-focus focus-visible:outline-none disabled:opacity-40";

export function LotsStepper({ lots, onLots, lotSize, maxLots, freezeNote }: { lots: number; onLots: (n: number) => void; lotSize: number; maxLots?: number; freezeNote?: string | null }) {
  const id = useId();
  const [text, setText] = useState(String(lots));
  useEffect(() => setText((t) => (Number(t) === lots ? t : String(lots))), [lots]);
  const commit = (t: string) => {
    const n = Number(t);
    if (t.trim() !== "" && Number.isFinite(n) && n >= 1) onLots(clamp(n));
  };
  return (
    <div className="grid min-w-0 gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <Label htmlFor={id}>Quantity</Label>
        <span className="text-body-sm text-muted-foreground tabular-nums">{lotSize > 0 ? `${formatNumberIN(lots * lotSize)} qty · lot ${formatNumberIN(lotSize)}` : "lot size unknown"}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex h-9 items-center rounded-pill bg-control-track [@media(pointer:coarse)]:h-11">
          <button type="button" className={STEP} onClick={() => onLots(clamp(lots - 1))} disabled={lots <= 1} aria-label="One lot fewer">
            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <input
            id={id}
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_LOTS}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              commit(e.target.value);
            }}
            onBlur={() => setText(String(lots))}
            aria-label="Lots"
            className="h-full w-12 bg-transparent text-center font-num text-body tabular-nums [appearance:textfield] focus:shadow-focus focus:outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          />
          <button type="button" className={STEP} onClick={() => onLots(clamp(lots + 1))} disabled={lots >= MAX_LOTS} aria-label="One lot more">
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
        <span className="text-body-sm text-muted-foreground">lots</span>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Quick lots">
          {QUICK.map((n) => (
            <button key={n} type="button" aria-pressed={lots === n} onClick={() => onLots(n)} className={cn(CHIP, touchHitArea, lots === n ? "bg-primary text-primary-foreground" : "bg-control-track text-muted-foreground hover:text-foreground")}>
              {n}
            </button>
          ))}
          {maxLots !== undefined ? (
            <button
              type="button"
              disabled={!(maxLots >= 1)}
              aria-pressed={maxLots >= 1 && lots === maxLots}
              onClick={() => maxLots >= 1 && onLots(clamp(maxLots))}
              title="The most whole lots your free funds cover (approx.)"
              aria-label={maxLots >= 1 ? `Max affordable: ${maxLots} lots` : "Max affordable: none"}
              className={cn(CHIP, touchHitArea, maxLots >= 1 && lots === maxLots ? "bg-primary text-primary-foreground" : "bg-control-track text-muted-foreground hover:text-foreground")}
            >
              Max{maxLots >= 1 ? ` ${formatNumberIN(maxLots)}` : ""}
            </button>
          ) : null}
        </div>
      </div>
      {freezeNote ? (
        <p className="flex items-start gap-1.5 text-body-sm text-warning" role="note">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {freezeNote}
        </p>
      ) : null}
    </div>
  );
}
