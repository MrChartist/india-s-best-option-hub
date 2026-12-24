import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Grid3x3, Play, Square } from "lucide-react";
import { ScrollRegion } from "@/components/ScrollRegion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  SWEEP_PARAMS,
  SWEEP_SPECS,
  formatAxisValue,
  isAbortError,
  parseAxisValues,
  runSweep,
  type BacktestInput,
  type BacktestSettings,
  type SweepCell,
  type SweepOutput,
  type SweepParam,
} from "@/lib/backtest";
import { DASH, formatDateIST } from "@/lib/options";
import { cn } from "@/lib/utils";
import { InSampleNote } from "./InSampleNote";
import { heatWash, pct, ratio, signedCompact, signedINR } from "./format";

const defaultsText = (p: SweepParam) => SWEEP_SPECS[p].defaults.map((v) => (v === null ? "off" : String(v))).join(", ");

type SweepState = { status: "idle" } | { status: "running"; done: number; total: number } | { status: "error"; message: string };

export interface SweepPanelProps {
  /** Engine input of the last run: the sweep reuses its data and rules. */
  input: BacktestInput;
  /** Copy a cell's two values into the form. */
  onApply: (patch: Partial<BacktestSettings>) => void;
}

/** Grid of backtests over two parameters with an expectancy heatmap. Runs in the worker; cancelled on unmount. */
export function SweepPanel({ input, onApply }: SweepPanelProps) {
  const id = useId();
  const [xParam, setXParam] = useState<SweepParam>("dte");
  const [yParam, setYParam] = useState<SweepParam>("profitPct");
  const [xText, setXText] = useState(defaultsText("dte"));
  const [yText, setYText] = useState(defaultsText("profitPct"));
  const [state, setState] = useState<SweepState>({ status: "idle" });
  const [out, setOut] = useState<SweepOutput | null>(null);
  const [picked, setPicked] = useState<{ xi: number; yi: number } | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const xs = useMemo(() => parseAxisValues(xText, xParam), [xText, xParam]);
  const ys = useMemo(() => parseAxisValues(yText, yParam), [yText, yParam]);
  const same = xParam === yParam;
  const canRun = !same && xs.length > 0 && ys.length > 0;

  const run = useCallback(async () => {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setState({ status: "running", done: 0, total: xs.length * ys.length });
    setPicked(null);
    try {
      const { output } = await runSweep(
        { base: input.config, data: input.data, x: { param: xParam, values: xs }, y: { param: yParam, values: ys } },
        { signal: ac.signal, onProgress: (p) => setState({ status: "running", done: p.phase === "simulate" ? p.done : 0, total: p.total }) },
      );
      if (ac.signal.aborted) return;
      setOut(output);
      setPicked(output.best);
      setState({ status: "idle" });
    } catch (err) {
      if (isAbortError(err) || ac.signal.aborted) return;
      setState({ status: "error", message: err instanceof Error ? err.message : "The sweep could not finish" });
    } finally {
      if (abortRef.current === ac) abortRef.current = null;
    }
  }, [input, xParam, yParam, xs, ys]);

  const cancel = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setState({ status: "idle" });
  };

  const paramSelect = (axis: "x" | "y", value: SweepParam, set: (p: SweepParam) => void, setText: (t: string) => void) => (
    <Select
      value={value}
      onValueChange={(v) => {
        set(v as SweepParam);
        setText(defaultsText(v as SweepParam));
      }}
    >
      <SelectTrigger id={`${id}-${axis}`} aria-label={axis === "x" ? "Across (columns)" : "Down (rows)"}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {SWEEP_PARAMS.map((p) => (
          <SelectItem key={p} value={p}>
            {SWEEP_SPECS[p].label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  const running = state.status === "running";
  const cellAt = (xi: number, yi: number): SweepCell | undefined => out?.cells.find((c) => c.xi === xi && c.yi === yi);
  const maxAbs = out ? Math.max(0, ...out.cells.filter((c) => c.trades > 0 && Number.isFinite(c.expectancy)).map((c) => Math.abs(c.expectancy))) : 0;
  const sel = picked && out ? cellAt(picked.xi, picked.yi) : undefined;

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={`${id}-x`} className="text-[12.5px] font-medium text-muted-foreground">
            Across (columns)
          </Label>
          {paramSelect("x", xParam, setXParam, setXText)}
          <Input aria-label={`${SWEEP_SPECS[xParam].label} values`} value={xText} onChange={(e) => setXText(e.target.value)} className="font-num" />
          <p className="text-body-sm text-muted-foreground">{xs.map((v) => formatAxisValue(v, xParam)).join(" · ") || "Enter values separated by commas"}</p>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-y`} className="text-[12.5px] font-medium text-muted-foreground">
            Down (rows)
          </Label>
          {paramSelect("y", yParam, setYParam, setYText)}
          <Input aria-label={`${SWEEP_SPECS[yParam].label} values`} value={yText} onChange={(e) => setYText(e.target.value)} className="font-num" />
          <p className="text-body-sm text-muted-foreground">{ys.map((v) => formatAxisValue(v, yParam)).join(" · ") || "Enter values separated by commas"}</p>
        </div>
      </div>
      {same ? <p className="text-body-sm text-warning">Choose two different parameters.</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        {running ? (
          <Button variant="outline" onClick={cancel}>
            <Square aria-hidden="true" /> Cancel sweep
          </Button>
        ) : (
          <Button className="max-sm:h-11 max-sm:w-full" onClick={() => void run()} disabled={!canRun}>
            <Play aria-hidden="true" /> Run {xs.length * ys.length} backtests
          </Button>
        )}
        <p className="text-body-sm text-muted-foreground">Same data and rules as the last run; "off" turns an exit off. Up to 8 values per axis.</p>
      </div>
      {running ? (
        <div className="space-y-1" role="status" aria-live="polite">
          <p className="text-body-sm text-muted-foreground">
            Backtest {state.done} of {state.total}…
          </p>
          <Progress value={(state.done / Math.max(1, state.total)) * 100} aria-label="Sweep progress" />
        </div>
      ) : null}
      {state.status === "error" ? (
        <p role="alert" className="rounded-md bg-wash-loss px-3 py-2 text-body-sm text-bearish">
          {state.message}
        </p>
      ) : null}

      {out ? (
        <div className={cn("space-y-3", running && "opacity-60")}>
          <InSampleNote sweep />
          <figure className="space-y-1">
            <figcaption className="px-1 text-body-sm text-muted-foreground">
              Expectancy per trade (net) for {out.templateName} on {out.symbol}, {formatDateIST(out.range.from)} – {formatDateIST(out.range.to)} ·{" "}
              {out.source === "sample" ? "sample data, not market history" : "NSE bhavcopy closes"}. Select a cell for details.
            </figcaption>
            <ScrollRegion label="Sweep heatmap">
              <table className="w-full border-separate border-spacing-1 text-body-sm">
                <thead>
                  <tr>
                    <th scope="col" className="px-1 text-left text-label font-normal text-muted-foreground">
                      <span className="block">{SWEEP_SPECS[out.y.param].label} ↓</span>
                      <span className="block">{SWEEP_SPECS[out.x.param].label} →</span>
                    </th>
                    {out.x.values.map((v, xi) => (
                      <th key={xi} scope="col" className="px-1 text-center font-num text-label font-semibold text-foreground">
                        {formatAxisValue(v, out.x.param)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {out.y.values.map((yv, yi) => (
                    <tr key={yi}>
                      <th scope="row" className="px-1 text-left font-num text-label font-semibold text-foreground">
                        {formatAxisValue(yv, out.y.param)}
                      </th>
                      {out.x.values.map((xv, xi) => {
                        const c = cellAt(xi, yi);
                        const isBest = out.best?.xi === xi && out.best?.yi === yi;
                        const isSel = picked?.xi === xi && picked?.yi === yi;
                        const has = !!c && c.trades > 0;
                        const label = `${SWEEP_SPECS[out.x.param].label} ${formatAxisValue(xv, out.x.param)}, ${SWEEP_SPECS[out.y.param].label} ${formatAxisValue(yv, out.y.param)}: ${has ? `${signedINR(c.expectancy)} per trade over ${c.trades} trades` : "no trades"}${isBest ? " (best)" : ""}`;
                        return (
                          <td key={xi} className="p-0">
                            <button
                              type="button"
                              aria-label={label}
                              aria-pressed={isSel}
                              onClick={() => setPicked({ xi, yi })}
                              className={cn(
                                "flex h-11 w-full min-w-[44px] flex-col items-center justify-center rounded-md px-1 font-num tabular-nums transition-shadow duration-fast focus-visible:shadow-focus focus-visible:outline-none",
                                has ? "text-foreground" : "border border-border text-muted-foreground",
                                isSel && "ring-2 ring-foreground",
                                isBest && !isSel && "ring-1 ring-foreground/60",
                              )}
                              style={has ? { background: heatWash(c.expectancy, maxAbs) } : undefined}
                            >
                              <span className="text-body-sm font-semibold">{has ? signedCompact(c.expectancy) : DASH}</span>
                              <span className="text-[11px] leading-none text-muted-foreground">{has ? `${c.trades}${isBest ? " · best" : ""}` : "0"}</span>
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollRegion>
          </figure>
          {sel && picked ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-border px-3 py-2.5">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-body-sm sm:grid-cols-5">
                <div>
                  <dt className="text-[12.5px] font-medium text-muted-foreground">Expectancy</dt>
                  <dd className="font-num font-semibold">{signedINR(sel.expectancy)}</dd>
                </div>
                <div>
                  <dt className="text-[12.5px] font-medium text-muted-foreground">Net P&amp;L</dt>
                  <dd className="font-num font-semibold">{signedINR(sel.netPnl)}</dd>
                </div>
                <div>
                  <dt className="text-[12.5px] font-medium text-muted-foreground">Win rate</dt>
                  <dd className="font-num font-semibold">{pct(sel.winRate, 1)}</dd>
                </div>
                <div>
                  <dt className="text-[12.5px] font-medium text-muted-foreground">Max drawdown</dt>
                  <dd className="font-num font-semibold">{sel.maxDrawdown > 0 ? signedINR(-sel.maxDrawdown) : "₹0"}</dd>
                </div>
                <div>
                  <dt className="text-[12.5px] font-medium text-muted-foreground">Trades · PF</dt>
                  <dd className="font-num font-semibold">
                    {sel.trades} · {ratio(sel.profitFactor)}
                  </dd>
                </div>
              </dl>
              <Button
                size="pill"
                variant="outline"
                className="max-sm:h-11"
                onClick={() => {
                  const patch: Record<string, unknown> = { [out.x.param]: out.x.values[picked.xi], [out.y.param]: out.y.values[picked.yi] };
                  for (const p of [out.x.param, out.y.param]) if (SWEEP_SPECS[p].strikeMode) patch.strikeMode = SWEEP_SPECS[p].strikeMode;
                  onApply(patch as Partial<BacktestSettings>);
                }}
              >
                <Grid3x3 aria-hidden="true" /> Use these values
              </Button>
            </div>
          ) : null}
        </div>
      ) : !running ? (
        <p className="rounded-[14px] border border-dashed border-border px-3 py-4 text-center text-body-sm text-muted-foreground">
          Pick two parameters and run the grid to see which settings were robust across this period, not just the single best one.
        </p>
      ) : null}
    </div>
  );
}
