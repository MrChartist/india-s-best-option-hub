/**
 * "Protect": stop-loss, target, trailing stop, move-to-cost and time exit for a new order (or, in
 * the Edit exits popover, for an open position). Stop and target take points, percent, ₹ per lot or
 * an absolute premium; switching the unit converts the value. Collapsed by default and remembered.
 */
import { useId, type ReactNode } from "react";
import { ChevronRight, Info, ShieldAlert, ShieldCheck } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { touchHitArea } from "@/components/ui/touch-target";
import { formatNumberIN } from "@/lib/options";
import { useRememberedToggle } from "@/lib/ui/useRememberedToggle";
import { cn } from "@/lib/utils";
import { Segmented } from "./Segmented";
import { draftSummary, resolveExits, type ExitDraft } from "./exitDraft";
import { EXIT_UNIT_LABEL, EXIT_UNIT_NAME, convertExitValue, exitToPrice, formatRatio, priceToExit, rewardRisk, rupees, trailExample, type ExitBasis, type ExitUnit } from "./ticketMath";

const ALL_UNITS: ExitUnit[] = ["pts", "pct", "rs", "price"];

export interface ExitsEditorProps {
  draft: ExitDraft;
  onDraft: (patch: Partial<ExitDraft>) => void;
  basis: ExitBasis & { lots: number };
  /** Units offered for stop and target (1Cliq has no entry before the fill, so no absolute price). */
  units?: ExitUnit[];
  /** When set, the paper-engine exits (trailing, move to cost, time) are disabled with this reason. */
  paperOnlyReason?: string;
  /** Extra note under the editor (where the exits run). */
  footnote?: ReactNode;
  now?: Date;
  /** Lay the rows out in columns on wide screens (1Cliq's full-width card). */
  wide?: boolean;
}

function LevelHint({ kind, raw, unit, basis }: { kind: "sl" | "target"; raw: string; unit: ExitUnit; basis: ExitBasis }) {
  const v = Number(raw);
  if (!raw.trim() || !(v > 0)) return null;
  if (unit === "price") {
    const pts = priceToExit(kind, v, "pts", basis);
    const pct = priceToExit(kind, v, "pct", basis);
    if (!Number.isFinite(pts)) return null;
    return (
      <span className="tabular-nums">
        {formatNumberIN(Math.abs(pts), 2)} pts{Number.isFinite(pct) ? ` (${formatNumberIN(Math.abs(pct), 1)}%)` : ""} from entry
      </span>
    );
  }
  const px = exitToPrice(kind, v, unit, basis);
  return Number.isFinite(px) ? <span className="tabular-nums">premium {formatNumberIN(px, 2)}</span> : <span>applied to the fill price</span>;
}

function LevelRow({ kind, draft, onDraft, basis, units }: { kind: "sl" | "target"; draft: ExitDraft; onDraft: ExitsEditorProps["onDraft"]; basis: ExitBasis; units: ExitUnit[] }) {
  const id = useId();
  const raw = kind === "sl" ? draft.sl : draft.target;
  const unit = kind === "sl" ? draft.slUnit : draft.targetUnit;
  const label = kind === "sl" ? "Stop-loss" : "Target";
  const set = (text: string, u: ExitUnit = unit) => onDraft(kind === "sl" ? { sl: text, slUnit: u } : { target: text, targetUnit: u });
  const switchUnit = (u: ExitUnit) => {
    const v = Number(raw);
    if (!raw.trim() || !(v > 0)) return set(raw, u);
    const next = convertExitValue(kind, v, unit, u, basis);
    set(Number.isFinite(next) && next > 0 ? String(next) : "", u);
  };
  return (
    <div className="grid gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id}>{label}</Label>
        <span className="text-body-sm text-muted-foreground">
          <LevelHint kind={kind} raw={raw} unit={unit} basis={basis} />
        </span>
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <Input
          id={id}
          type="number"
          inputMode="decimal"
          min={0}
          step={unit === "price" || unit === "pts" ? 0.05 : unit === "pct" ? 0.5 : 50}
          value={raw}
          onChange={(e) => set(e.target.value)}
          placeholder="Off"
          aria-label={`${label} in ${EXIT_UNIT_NAME[unit]}`}
          className="w-24 min-w-0 flex-1 text-right font-num tabular-nums"
        />
        <Segmented<ExitUnit> value={unit} onChange={switchUnit} ariaLabel={`${label} unit`} options={units.map((u) => ({ value: u, label: EXIT_UNIT_LABEL[u], ariaLabel: EXIT_UNIT_NAME[u] }))} className="shrink-0" />
      </div>
    </div>
  );
}

