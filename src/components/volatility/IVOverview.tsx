import { useMemo } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Activity, DatabaseZap, History, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { axisProps, chartColors, gridProps, tooltipCursor, tooltipLabelStyle, tooltipStyle } from "@/lib/chartTheme";
import { formatDateIST, type OHLC } from "@/lib/options";
import { REGIME_LABEL, countBySource, hvSnapshot, ivHvSeries, ivRegime } from "@/lib/volatility/history";
import type { BackfillProgress } from "@/lib/volatility/api";
import { DataState, EmptyState, HelpTip, LegendChip, PanelHeader, SampleWatermark, StatTile } from "./VolUi";
import { fmtVol } from "@/lib/volatility/format";
import { VolHero } from "./VolHero";
import type { IvBasis, IvRankResult } from "./useVolatility";
import { PROXY_OFFLINE_HINT } from "@/lib/marketData/setupHelp";

export interface IVOverviewProps {
  symbol: string;
  rank: IvRankResult;
  /** Live IV30 from the multi-expiry chain (percent). */
  iv30: number;
  iv30IsSample: boolean;
  bars: OHLC[] | undefined;
  /** The bars belong to the labelled sample history. */
  barsIsSample?: boolean;
  barsLoading: boolean;
  barsError: boolean;
  basis: IvBasis;
  onBasisChange?: (b: IvBasis) => void;
  canUseVix: boolean;
  backfill: { run: (days: number) => void; cancel: () => void; progress: BackfillProgress | null; running: boolean };
}

const shortDate = (iso: string) => {
  const s = formatDateIST(iso);
  return s.split(" ").slice(0, 2).join(" ");
};

