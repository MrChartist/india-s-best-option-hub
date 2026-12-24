import type { ReactNode } from "react";
import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";

const round = (v: number) => Math.round(v * 1000) / 1000;

/** A labelled slider with a − and + either side, so a thumb can set an exact value without a careful drag. */
export function StepSlider({
  icon,
  label,
  value,
  min,
  max,
  step,
  nudge = step,
  onChange,
  readout,
  ariaLabel,
  valueText,
  disabled,
}: {
  icon: ReactNode;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** How far − and + move; defaults to one slider step. */
  nudge?: number;
  onChange: (v: number) => void;
  /** The value, or a control that sets it. */
  readout: ReactNode;
  ariaLabel: string;
  valueText?: string;
  disabled?: boolean;
}) {
  const move = (by: number) => onChange(round(Math.min(max, Math.max(min, value + by))));
  return (
    <div className="min-w-0">
      <div className="flex min-h-9 items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[14px] font-medium">
          {icon}
          {label}
        </span>
        <span className="flex items-center gap-2 font-num text-[15px] font-semibold tabular-nums">{readout}</span>
      </div>
      <div className="flex items-center gap-3">
        <Button type="button" variant="outline" size="icon" className="h-9 w-9 shrink-0 rounded-full max-sm:h-11 max-sm:w-11" onClick={() => move(-nudge)} disabled={disabled || value <= min} aria-label={`${label}: less`}>
          <Minus aria-hidden="true" />
        </Button>
        <Slider value={[value]} min={min} max={max} step={step} onValueChange={([v]) => onChange(v)} aria-label={ariaLabel} aria-valuetext={valueText} disabled={disabled} />
        <Button type="button" variant="outline" size="icon" className="h-9 w-9 shrink-0 rounded-full max-sm:h-11 max-sm:w-11" onClick={() => move(nudge)} disabled={disabled || value >= max} aria-label={`${label}: more`}>
          <Plus aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
