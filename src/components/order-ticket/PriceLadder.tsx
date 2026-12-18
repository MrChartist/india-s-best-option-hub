/**
 * A premium price field with a ladder: Bid / Mid / Ask / LTP chips fill it from the quote, − / +
 * move it one tick, and it snaps to the tick when you leave the field.
 */
import { useId } from "react";
import { AlertTriangle, Info, Minus, Plus } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { touchHitArea } from "@/components/ui/touch-target";
import { formatNumberIN } from "@/lib/options";
import { cn } from "@/lib/utils";
import { DEFAULT_TICK, nudgeTick, priceText, snapToTick, type LadderQuote } from "./ticketMath";

const CHIP =
  "inline-flex h-7 min-w-0 flex-1 flex-col items-center justify-center rounded-pill bg-control-track px-2 text-micro font-medium leading-tight text-muted-foreground transition-colors duration-fast hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none disabled:opacity-40 [@media(pointer:coarse)]:h-11";
const STEP =
  "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-pill bg-control-track text-muted-foreground transition-colors duration-fast hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11";

export function PriceLadder({
  label,
  value,
  onChange,
  quote,
  tick = DEFAULT_TICK,
  note,
  ariaDescribedBy,
}: {
  label: string;
  value: string;
  onChange: (text: string) => void;
  quote: LadderQuote | null;
  tick?: number;
  note?: { tone: "info" | "warning"; text: string } | null;
  ariaDescribedBy?: string;
}) {
  const id = useId();
  const v = Number(value);
  const mid = quote && quote.bid > 0 && quote.ask > 0 ? (quote.bid + quote.ask) / 2 : NaN;
  const chips: Array<[string, number]> = [
    ["Bid", quote?.bid ?? NaN],
    ["Mid", mid],
    ["Ask", quote?.ask ?? NaN],
    ["LTP", quote?.ltp ?? NaN],
  ];
  const set = (n: number) => onChange(priceText(snapToTick(n, tick)));
  return (
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-1.5">
        <button type="button" className={STEP} onClick={() => onChange(priceText(nudgeTick(v, -1, tick)))} aria-label={`${label}: one tick lower`}>
          <Minus className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <Input
          id={id}
          type="number"
          inputMode="decimal"
          min={tick}
          step={tick}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => {
            if (value.trim() && Number.isFinite(v) && v > 0) set(v);
          }}
          aria-describedby={[note ? `${id}-note` : "", ariaDescribedBy ?? ""].filter(Boolean).join(" ") || undefined}
          className="min-w-0 flex-1 text-right font-num tabular-nums"
          placeholder={Number.isFinite(mid) ? formatNumberIN(snapToTick(mid, tick), 2) : undefined}
        />
        <button type="button" className={STEP} onClick={() => onChange(priceText(nudgeTick(v, 1, tick)))} aria-label={`${label}: one tick higher`}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      <div className="flex gap-1" role="group" aria-label={`${label} from the quote`}>
        {chips.map(([k, px]) => (
          <button key={k} type="button" className={cn(CHIP, touchHitArea)} disabled={!(px > 0)} onClick={() => set(px)}>
            <span>
              <span className="sr-only">{label}: use </span>
              {k}
            </span>{" "}
            <span className="font-num tabular-nums text-foreground [@media(pointer:fine)]:sr-only">{px > 0 ? formatNumberIN(snapToTick(px, tick), 2) : "no price"}</span>
          </button>
        ))}
      </div>
      {note ? (
        <p id={`${id}-note`} className={cn("flex items-start gap-1.5 text-body-sm", note.tone === "warning" ? "text-warning" : "text-muted-foreground")} aria-live="polite">
          {note.tone === "warning" ? <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
          {note.text}
        </p>
      ) : null}
    </div>
  );
}