export function IVOverview({ symbol, rank, iv30, iv30IsSample, bars, barsIsSample = false, barsLoading, barsError, basis, onBasisChange, canUseVix, backfill }: IVOverviewProps) {
  const hv = useMemo(() => (bars && bars.length ? hvSnapshot(bars) : null), [bars]);
  const series = useMemo(() => ivHvSeries(rank.history, bars ?? []), [rank.history, bars]);
  const counts = useMemo(() => countBySource(rank.history), [rank.history]);
  const { stats } = rank;
  const regime = ivRegime(stats.ivRank);

  const p = backfill.progress;

  return (
    <div className="space-y-4">
      <VolHero
        symbol={symbol}
        rank={rank}
        iv30={iv30}
        iv30IsSample={iv30IsSample}
        bars={bars}
        barsIsSample={barsIsSample}
        basis={basis}
        onBasisChange={onBasisChange}
        canUseVix={canUseVix}
      />

          {basis === "iv30" && rank.historySource !== "own" && (stats.insufficient || counts.bhavcopy < 60) ? (
            <div className="flex flex-col gap-2 rounded-tile border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-body font-semibold">
                  <DatabaseZap className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Build IV history from NSE bhavcopy
                </p>
                <p className="text-body-sm text-muted-foreground">
                  Downloads end-of-day F&amp;O prices through your proxy and solves IV30 for each day with Black-76. Results are saved in this browser.
                </p>
                {p ? (
                  <div className="mt-2 max-w-sm">
                    <Progress value={p.total ? (p.done / p.total) * 100 : 100} className="h-1.5" aria-label="Backfill progress" />
                    <p className="mt-1 text-body-sm text-muted-foreground">
                      {p.done} of {p.total} days · {p.added} added{p.failed ? ` · ${p.failed} failed` : ""}
                      {!backfill.running && p.failed >= 3 && p.added === 0 ? " · proxy or NSE archive unreachable" : ""}
                    </p>
                  </div>
                ) : null}
              </div>
              <div className="flex shrink-0 flex-wrap gap-1.5">
                {backfill.running ? (
                  <Button size="sm" variant="outline" onClick={backfill.cancel}>
                    <X aria-hidden="true" /> Stop
                  </Button>
                ) : (
                  [30, 90, 250].map((d) => (
                    <Button key={d} size="sm" variant={d === 30 ? "default" : "outline"} onClick={() => backfill.run(d)}>
                      {d === 30 ? <History aria-hidden="true" /> : null}
                      {d} days
                    </Button>
                  ))
                )}
                {backfill.running ? <Loader2 className="h-4 w-4 animate-spin self-center text-muted-foreground" aria-label="Running" /> : null}
              </div>
            </div>
          ) : null}

      <Card>
        <PanelHeader
          icon={Activity}
          title="Implied vs realised, last year"
          subtitle={`${rank.basisLabel}: ${rank.historySummary}. HV is computed from daily closes (Yahoo Finance via the proxy).`}
          right={
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <LegendChip color={chartColors.iv} label={rank.basisLabel === "India VIX" ? "India VIX" : "IV30"} />
                <LegendChip color={chartColors.spot} label="HV20" />
                <LegendChip color={chartColors.muted} label="HV60" dashed />
              </div>
          }
        />
        <CardContent className="p-4 pt-0">
          {rank.isLoading ? (
            <Skeleton className="h-[300px] w-full" />
          ) : series.length < 2 ? (
            <EmptyState
              className="min-h-[300px]"
              icon={History}
              title={barsLoading ? "Loading history…" : "Not enough history to chart yet"}
              body={
                barsError
                  ? `Daily candles are unavailable. ${PROXY_OFFLINE_HINT}`
                  : basis === "iv30"
                    ? "Use the bhavcopy backfill above, or keep the Option Chain open during market hours so end-of-day IV is recorded."
                    : "India VIX history could not be loaded from the proxy."
              }
            />
          ) : (
            <div className="relative h-[300px]" role="img" aria-label={`${rank.basisLabel} and realised volatility over time${rank.historyIsSample ? " (sample data)" : ""}`}>
              {rank.historyIsSample ? <SampleWatermark /> : null}
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={series} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid {...gridProps} />
                  <XAxis dataKey="date" {...axisProps} tickFormatter={shortDate} minTickGap={36} />
                  <YAxis {...axisProps} width={44} tickFormatter={(v: number) => `${v}%`} domain={["auto", "auto"]} />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    labelStyle={tooltipLabelStyle}
                    cursor={tooltipCursor}
                    labelFormatter={(l: string) => formatDateIST(l)}
                    formatter={(v: number, name: string) => [fmtVol(v), name]}
                  />
                  <Line type="monotone" dataKey="iv" name={rank.basisLabel} stroke={chartColors.iv} strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
                  <Line type="monotone" dataKey="hv20" name="HV20" stroke={chartColors.spot} strokeWidth={1.5} dot={false} connectNulls isAnimationActive={false} />
                  <Line type="monotone" dataKey="hv60" name="HV60" stroke={chartColors.muted} strokeWidth={1.25} strokeDasharray="4 3" dot={false} connectNulls isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
          <p className="mt-3 text-body-sm text-muted-foreground">
            {regime === "unknown" ? null : <span className="mr-1.5 font-semibold text-foreground">{REGIME_LABEL[regime]}.</span>}
            Educational label only: IV rank above 50 has historically favoured selling premium, below 20 buying it. It is not a trade signal.
          </p>
        </CardContent>
      </Card>

      <Card>
        <PanelHeader
          icon={Activity}
          title="Realised volatility estimators"
          subtitle="Annualised with 252 trading days. Different estimators use different parts of the daily bar."
        />
        <CardContent className="p-4 pt-0">
          <DataState
            status={hv ? "live" : barsLoading ? "loading" : "empty"}
            emptyText="Daily candles unavailable"
            emptyHint="Realised volatility needs daily candles from the local proxy (see Setup)."
            lines={2}
            minHeight={150}
          >
            <div className="grid grid-cols-2 gap-1.5 min-[360px]:grid-cols-3 sm:grid-cols-5 sm:gap-2.5">
              <StatTile label="C2C 10d" value={fmtVol(hv?.hv10)} />
              <StatTile label="C2C 20d" value={fmtVol(hv?.hv20)} />
              <StatTile label="C2C 60d" value={fmtVol(hv?.hv60)} />
              <StatTile label="Parkinson 20d" value={fmtVol(hv?.parkinson20)} help="Uses the daily high-low range. More efficient than close-to-close but ignores overnight gaps." />
              <StatTile label="Yang-Zhang 20d" value={fmtVol(hv?.yangZhang20)} help="Combines overnight gaps, open-to-close and the intraday range. Robust to drift and gaps." />
            </div>
          </DataState>
          <p className="mt-3 flex items-center gap-1.5 text-body-sm text-muted-foreground">
            <HelpTip text="IV rank needs at least 20 days of history. India VIX history comes from NSE (or Yahoo when NSE is down). Bhavcopy IV30 is solved in your browser from NSE end-of-day prices." />
            Sources: {counts.own ? `Own history · ${counts.own} days` : null}
            {counts.vix ? `${counts.vix} VIX days` : null}
            {counts.bhavcopy ? ` ${counts.bhavcopy} bhavcopy days` : null}
            {counts.snapshot ? ` ${counts.snapshot} recorded days` : null}
            {counts.sample ? `${counts.sample} sample days (illustration, not market data)` : null}
            {!counts.own && !counts.vix && !counts.bhavcopy && !counts.snapshot && !counts.sample ? "no IV history yet" : null}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