function ToggleRow({ id, label, checked, onChecked, disabled, disabledReason, children }: { id: string; label: string; checked: boolean; onChecked: (v: boolean) => void; disabled?: boolean; disabledReason?: string; children?: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id} className={cn(disabled && "text-muted-foreground")}>
          {label}
        </Label>
        <Switch id={id} checked={checked && !disabled} onCheckedChange={onChecked} disabled={disabled} aria-describedby={disabledReason ? `${id}-why` : undefined} />
      </div>
      {disabled && disabledReason ? (
        <p id={`${id}-why`} className="flex items-start gap-1.5 text-body-sm text-muted-foreground">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {disabledReason}
        </p>
      ) : checked ? (
        children
      ) : null}
    </div>
  );
}

export function ExitsEditor({ draft, onDraft, basis, units = ALL_UNITS, paperOnlyReason, footnote, now, wide }: ExitsEditorProps) {
  const uid = useId();
  const resolved = resolveExits(draft, basis, now);
  const rr = rewardRisk(basis, resolved.slPrice, resolved.targetPrice);
  const both = Number.isFinite(resolved.slPrice) && Number.isFinite(resolved.targetPrice);
  const trailAmount = Number(draft.trail);
  const example = draft.trailOn && trailAmount > 0 ? trailExample(basis.side, basis.entry, { unit: draft.trailUnit, amount: trailAmount, ...(Number(draft.trailAfter) > 0 ? { activateAfter: Number(draft.trailAfter) } : {}) }) : null;
  const favour = basis.side === "BUY" ? "rises" : "falls";
  return (
    <div className={cn(wide ? "grid items-start gap-x-6 gap-y-3 md:grid-cols-2 xl:grid-cols-4 [&>*]:min-w-0" : "space-y-3")}>
      <LevelRow kind="sl" draft={draft} onDraft={onDraft} basis={basis} units={units} />
      <LevelRow kind="target" draft={draft} onDraft={onDraft} basis={basis} units={units} />
      {Number.isFinite(rr.risk) || Number.isFinite(rr.reward) ? (
        <p className={cn("flex flex-wrap gap-x-3 gap-y-0.5 text-body-sm tabular-nums", wide && "col-span-full")} aria-live="polite" data-testid="ticket-rr">
          {Number.isFinite(rr.risk) ? (
            <span>
              Risk <span className="font-semibold text-bearish">{rupees(rr.risk)}</span>
            </span>
          ) : null}
          {Number.isFinite(rr.reward) ? (
            <span>
              Reward <span className="font-semibold text-bullish">{rupees(rr.reward)}</span>
            </span>
          ) : null}
          {Number.isFinite(rr.ratio) ? (
            <span>
              R:R <span className="font-semibold">{formatRatio(rr.ratio)}</span>
            </span>
          ) : null}
        </p>
      ) : null}
      {both ? <p className={cn("text-body-sm text-muted-foreground", wide && "col-span-full")}>OCO bracket: whichever of the stop and the target hits first closes the position and cancels the other.</p> : null}

      <ToggleRow id={`${uid}-trail`} label="Trailing stop" checked={draft.trailOn} onChecked={(v) => onDraft({ trailOn: v })} disabled={!!paperOnlyReason} disabledReason={paperOnlyReason ? `Paper only for now. ${paperOnlyReason}` : undefined}>
        <div className="grid gap-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Label htmlFor={`${uid}-trail-amt`} className="text-body-sm text-muted-foreground">
              Trail by
            </Label>
            <Input id={`${uid}-trail-amt`} type="number" inputMode="decimal" min={0} step={draft.trailUnit === "pct" ? 0.5 : 0.05} value={draft.trail} onChange={(e) => onDraft({ trail: e.target.value })} className="w-20 min-w-0 flex-1 text-right font-num tabular-nums" />
            <Segmented<"pts" | "pct">
              value={draft.trailUnit}
              onChange={(u) => onDraft({ trailUnit: u })}
              ariaLabel="Trail unit"
              options={[
                { value: "pts", label: "Pts", ariaLabel: "points" },
                { value: "pct", label: "%", ariaLabel: "percent" },
              ]}
            />
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <Label htmlFor={`${uid}-trail-after`} className="text-body-sm text-muted-foreground">
              Start after +
            </Label>
            <Input id={`${uid}-trail-after`} type="number" inputMode="decimal" min={0} step={0.05} value={draft.trailAfter} onChange={(e) => onDraft({ trailAfter: e.target.value })} placeholder="At once" className="w-20 min-w-0 flex-1 text-right font-num tabular-nums" />
            <span className="text-body-sm text-muted-foreground">pts</span>
          </div>
          <p className="text-body-sm text-muted-foreground" data-testid="trail-example">
            {example
              ? `Example: SL moves to ${formatNumberIN(example.stop, 2)} when LTP reaches ${formatNumberIN(example.reach, 2)}. It only moves as the premium ${favour}, never back.`
              : `The stop follows the best price by this amount as the premium ${favour}, and never moves back.`}
          </p>
        </div>
      </ToggleRow>

      <ToggleRow id={`${uid}-be`} label="Move SL to cost" checked={draft.beOn} onChecked={(v) => onDraft({ beOn: v })} disabled={!!paperOnlyReason} disabledReason={paperOnlyReason ? "Paper only for now." : undefined}>
        <div className="flex min-w-0 items-center gap-2">
          <Label htmlFor={`${uid}-be-after`} className="text-body-sm text-muted-foreground">
            After +
          </Label>
          <Input id={`${uid}-be-after`} type="number" inputMode="decimal" min={0} step={0.05} value={draft.beAfter} onChange={(e) => onDraft({ beAfter: e.target.value })} className="w-20 min-w-0 flex-1 text-right font-num tabular-nums" />
          <span className="text-body-sm text-muted-foreground">pts in profit</span>
        </div>
      </ToggleRow>

      <ToggleRow id={`${uid}-time`} label="Time exit (IST)" checked={draft.timeOn} onChecked={(v) => onDraft({ timeOn: v })} disabled={!!paperOnlyReason} disabledReason={paperOnlyReason ? "Paper only for now." : undefined}>
        <div className="flex min-w-0 items-center gap-2">
          <Label htmlFor={`${uid}-time-at`} className="text-body-sm text-muted-foreground">
            Square off at
          </Label>
          <Input id={`${uid}-time-at`} type="time" min="09:15" max="15:30" step={60} value={draft.time} onChange={(e) => onDraft({ time: e.target.value })} className="w-28 min-w-0 font-num tabular-nums" />
        </div>
      </ToggleRow>

      {resolved.errors.length ? (
        <ul className={cn("space-y-1 text-body-sm text-bearish", wide && "col-span-full")} aria-live="polite" aria-label="Exit problems">
          {resolved.errors.map((e) => (
            <li key={e} className="flex items-start gap-1.5">
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {e}
            </li>
          ))}
        </ul>
      ) : null}
      {footnote ? <p className={cn("text-body-sm text-muted-foreground", wide && "col-span-full")}>{footnote}</p> : null}
    </div>
  );
}

