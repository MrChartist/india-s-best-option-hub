import { useEffect, useMemo, useState } from "react";
import { Award, Columns3, FolderOpen, Pin, Trash2, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useIsMobile } from "@/hooks/use-mobile";
import { tokenColor } from "@/lib/chartTheme";
import { formatDateIST } from "@/lib/options";
import { STRATEGY_TEMPLATES, resolveTemplate, type ResolveContext } from "@/lib/strategyTemplates";
import { addPin, loadPins, makePin, MAX_PINS, pinLegs, removePin, savePins, type ComparePin, type PinOrigin } from "@/lib/strategyLab/compare";
import { compareMetrics, type StrategyMetrics } from "@/lib/strategyLab/metrics";
import { cn } from "@/lib/utils";
import { formatMetric } from "./metricFormat";
import { LineSwatch, OverlayPayoffChart, type OverlaySeriesSpec } from "./OverlayPayoffChart";
import { decodeShare, loadSavedStrategies, toBuilderLegs, type BuilderLeg } from "./strategyState";

export interface ComparePanelProps {
  symbol: string;
  currentName: string;
  currentLegs: BuilderLeg[];
  /** Template resolution against the live chain; null until prices load. */
  resolveCtx: ResolveContext | null;
  /** Today's IST date: pins whose legs have all expired are left out. */
  today: string;
  spot: number;
  now: Date;
  r: number;
  q: number;
  lotSizeFor: (symbol: string, expiry: string) => number;
  metricsFor: (legs: BuilderLeg[]) => StrategyMetrics;
  /** Load a pinned strategy into the builder. */
  onOpen: (legs: BuilderLeg[], name: string) => void;
}

/** Distinct series tokens plus a dash each, so the curves separate without relying on hue. */
const STYLES = [
  { color: tokenColor("chart-2"), dash: undefined, swatch: "Solid" },
  { color: tokenColor("chart-4"), dash: "7 4", swatch: "Dashed" },
  { color: tokenColor("chart-5"), dash: "2 3", swatch: "Dotted" },
] as const;

const ORIGIN_LABEL: Record<PinOrigin, string> = { current: "Builder", saved: "Saved", template: "Template" };

