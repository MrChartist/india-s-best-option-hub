/**
 * Own IV and skew history from the local proxy (GET /api/x/iv-history): skew history (risk
 * reversal and butterfly with a 10th–90th percentile band), ATM IV term structure over time (near,
 * next, monthly) and IV30 against realised volatility from daily closes.
 *
 * Colour is never the only cue: every series also has its own dash pattern and a legend, and each
 * chart has a text summary for screen readers plus a data table. Missing days are listed, never drawn.
 */
import { useMemo, type ReactNode } from "react";
import { CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Activity, CalendarX2, History, Layers, Loader2, ServerOff, TrendingDown } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { axisProps, chartColors, gridProps, tooltipCursor, tooltipLabelStyle, tooltipStyle } from "@/lib/chartTheme";
import { formatDateIST, formatNumberIN, type OHLC } from "@/lib/options";
import { useIsMobile } from "@/hooks/use-mobile";
import { ivHvSeries } from "@/lib/volatility/history";
import { fmtVol } from "@/lib/volatility/format";
import {
  OWN_HISTORY_MIN_DAYS,
  collectingLabel,
  latestWithPercentile,
  ownDays,
  ownHistoryLabel,
  ownHistoryStatus,
  ownIvPoints,
  percentileBand,
  skewSeries,
  termSeries,
  type OwnHistoryFetch,
} from "@/lib/volatility/ownHistory";
import { EmptyState, HelpTip, LegendChip, PanelHeader } from "./VolUi";

export interface OwnHistoryPanelProps {
  symbol: string;
  own: OwnHistoryFetch | null | undefined;
  isLoading: boolean;
  bars: OHLC[] | undefined;
  barsLoading: boolean;
}

const shortDate = (iso: string) => formatDateIST(iso).split(" ").slice(0, 2).join(" ");
const fmtPts = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? `${v > 0 ? "+" : ""}${formatNumberIN(v, 2)} pts` : "—");
const ordinal = (p: number) => (Number.isFinite(p) ? `${Math.round(p)}th percentile` : "percentile after 20 days");

// Series styling: a distinct token colour AND a distinct dash for every line.
const RR = { color: chartColors.iv, dash: undefined as string | undefined };
const BF = { color: chartColors.primary, dash: "6 3" };
const NEAR = { color: chartColors.primary, dash: undefined as string | undefined };
const NEXT = { color: chartColors.iv, dash: "6 3" };
const MONTHLY = { color: chartColors.vix, dash: "2 3" };

function ChartBox({ label, height, children }: { label: string; height: number; children: ReactNode }) {
  return (
    <div className="relative w-full" style={{ height }} role="img" aria-label={label}>
      <ResponsiveContainer width="100%" height="100%">
        {children as React.ReactElement}
      </ResponsiveContainer>
    </div>
  );
}

