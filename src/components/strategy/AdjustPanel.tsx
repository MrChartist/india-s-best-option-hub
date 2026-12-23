import { useMemo, useState } from "react";
import { Check, GitCompareArrows, Minus, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useIsMobile } from "@/hooks/use-mobile";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { tokenColor } from "@/lib/chartTheme";
import { formatINR, formatStrike } from "@/lib/options";
import { cn } from "@/lib/utils";
import {
  ADJUSTMENT_LABELS,
  applyAdjustment,
  legName,
  type AdjustContext,
  type AdjustmentKind,
  type AdjustmentResult,
  type AdjustmentSpec,
} from "@/lib/strategyLab/adjustments";
import { METRIC_ROWS, metricDelta, strategyMetrics, type DeltaTone, type MetricKey, type MetricsInput, type StrategyMetrics } from "@/lib/strategyLab/metrics";
import { formatChange, formatMetric } from "./metricFormat";
import { OverlayPayoffChart, type OverlaySeriesSpec } from "./OverlayPayoffChart";
import { Segmented } from "./Segmented";
import type { BuilderLeg } from "./strategyState";

export interface AdjustPanelProps {
  legs: BuilderLeg[];
  ctx: AdjustContext | null;
  metricsInput: MetricsInput;
  spec: AdjustmentSpec;
  onSpecChange: (spec: AdjustmentSpec) => void;
  onApply: (result: Extract<AdjustmentResult, { ok: true }>) => void;
  onDiscard: () => void;
}

const KINDS: AdjustmentKind[] = ["roll", "roll-out", "add-wings", "shift", "close", "hedge"];

const BEFORE_COLOR = tokenColor("muted-foreground");
const AFTER_COLOR = tokenColor("chart-1");

function specFor(kind: AdjustmentKind, prev: AdjustmentSpec, legs: BuilderLeg[]): AdjustmentSpec {
  const leg = "leg" in prev ? prev.leg : Math.max(0, legs.findIndex((l) => l.enabled));
  switch (kind) {
    case "roll":
      return { kind, leg, steps: 1 };
    case "roll-out":
    case "close":
      return { kind, leg };
    case "add-wings":
      return { kind, width: 4 };
    case "shift":
      return { kind, steps: 1 };
    case "hedge":
      return { kind, instrument: "option" };
  }
}

