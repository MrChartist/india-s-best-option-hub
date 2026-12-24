/** The body of each OI analysis tab. Loaded with the chart library, and only the open tab does any work. */
import { useMemo, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Badge } from "@/components/ui/badge";
import { BuildupBadge } from "@/components/ui/buildup-badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MultiExpiryOI } from "@/components/MultiExpiryOI";
import { OIHeatmap } from "@/components/OIHeatmap";
import { axisProps, barCursor, chartColors, gridProps, legendStyle, tokenColor, tooltipCursor, tooltipStyle } from "@/lib/chartTheme";
import { contractPath } from "@/lib/history/contractSeries";
import type { ExpiryDate, OptionData } from "@/lib/mockData";
import { compactAxisFormatter, enrichChain, getMarketParams } from "@/lib/options";
import { BUILDUP_LABEL, buildupCode, expirySummary, getBuildup, getDeltaOI, getIVSkew, getStrikePCR, legPriceChange, significantStrikes, spotMaxPainLabel, strikeGap } from "@/lib/oiUtils";
import { cn } from "@/lib/utils";
import { BuildupQuadrant } from "./BuildupQuadrant";
import { fmtOI, fmtOIChange, fmtRatio, fmtStrike } from "./format";
import type { OiTab } from "./oiTabs";
import { OIReplay } from "./OIReplay";
import { PCRSuite } from "./PCRSuite";
import { EmptyState, ModuleHeader } from "./shared";

export interface OiTabPanelProps {
  tab: OiTab;
  symbol: string;
  expiry: string;
  expiries: ExpiryDate[];
  chain: OptionData[];
  spot: number;
  atm: number;
  maxPain: number;
  lotSize: number;
  oiUnit: "contracts" | "qty" | undefined;
  sample: boolean;
  highlight?: number;
  onExpiry: (v: string) => void;
}

const CHART = "h-[320px] sm:h-[400px]";
const strikeTick = (v: number) => fmtStrike(v);
const strikeLabel = (v: number) => `Strike ${fmtStrike(v)}`;
/** Prefix "+" on positive ticks of a change axis ("+1.2L"). */
const signedTick = (f: (v: number) => string) => (v: number) => (v > 0 ? `+${f(v)}` : f(v));
const byStrike = (a: OptionData, b: OptionData) => a.strikePrice - b.strikePrice;

function ChartCard({ title, hint, right, children }: { title: string; hint: string; right?: ReactNode; children: ReactNode }) {
  return (
    <Card className="overflow-hidden">
      <ModuleHeader title={title} hint={hint} right={right} />
      <CardContent className="px-2 pb-3 pt-2 sm:px-4">{children}</CardContent>
    </Card>
  );
}

/** ATM and deep-linked strike lines. When spot sits on max pain, that line carries one combined label instead of two. */
function refLines(p: OiTabPanelProps, combined: boolean) {
  const out: JSX.Element[] = [];
  if (Number.isFinite(p.atm)) out.push(<ReferenceLine key="atm" x={p.atm} stroke={chartColors.spot} strokeDasharray="4 4" label={combined ? undefined : { value: "ATM", fill: chartColors.spot, fontSize: 11, position: "top" }} />);
  if (p.highlight) out.push(<ReferenceLine key="hl" x={p.highlight} stroke={chartColors.foreground} strokeWidth={1.5} label={{ value: fmtStrike(p.highlight), fill: chartColors.foreground, fontSize: 11, position: "insideTopRight" }} />);
  return out;
}

const usePainLabel = (p: OiTabPanelProps) => useMemo(() => spotMaxPainLabel(p.spot, p.maxPain, strikeGap(p.chain.map((r) => r.strikePrice))), [p.spot, p.maxPain, p.chain]);

/** Every listed strike from the first to the last in `ks`: the axis is categorical, so a hidden gap would mislead. */
const span = (chain: OptionData[], ks: number[]) => {
  if (ks.length === 0) return [];
  const lo = Math.min(...ks);
  const hi = Math.max(...ks);
  return chain.filter((o) => o.strikePrice >= lo && o.strikePrice <= hi).sort(byStrike);
};

