/** Strike selection for the Straddles page: rolling ATM, a fixed strike, or a custom CE/PE pair. */
import { useMemo } from "react";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectHint, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Button } from "@/components/ui/button";
import { usePhone } from "@/components/oi/usePhone";
import { formatStrike } from "@/lib/options";
import { strikesAround, type StrikeSelection } from "@/lib/straddles";

interface Props {
  selection: StrikeSelection;
  onSelection: (s: StrikeSelection) => void;
  strikes: number[];
  atm: number;
}

/** Strikes offered in the pickers: ±25 around ATM, plus any strike already chosen. */
function pickerStrikes(strikes: number[], atm: number, keep: number[]): number[] {
  const near = Number.isFinite(atm) ? strikesAround(strikes, atm, 25) : strikes.slice(0, 51);
  return [...new Set([...near, ...keep.filter((k) => Number.isFinite(k) && k > 0)])].sort((a, b) => a - b);
}

function StrikeSelect({ id, label, value, options, atm, onChange }: { id: string; label: string; value: number; options: number[]; atm: number; onChange: (k: number) => void }) {
  return (
    <div className="grid min-w-0 gap-1 max-sm:w-full">
      <Label htmlFor={id} className="text-label text-muted-foreground">{label}</Label>
      <Select value={Number.isFinite(value) ? String(value) : undefined} onValueChange={(v) => onChange(Number(v))} disabled={options.length === 0}>
        <SelectTrigger id={id} className="w-full font-num tabular-nums sm:w-[140px]">
          <SelectValue placeholder={options.length === 0 ? "No strikes" : "Strike"} />
        </SelectTrigger>
        <SelectContent className="max-h-[320px]">
          {options.map((k) => (
            <SelectItem key={k} value={String(k)} className="font-num tabular-nums">
              {formatStrike(k)}
              {k === atm ? <SelectHint className="font-semibold text-primary-ink">ATM</SelectHint> : null}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function StraddleControls({ selection, onSelection, strikes, atm }: Props) {
  const phone = usePhone();
  const sorted = useMemo(() => [...new Set(strikes)].sort((a, b) => a - b), [strikes]);
  const keepKey = selection.kind === "fixed" ? String(selection.strike) : selection.kind === "pair" ? `${selection.ce},${selection.pe}` : "";
  const options = useMemo(() => pickerStrikes(sorted, atm, keepKey ? keepKey.split(",").map(Number) : []), [sorted, atm, keepKey]);
  const atmIdx = sorted.indexOf(atm);
  const at = (offset: number) => (atmIdx >= 0 ? sorted[Math.min(sorted.length - 1, Math.max(0, atmIdx + offset))] : NaN);
  const hasAtm = Number.isFinite(atm) && atmIdx >= 0;

  const setMode = (kind: StrikeSelection["kind"]) => {
    if (kind === "atm") onSelection({ kind: "atm" });
    else if (kind === "fixed") onSelection({ kind: "fixed", strike: selection.kind === "pair" ? selection.ce : hasAtm ? atm : sorted[Math.floor(sorted.length / 2)] });
    else if (hasAtm) onSelection({ kind: "pair", ce: at(1), pe: at(-1) });
  };

  return (
    <div className="flex min-w-0 flex-wrap items-end gap-2 max-sm:w-full">
      <ToggleGroup type="single" size="sm" value={selection.kind} onValueChange={(v) => v && setMode(v as StrikeSelection["kind"])} aria-label="Strikes" className="max-sm:grid max-sm:w-full max-sm:grid-cols-3">
        <ToggleGroupItem value="atm" aria-label="ATM (rolling)" className="whitespace-nowrap">
          {phone ? "ATM" : "ATM (rolling)"}
        </ToggleGroupItem>
        <ToggleGroupItem value="fixed" aria-label="Fixed strike" className="whitespace-nowrap" disabled={sorted.length === 0}>
          {phone ? "Fixed" : "Fixed strike"}
        </ToggleGroupItem>
        <ToggleGroupItem value="pair" aria-label="Custom CE/PE" className="whitespace-nowrap" disabled={!hasAtm && selection.kind !== "pair"}>
          {phone ? "Custom" : "Custom CE/PE"}
        </ToggleGroupItem>
      </ToggleGroup>
      {selection.kind === "fixed" ? (
        <StrikeSelect id="straddle-strike" label="Strike" value={selection.strike} options={options} atm={atm} onChange={(k) => onSelection({ kind: "fixed", strike: k })} />
      ) : null}
      {selection.kind === "pair" ? (
        <div className="grid grid-cols-2 items-end gap-2 max-sm:w-full sm:flex sm:flex-wrap">
          <StrikeSelect id="straddle-ce" label="CE strike" value={selection.ce} options={options} atm={atm} onChange={(k) => onSelection({ kind: "pair", ce: k, pe: selection.pe })} />
          <StrikeSelect id="straddle-pe" label="PE strike" value={selection.pe} options={options} atm={atm} onChange={(k) => onSelection({ kind: "pair", ce: selection.ce, pe: k })} />
          {hasAtm ? (
            <div className="col-span-2 flex gap-1.5 max-sm:[&>button]:flex-1" role="group" aria-label="Strangle presets">
              {[1, 2, 3].map((n) => (
                <Button key={n} type="button" variant="outline" onClick={() => onSelection({ kind: "pair", ce: at(n), pe: at(-n) })} aria-label={`Strangle ${n} strike${n === 1 ? "" : "s"} either side of ATM`}>
                  ±{n}
                </Button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
