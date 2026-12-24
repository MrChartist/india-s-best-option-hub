import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Smile as SmileIcon, Spline } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Chip } from "@/components/analytics/Controls";
import { HeroStat } from "@/components/analytics/Hero";
import { axisProps, chartColors, gridProps, tooltipCursor, tooltipLabelStyle, tooltipStyle } from "@/lib/chartTheme";
import { dteLabel, formatDateIST, formatNumberIN, formatStrike, formatTimeIST, previousTradingDay, toISTDate } from "@/lib/options";
import { lastSnapshotBetween, snapshotNear, snapshotToChain } from "@/lib/volatility/api";
import { lastSessionDate } from "@/lib/volatility/history";
import { buildSmile, fitSmileSvi, smileSeries, type Smile } from "@/lib/volatility/smile";
import type { ExpiryChain } from "@/lib/volatility/surface";
import { DataState, DerivedBadge, EmptyState, LegendChip, PanelHeader } from "./VolUi";
import { fmtVol, fmtVolPts } from "@/lib/volatility/format";
import type { PrevSessionData } from "./useVolatility";

export interface SmileChartProps {
  symbol: string;
  smiles: Smile[];
  chains: ExpiryChain[];
  isSample: boolean;
  prev: PrevSessionData | null | undefined;
}

interface Overlay {
  smile: Smile;
  label: string;
}

function useHourAgoSmile(symbol: string, expiry: string, enabled: boolean) {
  // Re-query at most once every five minutes.
  const bucket = Math.floor(Date.now() / 300_000);
  return useQuery({
    queryKey: ["smile-1h", symbol, expiry, bucket],
    queryFn: async (): Promise<Overlay | null> => {
      const target = Date.now() - 3_600_000;
      const snap = await snapshotNear(symbol, expiry, target, 15 * 60_000);
      if (!snap || !(snap.spot > 0)) return null;
      const smile = buildSmile(snapshotToChain(snap), { spot: snap.spot, expiry, now: new Date(snap.ts) });
      return smile.points.length ? { smile, label: `1 h ago (${formatTimeIST(snap.ts)})` } : null;
    },
    enabled: enabled && !!expiry,
    staleTime: 300_000,
    retry: 0,
  });
}

function useYesterdaySmile(symbol: string, expiry: string, prev: PrevSessionData | null | undefined, enabled: boolean) {
  const prevDate = previousTradingDay(lastSessionDate());
  return useQuery({
    queryKey: ["smile-yday", symbol, expiry, prevDate, !!prev],
    queryFn: async (): Promise<Overlay | null> => {
      const snap = await lastSnapshotBetween(symbol, expiry, toISTDate(prevDate, "09:15").getTime(), toISTDate(prevDate, "15:35").getTime());
      if (snap && snap.spot > 0) {
        const smile = buildSmile(snapshotToChain(snap), { spot: snap.spot, expiry, now: new Date(snap.ts) });
        if (smile.points.length) return { smile, label: `Yesterday (recorded ${formatTimeIST(snap.ts)})` };
      }
      const bhav = prev?.chains.find((c) => c.expiry === expiry);
      if (bhav) {
        const smile = buildSmile(bhav.chain, { spot: bhav.underlying, expiry, now: toISTDate(prevDate, "15:30") });
        if (smile.points.length) return { smile, label: `Yesterday close (bhavcopy, ${formatDateIST(prevDate)})` };
      }
      return null;
    },
    enabled: enabled && !!expiry,
    staleTime: 600_000,
    retry: 0,
  });
}