function OiByStrike(p: OiTabPanelProps) {
  const label = usePainLabel(p);
  const data = useMemo(() => span(p.chain, significantStrikes(p.chain).map((o) => o.strikePrice)).map((o) => ({ strike: o.strikePrice, callOI: o.ce.oi, putOI: o.pe.oi })), [p.chain]);
  // One unit (K / L / Cr) per axis, picked from the data, so ticks never mix "1.1L" with "55K".
  const tick = useMemo(() => compactAxisFormatter(...data.flatMap((d) => [d.callOI, d.putOI])), [data]);
  return (
    <ChartCard title="Call and put OI by strike" hint="Every listed strike across the range where OI is at least 5% of the largest. Calls are resistance, puts are support.">
      <div className={CHART}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} barGap={0} margin={{ top: 18, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid {...gridProps} />
            <XAxis {...axisProps} dataKey="strike" tickFormatter={strikeTick} minTickGap={14} />
            <YAxis {...axisProps} tickFormatter={tick} width={48} />
            <Tooltip contentStyle={tooltipStyle} cursor={barCursor} labelFormatter={strikeLabel} formatter={(v: number, n: string) => [fmtOI(v), n]} />
            <Legend wrapperStyle={legendStyle} />
            {p.maxPain > 0 && <ReferenceLine x={p.maxPain} stroke={chartColors.warning} strokeDasharray="5 4" label={{ value: label.combined ? (label.text ?? "") : "Max pain", fill: chartColors.warning, fontSize: 11, position: label.combined ? "top" : "insideTopLeft" }} />}
            {refLines(p, label.combined)}
            <Bar dataKey="callOI" name="Call OI" fill={chartColors.call} fillOpacity={0.85} radius={[2, 2, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="putOI" name="Put OI" fill={chartColors.put} fillOpacity={0.85} radius={[2, 2, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}

function OiChange(p: OiTabPanelProps) {
  const label = usePainLabel(p);
  const data = useMemo(() => {
    const max = Math.max(0, ...p.chain.map((o) => Math.max(Math.abs(o.ce.oiChange), Math.abs(o.pe.oiChange))));
    const ks = p.chain.filter((o) => max > 0 && (Math.abs(o.ce.oiChange) >= max * 0.05 || Math.abs(o.pe.oiChange) >= max * 0.05)).map((o) => o.strikePrice);
    return span(p.chain, ks).map((o) => ({ strike: o.strikePrice, callOIChg: o.ce.oiChange, putOIChg: o.pe.oiChange }));
  }, [p.chain]);
  const tick = useMemo(() => signedTick(compactAxisFormatter(...data.flatMap((d) => [d.callOIChg, d.putOIChg]))), [data]);
  return (
    <ChartCard title="Change in OI by strike" hint="Today's OI change. Faded bars are OI being closed.">
      <div className={CHART}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} barGap={0} margin={{ top: 18, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid {...gridProps} />
            <XAxis {...axisProps} dataKey="strike" tickFormatter={strikeTick} minTickGap={14} />
            <YAxis {...axisProps} tickFormatter={tick} width={52} />
            <Tooltip contentStyle={tooltipStyle} cursor={barCursor} labelFormatter={strikeLabel} formatter={(v: number, n: string) => [fmtOIChange(v), n]} />
            <Legend wrapperStyle={legendStyle} />
            <ReferenceLine y={0} stroke={tokenColor("muted-foreground", 0.6)} />
            {refLines(p, label.combined)}
            <Bar dataKey="callOIChg" name="Call OI change" fill={chartColors.call} radius={[2, 2, 0, 0]} isAnimationActive={false}>
              {data.map((e) => (
                <Cell key={e.strike} fill={chartColors.call} fillOpacity={e.callOIChg >= 0 ? 0.85 : 0.35} />
              ))}
            </Bar>
            <Bar dataKey="putOIChg" name="Put OI change" fill={chartColors.put} radius={[2, 2, 0, 0]} isAnimationActive={false}>
              {data.map((e) => (
                <Cell key={e.strike} fill={chartColors.put} fillOpacity={e.putOIChg >= 0 ? 0.85 : 0.35} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}

function BuildupLeg({ p, strike, leg, side }: { p: OiTabPanelProps; strike: number; leg: OptionData["ce"]; side: "CE" | "PE" }) {
  const b = getBuildup(leg);
  const code = buildupCode(b);
  const px = legPriceChange(leg);
  const call = side === "CE";
  const body = (
    <>
      <span className={cn("flex min-h-5 items-center", call && "justify-end")}>
        {code ? <BuildupBadge kind={code} variant="compact" /> : <span className="text-muted-foreground" title={BUILDUP_LABEL[b]}>—</span>}
        <span className="ml-1.5 text-[12px] font-medium text-foreground max-sm:hidden">{code ? BUILDUP_LABEL[b] : ""}</span>
      </span>
      <span className="mt-0.5 block font-num text-[12px] leading-4 tabular-nums text-muted-foreground">
        OI {fmtOIChange(leg.oiChange)}
        <span className="mx-1">·</span>
        <span className={px > 0 ? "text-bullish" : px < 0 ? "text-bearish" : undefined}>{Number.isFinite(px) ? `${px > 0 ? "+" : px < 0 ? "−" : ""}₹${Math.abs(px).toFixed(2)}` : "₹—"}</span>
      </span>
    </>
  );
  const cls = cn("block px-2 py-2 sm:px-4", call ? "text-right" : "text-left");
  return p.expiry ? (
    <Link to={contractPath(p.symbol, p.expiry, strike, side)} aria-label={`${fmtStrike(strike)} ${side}: ${code ? BUILDUP_LABEL[b] : "no clear build-up"}. Open the contract page`} className={cn(cls, "rounded-[8px] hover:bg-foreground/[0.04] focus-visible:shadow-focus focus-visible:outline-none")}>
      {body}
    </Link>
  ) : (
    <span className={cls}>{body}</span>
  );
}

function Buildup(p: OiTabPanelProps) {
  const rows = useMemo(
    () =>
      significantStrikes(p.chain)
        .sort((a, b) => Math.abs(b.ce.oiChange) + Math.abs(b.pe.oiChange) - Math.abs(a.ce.oiChange) - Math.abs(a.pe.oiChange))
        .slice(0, 12)
        .sort(byStrike),
    [p.chain],
  );
  const hasPrice = rows.some((r) => Number.isFinite(legPriceChange(r.ce)) || Number.isFinite(legPriceChange(r.pe)));
  return (
    <Card className="overflow-hidden">
      <ModuleHeader
        title="Buildup by strike"
        hint="The 12 most active strikes. Same rule for calls and puts: premium and OI up = long build-up (LB); premium down, OI up = short build-up (SB); premium up, OI down = short covering (SC); both down = long unwinding (LU). ₹ is the change in premium."
        note={hasPrice ? undefined : "This source did not send premium changes, so buildup shows as neutral."}
      />
      <Table className="table-fixed">
        <TableHeader>
          <TableRow>
            <TableHead className="px-2 text-right text-chart-call sm:px-4">Calls</TableHead>
            <TableHead className="w-[84px] px-1 text-center">Strike</TableHead>
            <TableHead className="px-2 text-chart-put sm:px-4">Puts</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.strikePrice} className={cn(p.highlight === r.strikePrice && "outline outline-2 -outline-offset-2 outline-primary")}>
              <TableCell className="p-0">
                <BuildupLeg p={p} strike={r.strikePrice} leg={r.ce} side="CE" />
              </TableCell>
              <TableCell className="px-1 py-2 text-center">
                <span className={cn("inline-block rounded-pill px-2 font-semibold leading-6", r.strikePrice === p.atm && "bg-primary text-primary-foreground")}>{fmtStrike(r.strikePrice)}</span>
              </TableCell>
              <TableCell className="p-0">
                <BuildupLeg p={p} strike={r.strikePrice} leg={r.pe} side="PE" />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}

function WriterDelta(p: OiTabPanelProps) {
  const label = usePainLabel(p);
  // The NSE feed sends delta 0 for every leg, so fill missing Greeks before −OI × delta.
  const data = useMemo(() => {
    const withDelta = p.spot > 0 && p.expiry ? enrichChain(p.chain, { spot: p.spot, expiry: p.expiry }) : p.chain;
    return getDeltaOI(withDelta, p.spot, undefined, { oiUnit: p.oiUnit, lotSize: p.lotSize });
  }, [p.chain, p.spot, p.expiry, p.oiUnit, p.lotSize]);
  const tick = useMemo(() => signedTick(compactAxisFormatter(...data.flatMap((d) => [d.ceDeltaOI, d.peDeltaOI, d.netDeltaOI]))), [data]);
  return (
    <ChartCard
      title="Writer delta by strike (lots)"
      hint="Option writers hold the opposite side of buyers: −OI × delta. Positive net means writers are long delta at that strike (they gain if the index rises)."
      right={<Badge variant="info">Derived</Badge>}
    >
      {data.length === 0 || data.every((d) => d.ceDeltaOI === 0 && d.peDeltaOI === 0) ? (
        <EmptyState title="No delta in this chain">Greeks were not sent by this source.</EmptyState>
      ) : (
        <div className={CHART}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ top: 18, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid {...gridProps} />
              <XAxis {...axisProps} dataKey="strike" tickFormatter={strikeTick} minTickGap={14} />
              <YAxis {...axisProps} tickFormatter={tick} width={52} />
              <Tooltip contentStyle={tooltipStyle} cursor={barCursor} labelFormatter={strikeLabel} formatter={(v: number, n: string) => [`${fmtOIChange(v)} lots`, n]} />
              <Legend wrapperStyle={legendStyle} />
              <ReferenceLine y={0} stroke={tokenColor("muted-foreground", 0.6)} />
              {refLines(p, label.combined)}
              <Bar dataKey="ceDeltaOI" name="Call writers" fill={chartColors.call} fillOpacity={0.75} radius={[2, 2, 0, 0]} isAnimationActive={false} />
              <Bar dataKey="peDeltaOI" name="Put writers" fill={chartColors.put} fillOpacity={0.75} radius={[2, 2, 0, 0]} isAnimationActive={false} />
              <Line type="monotone" dataKey="netDeltaOI" name="Net writer delta" stroke={chartColors.warning} strokeWidth={2} dot={false} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
    </ChartCard>
  );
}

function StrikePcr(p: OiTabPanelProps) {
  const label = usePainLabel(p);
  const data = useMemo(() => getStrikePCR(p.chain, p.spot), [p.chain, p.spot]);
  return (
    <ChartCard title="PCR by strike" hint="Strikes where both legs hold at least 5% of the largest OI. Above 1 = put heavy (support), below 1 = call heavy (resistance).">
      <div className={CHART}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 18, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid {...gridProps} />
            <XAxis {...axisProps} dataKey="strike" tickFormatter={strikeTick} minTickGap={14} />
            <YAxis {...axisProps} domain={[0, "auto"]} tickFormatter={(v: number) => v.toFixed(1)} width={40} />
            <Tooltip contentStyle={tooltipStyle} cursor={barCursor} labelFormatter={strikeLabel} formatter={(v: number) => [fmtRatio(v), "PCR"]} />
            <ReferenceLine y={1} stroke={tokenColor("muted-foreground", 0.7)} strokeDasharray="5 5" />
            {refLines(p, label.combined)}
            <Bar dataKey="pcr" name="PCR" radius={[2, 2, 0, 0]} isAnimationActive={false}>
              {data.map((e) => (
                <Cell key={e.strike} fill={e.pcr >= 1 ? chartColors.put : chartColors.call} fillOpacity={0.75} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  );
}

function IvSmile(p: OiTabPanelProps) {
  const label = usePainLabel(p);
  const data = useMemo(() => getIVSkew(p.chain), [p.chain]);
  return (
    <ChartCard title="IV smile" hint="Implied volatility by strike for calls and puts.">
      {data.length === 0 ? (
        <EmptyState title="No IV in this chain" />
      ) : (
        <div className={CHART}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 18, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid {...gridProps} />
              <XAxis {...axisProps} dataKey="strike" tickFormatter={strikeTick} minTickGap={14} />
              <YAxis {...axisProps} domain={["auto", "auto"]} tickFormatter={(v: number) => `${v.toFixed(0)}%`} width={44} />
              <Tooltip contentStyle={tooltipStyle} cursor={tooltipCursor} labelFormatter={strikeLabel} formatter={(v: number, n: string) => [v > 0 ? `${v.toFixed(2)}%` : "—", n]} />
              <Legend wrapperStyle={legendStyle} />
              {refLines(p, label.combined)}
              <Line type="monotone" dataKey="callIV" name="Call IV" stroke={chartColors.call} strokeWidth={2} dot={false} isAnimationActive={false} />
              <Line type="monotone" dataKey="putIV" name="Put IV" stroke={chartColors.put} strokeWidth={2} dot={false} isAnimationActive={false} />
              <Line type="monotone" dataKey="avgIV" name="Average IV" stroke={chartColors.iv} strokeWidth={1.5} strokeDasharray="5 5" dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </ChartCard>
  );
}

function TopStrikes(p: OiTabPanelProps) {
  const top = (side: "ce" | "pe") => [...p.chain].sort((a, b) => b[side].oi - a[side].oi).slice(0, 5);
  return (
    <div className="grid items-start gap-3 sm:gap-4 md:grid-cols-2">
      {([
        { title: "Top 5 call OI", hint: "The strikes writers defend from above: possible resistance.", side: "ce" as const, cls: "text-chart-call" },
        { title: "Top 5 put OI", hint: "The strikes writers defend from below: possible support.", side: "pe" as const, cls: "text-chart-put" },
      ]).map((blk) => {
        const type = blk.side === "ce" ? "CE" : "PE";
        return (
          <Card key={blk.side} className="overflow-hidden">
            <ModuleHeader title={<span className={blk.cls}>{blk.title}</span>} hint={blk.hint} />
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Strike</TableHead>
                  <TableHead className="px-1.5 text-right sm:px-4">OI</TableHead>
                  <TableHead className="px-1.5 text-right sm:px-4">Today</TableHead>
                  <TableHead className="px-1.5 text-right sm:px-4">IV</TableHead>
                  <TableHead className="pl-1.5 text-right sm:pl-4">LTP</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {top(blk.side).map((r) => {
                  const leg = r[blk.side];
                  return (
                    <TableRow key={r.strikePrice} className={cn(p.highlight === r.strikePrice && "outline outline-2 -outline-offset-2 outline-primary")}>
                      <TableCell className="py-0 font-semibold">
                        {p.expiry ? (
                          <Link
                            to={contractPath(p.symbol, p.expiry, r.strikePrice, type)}
                            className="inline-flex min-h-11 items-center rounded-chip underline-offset-4 hover:text-primary-ink hover:underline focus-visible:shadow-focus focus-visible:outline-none"
                            aria-label={`Open the ${fmtStrike(r.strikePrice)} ${type} contract page`}
                          >
                            {fmtStrike(r.strikePrice)}
                          </Link>
                        ) : (
                          fmtStrike(r.strikePrice)
                        )}
                      </TableCell>
                      <TableCell className="px-1.5 text-right sm:px-4">{fmtOI(leg.oi)}</TableCell>
                      <TableCell className={cn("px-1.5 text-right sm:px-4", blk.cls)}>{fmtOIChange(leg.oiChange)}</TableCell>
                      <TableCell className="px-1.5 text-right sm:px-4">{leg.iv > 0 ? `${leg.iv.toFixed(1)}%` : "—"}</TableCell>
                      <TableCell className="pl-1.5 text-right sm:pl-4">₹{leg.ltp.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Card>
        );
      })}
    </div>
  );
}

function Pcr(p: OiTabPanelProps) {
  const rows = useMemo(() => (p.expiry ? [{ ...expirySummary(p.chain, p.spot, p.expiry, { r: getMarketParams().r }), sample: p.sample }] : []), [p.chain, p.spot, p.expiry, p.sample]);
  return <PCRSuite rows={rows} selected={p.expiry} onSelect={p.onExpiry} />;
}

export default function OiTabPanel(p: OiTabPanelProps) {
  switch (p.tab) {
    case "oi-dist":
      return <OiByStrike {...p} />;
    case "oi-change":
      return <OiChange {...p} />;
    case "heatmap":
      return <OIHeatmap chain={p.chain} spotPrice={p.spot} highlightStrike={p.highlight} />;
    case "buildup":
      return <Buildup {...p} />;
    case "quadrant":
      return <BuildupQuadrant chain={p.chain} sample={p.sample} />;
    case "writer-delta":
      return <WriterDelta {...p} />;
    case "strike-pcr":
      return <StrikePcr {...p} />;
    case "pcr":
      return <Pcr {...p} />;
    case "multi-expiry":
      return <MultiExpiryOI symbol={p.symbol} expiries={p.expiries} primaryExpiry={p.expiry} primaryChain={p.chain} spotPrice={p.spot} sample={p.sample} />;
    case "replay":
      return <OIReplay symbol={p.symbol} expiry={p.expiry} />;
    case "iv-smile":
      return <IvSmile {...p} />;
    case "top-oi":
      return <TopStrikes {...p} />;
  }
}