export function AdjustPanel({ legs, ctx, metricsInput, spec, onSpecChange, onApply, onDiscard }: AdjustPanelProps) {
  const result = useMemo<AdjustmentResult>(
    () => (ctx ? applyAdjustment(legs, spec, ctx) : { ok: false, reason: "Waiting for prices." }),
    [legs, spec, ctx],
  );
  const before = useMemo(() => strategyMetrics(legs, metricsInput), [legs, metricsInput]);
  const after = useMemo(() => (result.ok ? strategyMetrics(result.legs, metricsInput, result.booked) : null), [result, metricsInput]);
  const [showGreeks, setShowGreeks] = useState(true);
  // Phones: the change sits under the After figure, so the table keeps three columns at 320 px.
  const narrow = useIsMobile();

  const series = useMemo<OverlaySeriesSpec[]>(() => {
    const out: OverlaySeriesSpec[] = [{ key: "before", label: "Before (current)", legs, color: BEFORE_COLOR, dash: "6 4", width: 1.75 }];
    if (result.ok) out.push({ key: "after", label: `After: ${result.title}`, legs: result.legs, booked: result.booked, color: AFTER_COLOR, width: 2.25 });
    return out;
  }, [legs, result]);

  const enabledLegs = legs.map((l, i) => ({ l, i })).filter(({ l }) => l.enabled);
  const legPicker = "leg" in spec && (
    <Select value={String(spec.leg)} onValueChange={(v) => onSpecChange({ ...spec, leg: Number(v) } as AdjustmentSpec)}>
      <SelectTrigger className="w-full min-w-0 sm:w-[280px]" aria-label="Leg to adjust">
        <SelectValue placeholder="Pick a leg" />
      </SelectTrigger>
      <SelectContent>
        {enabledLegs.map(({ l, i }) => (
          <SelectItem key={l.id} value={String(i)} className="text-body-sm">
            {legName(l)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  const step = ctx?.step ?? 50;
  const stepper = (value: number, set: (v: number) => void, o: { label: string; min: number; max: number; unit: (v: number) => string }) => (
    <div className="flex items-center gap-1.5" role="group" aria-label={o.label}>
      <Button type="button" variant="outline" size="icon" aria-label={`${o.label}: less`} disabled={value <= o.min} onClick={() => set(Math.max(o.min, value - 1 === 0 && o.min < 0 ? -1 : value - 1))}>
        <Minus />
      </Button>
      <span className="min-w-[8.5rem] text-center font-num text-body-sm" aria-live="polite">
        {o.unit(value)}
      </span>
      <Button type="button" variant="outline" size="icon" aria-label={`${o.label}: more`} disabled={value >= o.max} onClick={() => set(Math.min(o.max, value + 1 === 0 && o.min < 0 ? 1 : value + 1))}>
        <Plus />
      </Button>
    </div>
  );

  const signedSteps = (v: number) => `${v > 0 ? "+" : "−"}${Math.abs(v)} strike${Math.abs(v) === 1 ? "" : "s"} (${v > 0 ? "+" : "−"}${formatStrike(Math.abs(v) * step)})`;

  return (
    <Card role="region" aria-label="Adjust strategy">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            <GitCompareArrows className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Adjust
            <span className="text-body-sm font-normal text-muted-foreground">before and after</span>
          </CardTitle>
          <div className="flex gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onDiscard}>
              <X /> Discard
            </Button>
            <Button type="button" size="sm" disabled={!result.ok} onClick={() => result.ok && onApply(result)}>
              <Check /> Apply
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Adjustment">
          {KINDS.map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={spec.kind === k}
              onClick={() => onSpecChange(specFor(k, spec, legs))}
              className={cn(
                "min-h-8 rounded-pill border px-3 text-body-sm font-medium transition-colors duration-fast ease-out focus-visible:outline-none focus-visible:shadow-focus [@media(pointer:coarse)]:min-h-11",
                spec.kind === k ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              {ADJUSTMENT_LABELS[k]}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {legPicker}
          {spec.kind === "roll" &&
            stepper(spec.steps, (v) => onSpecChange({ ...spec, steps: v }), { label: "Roll by", min: -20, max: 20, unit: signedSteps })}
          {spec.kind === "shift" &&
            stepper(spec.steps, (v) => onSpecChange({ ...spec, steps: v }), { label: "Shift by", min: -20, max: 20, unit: signedSteps })}
          {spec.kind === "add-wings" &&
            stepper(spec.width, (v) => onSpecChange({ ...spec, width: v }), {
              label: "Wing width",
              min: 1,
              max: 30,
              unit: (v) => `${v} strike${v === 1 ? "" : "s"} out (${formatStrike(v * step)})`,
            })}
          {spec.kind === "hedge" && (
            <Segmented
              size="md"
              ariaLabel="Hedge with"
              value={spec.instrument}
              onChange={(v) => onSpecChange({ kind: "hedge", instrument: v })}
              options={[
                { value: "option", label: "Options", title: "Buy ~0.35Δ options on the other side" },
                { value: "future", label: "Futures", title: "Trade futures against the net delta" },
              ]}
            />
          )}
        </div>

        {!result.ok ? (
          <p role="status" className="rounded-md bg-control-track px-3 py-2.5 text-body-sm text-muted-foreground">
            {result.reason}
          </p>
        ) : (
          <div role="status" className="space-y-1 text-body-sm">
            <p className="font-medium">{result.title}</p>
            <ul className="list-inside list-disc text-muted-foreground">
              {result.changes.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            {result.booked !== 0 && (
              <p>
                Booked on the legs closed: <span className={cn("font-num font-semibold", result.booked >= 0 ? "text-bullish" : "text-bearish")}>{formatINR(result.booked, { decimals: 0 })}</span>
                <span className="text-muted-foreground"> (included in the After curve and figures)</span>
              </p>
            )}
          </div>
        )}

        <OverlayPayoffChart
          series={series}
          spot={metricsInput.spot}
          now={metricsInput.now}
          r={metricsInput.r}
          q={metricsInput.q}
          label={result.ok ? `Payoff before and after: ${result.title}` : "Payoff before adjustment"}
        />

        <div className="flex items-center justify-between gap-2">
          <h3 className="text-label text-muted-foreground">What changes</h3>
          <Button type="button" variant="ghost" size="pill" onClick={() => setShowGreeks((v) => !v)} aria-expanded={showGreeks}>
            {showGreeks ? "Hide Greeks" : "Show Greeks"}
          </Button>
        </div>
        <div className="overflow-x-auto rounded-md border border-separator">
          <table className="w-full border-collapse text-body-sm">
            <caption className="sr-only">Strategy figures before and after the adjustment</caption>
            <thead>
              <tr className="bg-surface text-label text-muted-foreground">
                <th scope="col" className="px-1.5 py-2 text-left font-medium sm:px-2.5">Figure</th>
                <th scope="col" className="px-1.5 py-2 text-right font-medium sm:px-2">Before</th>
                <th scope="col" className="px-1.5 py-2 text-right font-medium sm:px-2">After</th>
                {!narrow && (
                  <th scope="col" className="px-1.5 py-2 text-right font-medium sm:px-2.5">
                    Change
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {METRIC_ROWS.filter((r) => showGreeks || !["delta", "gamma", "theta", "vega"].includes(r.key)).map((row) => {
                const d = after ? metricDelta(before, after, row) : null;
                return (
                  <tr key={row.key} className="border-t border-separator">
                    <th scope="row" className="px-1.5 py-2 text-left font-normal text-muted-foreground sm:px-2.5" title={row.help}>
                      {row.label}
                    </th>
                    <td className="px-1.5 py-2 text-right font-num sm:px-2">
                      <MetricText m={before} k={row.key} />
                    </td>
                    <td className="px-1.5 py-2 text-right font-num font-medium sm:px-2">
                      {after ? <MetricText m={after} k={row.key} /> : "—"}
                      {narrow && after && (
                        <span className={cn("block text-micro font-normal", toneText(d?.tone))}>
                          {formatChange(row.key, before, after)}
                          <ToneLabel tone={d?.tone} />
                        </span>
                      )}
                    </td>
                    {!narrow && (
                      <td className={cn("px-1.5 py-2 text-right font-num sm:px-2.5", toneText(d?.tone), d?.tone === "better" && "bg-wash-profit", d?.tone === "worse" && "bg-wash-loss")}>
                        {after ? formatChange(row.key, before, after) : "—"}
                        <ToneLabel tone={d?.tone} />
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-body-sm text-muted-foreground">
          Legs are closed and opened at today's quotes in the builder's price setting (Mid, LTP or Natural). Margin is approx. (SPAN-style estimate). Probabilities use a lognormal model and are not forecasts.
        </p>
      </CardContent>
    </Card>
  );
}

const toneText = (tone: DeltaTone | undefined) => (tone === "better" ? "text-bullish" : tone === "worse" ? "text-bearish" : "text-muted-foreground");

function ToneLabel({ tone }: { tone: DeltaTone | undefined }) {
  return tone && tone !== "neutral" ? <span className="sr-only">{tone === "better" ? " (better)" : " (worse)"}</span> : null;
}

/** One figure; breakevens stack one per line so the table fits a 320 px phone. */
function MetricText({ m, k }: { m: StrategyMetrics; k: MetricKey }) {
  if (k !== "breakevens" || m.breakevens.length < 2) return <>{formatMetric(m, k)}</>;
  return (
    <>
      {m.breakevens.map((b) => (
        <span key={b} className="block">
          {formatStrike(Math.round(b))}
        </span>
      ))}
    </>
  );
}