function DataTable<T extends { date: string }>({ caption, rows, cols }: { caption: string; rows: T[]; cols: Array<{ key: keyof T; label: string; fmt: (v: unknown) => string }> }) {
  const recent = rows.slice(-15).reverse();
  return (
    <details className="mt-2 text-body-sm">
      <summary className="cursor-pointer py-1 text-muted-foreground hover:text-foreground [@media(pointer:coarse)]:py-3">Show data table ({rows.length} days, latest 15)</summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[320px] text-left tabular-nums">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="text-muted-foreground">
              <th scope="col" className="py-1 pr-3 font-medium">Date</th>
              {cols.map((c) => (
                <th key={String(c.key)} scope="col" className="py-1 pr-3 text-right font-medium">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {recent.map((r) => (
              <tr key={r.date} className="hairline-t">
                <th scope="row" className="py-1 pr-3 font-normal">{formatDateIST(r.date)}</th>
                {cols.map((c) => (
                  <td key={String(c.key)} className="py-1 pr-3 text-right font-num">
                    {c.fmt(r[c.key])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function OwnHistoryPanel({ symbol, own, isLoading, bars, barsLoading }: OwnHistoryPanelProps) {
  const mobile = useIsMobile();
  const height = mobile ? 190 : 280;
  const tick = mobile ? 56 : 36;
  const status = ownHistoryStatus(own, isLoading);
  const rows = useMemo(() => own?.data?.rows ?? [], [own]);
  const days = ownDays(rows);
  const gaps = own?.data?.gaps ?? [];

  const skew = useMemo(() => skewSeries(rows), [rows]);
  const rrBand = useMemo(() => (days >= OWN_HISTORY_MIN_DAYS ? percentileBand(skew.map((s) => s.rr25)) : null), [skew, days]);
  const rrNow = useMemo(() => latestWithPercentile(skew.map((s) => s.rr25)), [skew]);
  const bfNow = useMemo(() => latestWithPercentile(skew.map((s) => s.bf25)), [skew]);
  const term = useMemo(() => termSeries(rows), [rows]);
  const ivhv = useMemo(() => ivHvSeries(ownIvPoints(rows), bars ?? [], 500).filter((r) => r.iv !== null || r.hv20 !== null), [rows, bars]);
  const lastTerm = term[term.length - 1];

  if (status === "loading") {
    return (
      <Card>
        <EmptyState icon={Loader2} title="Loading own IV history…" className="min-h-[220px]" />
      </Card>
    );
  }
  if (status === "not-ported" || status === "offline") {
    return (
      <Card>
        <EmptyState
          icon={ServerOff}
          title={status === "not-ported" ? "Own IV history needs the Node proxy" : "Own IV history is unavailable"}
          body={
            <>
              The local proxy writes one end-of-day row per symbol after 15:35 IST from its snapshot recorder. {status === "not-ported" ? "The desktop app's built-in proxy does not build it yet; run the Option Hub proxy on this computer instead (see Setup)." : "Run the Option Hub proxy on this computer (see Setup) and turn on the snapshot recorder in Broker settings."}
              {own?.reason ? <span className="mt-1 block">({own.reason})</span> : null}
            </>
          }
        />
      </Card>
    );
  }

  const collecting = status !== "ready";
  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-2 p-4" role="status" aria-live="polite">
          <div className="flex flex-wrap items-center gap-2">
            {collecting ? (
              <Badge variant="info">
                <History aria-hidden="true" /> {collectingLabel(days)}
              </Badge>
            ) : (
              <Badge variant="neutral">
                <History aria-hidden="true" /> {ownHistoryLabel(days)}
              </Badge>
            )}
            {own?.data?.since ? <span className="text-body-sm text-muted-foreground">since {formatDateIST(own.data.since)}</span> : null}
            {gaps.length ? (
              <Badge variant="warning" title={gaps.slice(-20).join(", ")}>
                <CalendarX2 aria-hidden="true" /> {gaps.length} missing trading day{gaps.length === 1 ? "" : "s"}
              </Badge>
            ) : null}
            <HelpTip text="Recorded by your local proxy: after each close it solves IV from the closing chain (or the recorder's last snapshot) for the near, next and monthly expiries. Days the proxy was not running are listed as missing, never filled in." />
          </div>
          {collecting ? (
            <div className="max-w-md">
              <Progress value={(Math.min(days, OWN_HISTORY_MIN_DAYS) / OWN_HISTORY_MIN_DAYS) * 100} className="h-1.5" aria-label={collectingLabel(days)} />
              <p className="mt-1 text-body-sm text-muted-foreground">
                IV rank and percentile switch to this history at {OWN_HISTORY_MIN_DAYS} days. Until then they use{" "}
                {symbol === "NIFTY" ? "India VIX" : "bhavcopy and browser-recorded IV"}. Keep the proxy and its snapshot recorder running for {symbol}.
              </p>
            </div>
          ) : null}
          {gaps.length ? (
            <details className="text-body-sm text-muted-foreground">
              <summary className="cursor-pointer py-1 hover:text-foreground [@media(pointer:coarse)]:py-3">Missing days</summary>
              <p className="mt-1 font-num tabular-nums">{gaps.slice(-60).map((g) => formatDateIST(g)).join(" · ")}</p>
            </details>
          ) : null}
        </CardContent>
      </Card>

      {status === "empty" ? (
        <Card>
          <EmptyState
            icon={History}
            title={`No own history for ${symbol} yet`}
            body="Add the symbol to the snapshot recorder in Broker settings. The first row is written after today's close (15:35 IST)."
          />
        </Card>
      ) : (
        <>
          <Card>
            <PanelHeader
              icon={TrendingDown}
              title="Skew history"
              subtitle={`25-delta risk reversal (call IV − put IV) and butterfly ((call + put)/2 − ATM), from the expiry closest to 30 days. ${rrBand ? `Band: 10th–90th percentile of the risk reversal over ${rrBand.n} days.` : `The percentile band appears at ${OWN_HISTORY_MIN_DAYS} days.`}`}
              right={
                <div className="flex flex-wrap items-center gap-3">
                  <LegendChip color={RR.color} label="Risk reversal" />
                  <LegendChip color={BF.color} label="Butterfly" dashed />
                </div>
              }
            />
            <CardContent className="p-4 pt-0">
              {skew.length < 2 ? (
                <EmptyState icon={TrendingDown} title="Needs two days of skew" body="The 25-delta strikes must be quoted on both sides of the smile." />
              ) : (
                <>
                  <div className="mb-2 grid grid-cols-2 gap-2 text-body-sm sm:flex sm:gap-6">
                    <p>
                      <span className="text-muted-foreground">Risk reversal </span>
                      <span className="font-num font-semibold tabular-nums">{fmtPts(rrNow?.value)}</span>
                      <span className="block text-muted-foreground sm:inline"> · {ordinal(rrNow?.pct ?? NaN)}</span>
                    </p>
                    <p>
                      <span className="text-muted-foreground">Butterfly </span>
                      <span className="font-num font-semibold tabular-nums">{fmtPts(bfNow?.value)}</span>
                      <span className="block text-muted-foreground sm:inline"> · {ordinal(bfNow?.pct ?? NaN)}</span>
                    </p>
                  </div>
                  <ChartBox
                    height={height}
                    label={`Skew history for ${symbol}: latest risk reversal ${fmtPts(rrNow?.value)}, butterfly ${fmtPts(bfNow?.value)} over ${skew.length} days.`}
                  >
                    <LineChart data={skew} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                      <CartesianGrid {...gridProps} />
                      <XAxis dataKey="date" {...axisProps} tickFormatter={shortDate} minTickGap={tick} />
                      <YAxis {...axisProps} width={mobile ? 36 : 44} tickFormatter={(v: number) => `${v}`} domain={["auto", "auto"]} />
                      {rrBand ? <ReferenceArea y1={rrBand.lo} y2={rrBand.hi} fill={chartColors.iv} fillOpacity={0.08} stroke="none" ifOverflow="extendDomain" /> : null}
                      <ReferenceLine y={0} stroke={chartColors.axis} strokeDasharray="2 2" />
                      <Tooltip
                        contentStyle={tooltipStyle}
                        labelStyle={tooltipLabelStyle}
                        cursor={tooltipCursor}
                        labelFormatter={(l: string) => formatDateIST(l)}
                        formatter={(v: number, name: string) => [fmtPts(v), name]}
                      />
                      <Line type="monotone" dataKey="rr25" name="Risk reversal" stroke={RR.color} strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
                      <Line type="monotone" dataKey="bf25" name="Butterfly" stroke={BF.color} strokeDasharray={BF.dash} strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
                    </LineChart>
                  </ChartBox>
                  <DataTable
                    caption={`Skew history for ${symbol}`}
                    rows={skew}
                    cols={[
                      { key: "rr25", label: "RR 25Δ", fmt: (v) => fmtPts(v as number | null) },
                      { key: "bf25", label: "BF 25Δ", fmt: (v) => fmtPts(v as number | null) },
                      { key: "skewExpiry", label: "Expiry", fmt: (v) => (v ? formatDateIST(String(v)) : "—") },
                    ]}
                  />
                </>
              )}
            </CardContent>
          </Card>

          <Card>
            <PanelHeader
              icon={Layers}
              title="IV term structure over time"
              subtitle="End-of-day ATM IV of the near, next and monthly expiries. The monthly rolls a week before it expires."
              right={
                <div className="flex flex-wrap items-center gap-3">
                  <LegendChip color={NEAR.color} label="Near" />
                  <LegendChip color={NEXT.color} label="Next" dashed />
                  <LegendChip color={MONTHLY.color} label="Monthly" dashed />
                </div>
              }
            />
            <CardContent className="p-4 pt-0">
              {term.length < 2 ? (
                <EmptyState icon={Layers} title="Needs two days of ATM IV" />
              ) : (
                <>
                  <ChartBox
                    height={height}
                    label={`ATM IV term structure over ${term.length} days for ${symbol}. Latest near ${fmtVol(lastTerm?.near)}, next ${fmtVol(lastTerm?.next)}, monthly ${fmtVol(lastTerm?.monthly)}.`}
                  >
                    <LineChart data={term} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                      <CartesianGrid {...gridProps} />
                      <XAxis dataKey="date" {...axisProps} tickFormatter={shortDate} minTickGap={tick} />
                      <YAxis {...axisProps} width={mobile ? 36 : 44} tickFormatter={(v: number) => `${v}%`} domain={["auto", "auto"]} />
                      <Tooltip
                        contentStyle={tooltipStyle}
                        labelStyle={tooltipLabelStyle}
                        cursor={tooltipCursor}
                        labelFormatter={(l: string) => formatDateIST(l)}
                        formatter={(v: number, name: string) => [fmtVol(v), name]}
                      />
                      <Line type="monotone" dataKey="near" name="Near" stroke={NEAR.color} strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
                      <Line type="monotone" dataKey="next" name="Next" stroke={NEXT.color} strokeDasharray={NEXT.dash} strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
                      <Line type="monotone" dataKey="monthly" name="Monthly" stroke={MONTHLY.color} strokeDasharray={MONTHLY.dash} strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
                    </LineChart>
                  </ChartBox>
                  <DataTable
                    caption={`ATM IV term structure for ${symbol}`}
                    rows={term}
                    cols={[
                      { key: "near", label: "Near", fmt: (v) => fmtVol(v as number) },
                      { key: "next", label: "Next", fmt: (v) => fmtVol(v as number) },
                      { key: "monthly", label: "Monthly", fmt: (v) => fmtVol(v as number) },
                    ]}
                  />
                </>
              )}
            </CardContent>
          </Card>

          <Card>
            <PanelHeader
              icon={Activity}
              title="IV vs realised"
              subtitle="Own end-of-day IV30 against 20- and 60-day close-to-close realised volatility from daily closes (Yahoo Finance via the proxy)."
              right={
                <div className="flex flex-wrap items-center gap-3">
                  <LegendChip color={chartColors.iv} label="IV30" />
                  <LegendChip color={chartColors.primary} label="HV20" dashed />
                  <LegendChip color={chartColors.muted} label="HV60" dashed />
                </div>
              }
            />
            <CardContent className="p-4 pt-0">
              {ivhv.filter((r) => r.iv !== null).length < 2 ? (
                <EmptyState icon={Activity} title={barsLoading ? "Loading daily closes…" : "Needs two days of IV30"} />
              ) : (
                <ChartBox height={height} label={`IV30 from own history against realised volatility for ${symbol}, ${ivhv.length} days.`}>
                  <LineChart data={ivhv} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                    <CartesianGrid {...gridProps} />
                    <XAxis dataKey="date" {...axisProps} tickFormatter={shortDate} minTickGap={tick} />
                    <YAxis {...axisProps} width={mobile ? 36 : 44} tickFormatter={(v: number) => `${v}%`} domain={["auto", "auto"]} />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      labelStyle={tooltipLabelStyle}
                      cursor={tooltipCursor}
                      labelFormatter={(l: string) => formatDateIST(l)}
                      formatter={(v: number, name: string) => [fmtVol(v), name]}
                    />
                    <Line type="monotone" dataKey="iv" name="IV30" stroke={chartColors.iv} strokeWidth={2} dot={false} connectNulls={false} isAnimationActive={false} />
                    <Line type="monotone" dataKey="hv20" name="HV20" stroke={chartColors.primary} strokeDasharray="6 3" strokeWidth={1.5} dot={false} connectNulls isAnimationActive={false} />
                    <Line type="monotone" dataKey="hv60" name="HV60" stroke={chartColors.muted} strokeDasharray="2 3" strokeWidth={1.5} dot={false} connectNulls isAnimationActive={false} />
                  </LineChart>
                </ChartBox>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