export function ComparePanel(props: ComparePanelProps) {
  const { symbol, currentName, currentLegs, resolveCtx, today, spot, now, r, q, lotSizeFor, metricsFor, onOpen } = props;
  const narrow = useIsMobile();
  const [pins, setPins] = useState<ComparePin[]>(() => loadPins());
  useEffect(() => savePins(pins), [pins]);
  const [saved] = useState(() => loadSavedStrategies());

  const pin = (name: string, origin: PinOrigin, legs: BuilderLeg[]) => {
    if (!legs.length) return;
    setPins((p) => addPin(p, makePin({ name, symbol, origin, legs })));
  };

  const shown = useMemo(
    () =>
      pins
        .filter((p) => p.symbol === symbol)
        .map((p) => ({ pin: p, legs: pinLegs(p, lotSizeFor).filter((l) => l.expiry >= today) }))
        .filter((x) => x.legs.length > 0),
    [pins, symbol, lotSizeFor, today],
  );
  const hidden = pins.length - shown.length;
  const metrics = useMemo(() => shown.map((x) => metricsFor(x.legs)), [shown, metricsFor]);
  const rows = useMemo(() => compareMetrics(metrics), [metrics]);
  const series = useMemo<OverlaySeriesSpec[]>(
    () => shown.map((x, i) => ({ key: x.pin.id, label: x.pin.name, legs: x.legs, color: STYLES[i % STYLES.length].color, dash: STYLES[i % STYLES.length].dash })),
    [shown],
  );
  const savedHere = saved.filter((s) => s.symbol === symbol);
  const full = pins.length >= MAX_PINS;

  const addSaved = (id: string) => {
    const s = saved.find((x) => x.id === id);
    const st = s ? decodeShare(s.share, lotSizeFor) : null;
    if (s && st) pin(s.name, "saved", st.legs);
  };
  const addTemplate = (id: string) => {
    const t = STRATEGY_TEMPLATES.find((x) => x.id === id);
    if (!t || !resolveCtx) return;
    pin(t.name, "template", toBuilderLegs(resolveTemplate(t, resolveCtx)));
  };

  const best = (rowIdx: number, i: number) => rows[rowIdx].best.includes(i);

  return (
    <Card role="region" aria-label="Compare strategies">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            <Columns3 className="h-4 w-4 text-primary-ink" aria-hidden="true" /> Compare
            <Badge variant="neutral" className="font-num">
              {shown.length}/{MAX_PINS}
            </Badge>
          </CardTitle>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <Button type="button" size="sm" onClick={() => pin(currentName || "Current strategy", "current", currentLegs.filter((l) => l.enabled))} disabled={!currentLegs.some((l) => l.enabled)}>
              <Pin /> Pin current
            </Button>
            <Select value="" onValueChange={addSaved} disabled={savedHere.length === 0}>
              <SelectTrigger className="h-8 w-full min-w-0 sm:w-[150px]" aria-label="Pin a saved strategy">
                <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                <SelectValue placeholder={savedHere.length ? "Saved…" : "No saved"} />
              </SelectTrigger>
              <SelectContent>
                {savedHere.map((s) => (
                  <SelectItem key={s.id} value={s.id} className="text-body-sm">
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value="" onValueChange={addTemplate} disabled={!resolveCtx}>
              <SelectTrigger className="h-8 w-full min-w-0 sm:w-[160px]" aria-label="Pin a template">
                <SelectValue placeholder="Template…" />
              </SelectTrigger>
              <SelectContent>
                {(["Bullish", "Bearish", "Neutral", "Volatile"] as const).map((view) => {
                  const list = STRATEGY_TEMPLATES.filter((t) => t.view === view);
                  if (!list.length) return null;
                  return (
                    <SelectGroup key={view}>
                      <SelectLabel>{view}</SelectLabel>
                      {list.map((t) => (
                        <SelectItem key={t.id} value={t.id} className="text-body-sm">
                          {t.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  );
                })}
              </SelectContent>
            </Select>
          </div>
        </div>
        {full && <p className="text-body-sm text-muted-foreground">Up to {MAX_PINS} strategies. Pinning another replaces the oldest.</p>}
      </CardHeader>
      <CardContent className="space-y-4">
        {shown.length === 0 ? (
          <div className="rounded-md bg-control-track px-4 py-6 text-center">
            <p className="text-body font-medium">Nothing pinned yet</p>
            <p className="mt-1 text-body-sm text-muted-foreground">Pin the strategy you are building, a saved one or a template. Up to {MAX_PINS} sit side by side.</p>
          </div>
        ) : (
          <>
            <OverlayPayoffChart series={series} spot={spot} now={now} r={r} q={q} label={`Payoff of ${shown.map((x) => x.pin.name).join(", ")} at expiry`} />
            {narrow ? (
              <div className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2" role="list" aria-label="Pinned strategies (swipe)">
                {shown.map((x, i) => (
                  <article key={x.pin.id} role="listitem" aria-label={x.pin.name} className="w-[85%] shrink-0 snap-center rounded-tile border border-separator bg-card p-3 shadow-card">
                    <PinHeader pin={x.pin} index={i} onOpen={() => onOpen(x.legs, x.pin.name)} onRemove={() => setPins((p) => removePin(p, x.pin.id))} />
                    <dl className="mt-2 divide-y divide-separator text-body-sm">
                      {rows.map((row, ri) => (
                        <div key={row.key} className={cn("flex items-center justify-between gap-2 py-1.5", best(ri, i) && "-mx-1.5 rounded-md bg-wash-info px-1.5")}>
                          <dt className="text-muted-foreground">{row.label}</dt>
                          <dd className={cn("text-right font-num", best(ri, i) && "font-semibold")}>
                            {formatMetric(metrics[i], row.key)}
                            {best(ri, i) && <BestMark />}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </article>
                ))}
              </div>
            ) : (
              <div className="overflow-x-auto rounded-md border border-separator">
                <table className="w-full border-collapse text-body-sm">
                  <caption className="sr-only">Strategy figures side by side; the best value in each row is marked</caption>
                  <thead>
                    <tr className="bg-surface align-top">
                      <th scope="col" className="w-[22%] px-3 py-2 text-left text-label font-medium text-muted-foreground">Figure</th>
                      {shown.map((x, i) => (
                        <th key={x.pin.id} scope="col" className="px-3 py-2 text-right font-medium">
                          <PinHeader pin={x.pin} index={i} align="end" onOpen={() => onOpen(x.legs, x.pin.name)} onRemove={() => setPins((p) => removePin(p, x.pin.id))} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, ri) => (
                      <tr key={row.key} className="border-t border-separator">
                        <th scope="row" className="px-3 py-2.5 text-left font-normal text-muted-foreground" title={row.help}>
                          {row.label}
                        </th>
                        {shown.map((x, i) => (
                          <td key={x.pin.id} className={cn("px-3 py-2.5 text-right font-num", best(ri, i) && "bg-wash-info font-semibold")}>
                            {formatMetric(metrics[i], row.key)}
                            {best(ri, i) && <BestMark />}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="text-body-sm text-muted-foreground">
              Pins keep their entry prices from when they were pinned. Curves show P&L at each strategy&apos;s front expiry. Margin is approx.; probabilities assume a lognormal market.
            </p>
          </>
        )}
        {hidden > 0 && (
          <p className="text-body-sm text-muted-foreground">
            {hidden} pinned {hidden === 1 ? "strategy is" : "strategies are"} on another underlying or already expired and {hidden === 1 ? "is" : "are"} not shown.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function BestMark() {
  return (
    <>
      <Award className="ml-1 inline h-3.5 w-3.5 align-[-2px] text-info" aria-hidden="true" />
      <span className="sr-only"> (best)</span>
    </>
  );
}

function PinHeader({ pin, index, onOpen, onRemove, align = "start" }: { pin: ComparePin; index: number; onOpen: () => void; onRemove: () => void; align?: "start" | "end" }) {
  const style = STYLES[index % STYLES.length];
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", align === "end" ? "items-end" : "items-start")}>
      <span className="flex min-w-0 items-center gap-1.5">
        <LineSwatch color={style.color} dash={style.dash} />
        <span className="truncate font-medium text-foreground">{pin.name}</span>
      </span>
      <span className="text-micro font-normal text-muted-foreground">
        {ORIGIN_LABEL[pin.origin]} · pinned {formatDateIST(pin.pinnedAt)}
      </span>
      <span className="flex gap-1">
        <Button type="button" variant="ghost" size="pill" onClick={onOpen} aria-label={`Open ${pin.name} in the builder`}>
          <Upload /> Open
        </Button>
        <Button type="button" variant="ghost" size="pill" onClick={onRemove} aria-label={`Unpin ${pin.name}`}>
          <Trash2 />
        </Button>
      </span>
    </div>
  );
}