export function SmileChart({ symbol, smiles, chains, isSample, prev }: SmileChartProps) {
  const [expiry, setExpiry] = useState<string>("");
  const [showHour, setShowHour] = useState(true);
  const [showYday, setShowYday] = useState(true);
  const [showSvi, setShowSvi] = useState(false);

  useEffect(() => {
    if (smiles.length && !smiles.some((s) => s.expiry === expiry)) {
      // Default to the first expiry at least a day out (expiry-day smiles are noisy).
      setExpiry((smiles.find((s) => s.T * 365 >= 1) ?? smiles[0]).expiry);
    }
  }, [smiles, expiry]);

  const current = smiles.find((s) => s.expiry === expiry) ?? null;
  // Snapshots and overlays only make sense against real chains.
  const hour = useHourAgoSmile(symbol, expiry, showHour && !isSample);
  const yday = useYesterdaySmile(symbol, expiry, prev, showYday && !isSample);
  const svi = useMemo(() => (showSvi && current ? fitSmileSvi(current) : null), [showSvi, current]);

  const series = useMemo(() => {
    const out: Array<{ key: string; label: string; data: Array<{ strike: number; iv: number }>; color: string; dashed?: boolean; width: number }> = [];
    if (current) out.push({ key: "now", label: isSample ? "Now (sample)" : "Now", data: smileSeries(current), color: chartColors.iv, width: 2.25 });
    if (showHour && hour.data) out.push({ key: "hour", label: hour.data.label, data: smileSeries(hour.data.smile), color: chartColors.spot, width: 1.5 });
    if (showYday && yday.data) out.push({ key: "yday", label: yday.data.label, data: smileSeries(yday.data.smile), color: chartColors.muted, dashed: true, width: 1.5 });
    if (svi) out.push({ key: "svi", label: `SVI fit (RMSE ${svi.fit.rmseIv.toFixed(2)} pts)`, data: svi.curve, color: chartColors.c4, dashed: true, width: 1.25 });
    return out;
  }, [current, hour.data, yday.data, svi, showHour, showYday, isSample]);

  const domain = useMemo(() => {
    const ks = series.flatMap((s) => s.data.map((d) => d.strike));
    const now = current ? smileSeries(current).map((d) => d.strike) : ks;
    const base = now.length ? now : ks;
    return base.length ? [Math.min(...base), Math.max(...base)] : [0, 1];
  }, [series, current]);

  if (smiles.length === 0) {
    return (
      <Card>
        <EmptyState icon={SmileIcon} title="No smile available" body="The option chain has no usable prices for this symbol right now." />
      </Card>
    );
  }

  const ydaySmile = yday.data?.smile;
  const dAtm = current && ydaySmile ? current.atmIv - ydaySmile.atmIv : NaN;
  const dRr = current && ydaySmile ? current.rr25 - ydaySmile.rr25 : NaN;

  return (
    <Card>
      <PanelHeader
        icon={SmileIcon}
        title={`${symbol} volatility smile`}
        subtitle="OTM composite: puts below the forward, calls above. Strikes without a usable quote are left as gaps."
        right={
          <>
            {isSample ? null : <DerivedBadge title="IV solved with Black-76" />}
            <Select value={expiry} onValueChange={setExpiry}>
              <SelectTrigger className="w-full min-w-[180px] rounded-pill sm:w-auto [@media(pointer:coarse)]:h-11" aria-label="Expiry">
                <SelectValue placeholder="Expiry" />
              </SelectTrigger>
              <SelectContent>
                {smiles.map((s) => (
                  <SelectItem key={s.expiry} value={s.expiry}>
                    {formatDateIST(s.expiry)} · {dteLabel(s.expiry)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        }
      />
      <CardContent className="space-y-3 p-4 pt-0">
        {current ? (
          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6 sm:gap-2.5" role="group" aria-label="Skew metrics">
            <HeroStat tone="purple" label="ATM IV" value={fmtVol(current.atmIv)} sub={Number.isFinite(dAtm) ? `${fmtVolPts(dAtm)} vs yesterday` : "At the forward"} hint="Implied volatility at the forward price." />
            <HeroStat tone="orange" label="25Δ put" value={fmtVol(current.iv25p)} sub="Downside" hint="IV of the put with a delta of 0.25." />
            <HeroStat tone="blue" label="25Δ call" value={fmtVol(current.iv25c)} sub="Upside" hint="IV of the call with a delta of 0.25." />
            <HeroStat tone="pink" label="Skew RR25" value={fmtVolPts(current.rr25)} sub={Number.isFinite(dRr) ? `${fmtVolPts(dRr)} vs yesterday` : current.rr25 < 0 ? "Puts cost more" : "Calls cost more"} hint="25-delta risk reversal: 25Δ call IV minus 25Δ put IV. Below zero means downside puts are priced richer than upside calls, the usual state for Indian indices." />
            <HeroStat tone="teal" label="Wings BF25" value={fmtVolPts(current.bf25)} sub="Above ATM" hint="25-delta butterfly: average of the 25Δ wings minus ATM IV. A larger value means fatter tails are priced in." />
            <HeroStat tone="slate" label="Forward" value={formatNumberIN(current.F, 1)} sub="Put-call parity" hint="The price the chain implies for expiry, from put-call parity." />
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Compare with">
          {/* Sample chains have no recorded snapshots: say so instead of drawing switches that do nothing. */}
          {isSample ? null : (
            <>
              <Chip on={showHour} aria-pressed={showHour} onClick={() => setShowHour((v) => !v)}>
                1 h ago
              </Chip>
              <Chip on={showYday} aria-pressed={showYday} onClick={() => setShowYday((v) => !v)}>
                Yesterday
              </Chip>
            </>
          )}
          <Chip on={showSvi} aria-pressed={showSvi} onClick={() => setShowSvi((v) => !v)} title="Draw a smooth SVI curve through the quotes">
            <Spline className="h-3.5 w-3.5" aria-hidden="true" /> SVI fit
          </Chip>
          {isSample ? <span className="ml-1.5 text-body-sm text-muted-foreground">1 h ago and Yesterday need live chains.</span> : null}
        </div>

        <div className="h-[300px] sm:h-[clamp(320px,45vh,560px)]" role="img" aria-label={`Implied volatility by strike for the ${formatDateIST(expiry)} expiry`}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart margin={{ top: 20, right: 8, bottom: 0, left: -8 }}>
              <CartesianGrid {...gridProps} />
              <XAxis
                type="number"
                dataKey="strike"
                domain={domain}
                allowDataOverflow
                {...axisProps}
                tickFormatter={(v: number) => formatStrike(v)}
                minTickGap={28}
              />
              <YAxis type="number" dataKey="iv" {...axisProps} width={44} domain={["auto", "auto"]} tickFormatter={(v: number) => `${v}%`} />
              <Tooltip
                contentStyle={tooltipStyle}
                labelStyle={tooltipLabelStyle}
                cursor={tooltipCursor}
                labelFormatter={(v: number) => `Strike ${formatStrike(v)}${current ? ` · ${((v / current.F - 1) * 100).toFixed(1)}% from fwd` : ""}`}
                formatter={(v: number, name: string) => [fmtVol(v, 2), name]}
              />
              {current ? <ReferenceLine x={current.F} stroke={chartColors.spot} strokeDasharray="4 4" label={{ value: "Fwd", fill: chartColors.muted, fontSize: 11, position: "top" }} /> : null}
              {series.map((s) => (
                <Line
                  key={s.key}
                  data={s.data}
                  dataKey="iv"
                  name={s.label}
                  type="monotone"
                  stroke={s.color}
                  strokeWidth={s.width}
                  strokeDasharray={s.dashed ? "5 4" : undefined}
                  dot={s.key === "now" ? { r: 1.5 } : false}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
        {series.length > 0 ? (
          <div className="flex flex-wrap gap-4">
            {series.map((s) => (
              <LegendChip key={s.key} color={s.color} label={s.label} dashed={s.dashed} />
            ))}
          </div>
        ) : null}
        {!isSample && ((showHour && hour.isFetched && !hour.data) || (showYday && yday.isFetched && !yday.data)) ? (
          <p className="text-body-sm text-muted-foreground">
            {showHour && hour.isFetched && !hour.data ? "No snapshot from about an hour ago. " : ""}
            {showYday && yday.isFetched && !yday.data ? "No yesterday smile for this expiry. " : ""}
            Snapshots are recorded in this browser while the Option Chain page is open; yesterday falls back to the NSE bhavcopy when the proxy can reach it.
          </p>
        ) : null}
        {chains.length > 0 && current === null ? <DataState status="empty" emptyText="Select an expiry to view its smile" minHeight={64} /> : null}
      </CardContent>
    </Card>
  );
}