/** The collapsible wrapper: "Protect" with a one-line summary while closed. */
export function ProtectSection({ section = "order-ticket-protect", ...props }: ExitsEditorProps & { section?: string }) {
  const [open, , toggle] = useRememberedToggle(section, false);
  const id = useId();
  const resolved = resolveExits(props.draft, props.basis, props.now);
  const summary = draftSummary(props.draft, resolved);
  return (
    <section className="rounded-tile border border-separator" aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`} className="m-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-body`}
          onClick={toggle}
          className={cn("flex min-h-11 w-full items-center gap-2 rounded-tile px-3 py-2 text-left focus-visible:shadow-focus focus-visible:outline-none", touchHitArea)}
        >
          {summary ? <ShieldCheck className="h-4 w-4 shrink-0 text-bullish" aria-hidden="true" /> : <ShieldAlert className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
          <span className="font-medium">Protect</span>
          <span className="min-w-0 flex-1 truncate text-body-sm text-muted-foreground">{summary || "Stop-loss, target, trailing stop, time exit"}</span>
          {resolved.errors.length ? <span className="sr-only">has problems</span> : null}
          <ChevronRight className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-fast", open && "rotate-90")} aria-hidden="true" />
        </button>
      </h3>
      {open ? (
        <div id={`${id}-body`} className="px-3 pb-3">
          <ExitsEditor {...props} />
        </div>
      ) : null}
    </section>
  );
}
