/** End-of-day history for one contract from the NSE F&O bhavcopy (or a labelled sample). */
import { useMemo } from "react";
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CalendarDays, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { axisProps, barCursor, chartColors, compactAxisTick, gridProps, legendStyle, tooltipItemStyle, tooltipLabelStyle, tooltipStyle } from "@/lib/chartTheme";
import { formatCompactIN, formatDateIST, formatINR, formatNumberIN, formatSigned, type OptionType } from "@/lib/options";
import type { ContractDailyRow } from "@/lib/history/sampleSession";
import { cn } from "@/lib/utils";
import { BlockSkeleton } from "@/components/oi/kit";
import { EmptyState, Panel, ProvenanceBadge } from "./ContractUi";
import type { DailyResult } from "./useContractData";
import { PROXY_OFFLINE_HINT } from "@/lib/marketData/setupHelp";

const shortDate = (iso: string) => formatDateIST(iso).replace(/ \d{4}$/, "");

export function DailyHistory({
  type,
  result,
  loading,
  fetching,
  error,
  days,
  onDaysChange,
  onRetry,
}: {
  type: OptionType;
  result: DailyResult | undefined;
  loading: boolean;
  fetching: boolean;
  error: boolean;
  days: number;
  onDaysChange: (d: number) => void;
  onRetry: () => void;
}) {
  const rows = useMemo<ContractDailyRow[]>(() => result?.rows ?? [], [result]);
  const title = (
    <>
      <CalendarDays aria-hidden="true" />
      Daily history
      {result ? <ProvenanceBadge kind={result.mode === "sample" ? "sample" : result.mode === "bhavcopy" ? "bhavcopy" : "empty"} reason={result.reason} /> : null}
    </>
  );
  const actions = (
    <ToggleGroup type="single" value={String(days)} onValueChange={(v) => v && onDaysChange(Number(v))} aria-label="Trading days of history">
      <ToggleGroupItem value="5" size="sm">5D</ToggleGroupItem>
      <ToggleGroupItem value="10" size="sm">10D</ToggleGroupItem>
      <ToggleGroupItem value="20" size="sm">20D</ToggleGroupItem>
    </ToggleGroup>
  );

  if (loading) return <BlockSkeleton className="h-[720px]" label="Loading daily history" />;

  if (error || !result || result.mode === "unavailable" || rows.length === 0) {
    return (
      <Panel title={title} actions={actions} subtitle="Close, settlement price, OI and volume for each trading day">
        <EmptyState
          icon={<CalendarDays className="h-6 w-6" aria-hidden="true" />}
          title={result?.mode === "unavailable" || error ? "Daily history is unavailable" : "This contract has no daily rows yet"}
          action={
            result?.mode !== "sample" ? (
              <Button size="sm" variant="outline" onClick={onRetry} disabled={fetching}>
                {fetching ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />} Try again
              </Button>
            ) : undefined
          }
        >
          {result?.reason ??
            (result && result.answered > 0
              ? `NSE published ${result.answered} bhavcopy file${result.answered === 1 ? "" : "s"} for the period, but this strike was not listed. New strikes are added as the market moves.`
              : `The NSE F&O bhavcopy is read through the local proxy. ${PROXY_OFFLINE_HINT}`)}
        </EmptyState>
      </Panel>
    );
  }

  const lineColour = type === "CE" ? chartColors.call : chartColors.put;
  return (
    <Panel
      title={title}
      actions={actions}
      subtitle={
        result.mode === "sample"
          ? "Simulated end-of-day rows for illustration. Not market data."
          : `From ${result.answered} NSE bhavcopy file${result.answered === 1 ? "" : "s"}; ${rows.length} day${rows.length === 1 ? "" : "s"} listed this contract.`
      }
    >
      <figure aria-label={`Daily close and open interest over ${rows.length} trading days`} className="m-0 h-[220px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 14, right: 4, bottom: 0, left: 0 }}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="date" tickFormatter={shortDate} minTickGap={20} {...axisProps} />
            <YAxis yAxisId="p" {...axisProps} width={52} domain={["auto", "auto"]} tickFormatter={(v: number) => formatNumberIN(v, v < 10 ? 2 : 0)} />
            <YAxis yAxisId="oi" orientation="right" {...axisProps} width={48} tickFormatter={compactAxisTick} />
            <Tooltip
              contentStyle={tooltipStyle}
              labelStyle={tooltipLabelStyle}
              itemStyle={tooltipItemStyle}
              cursor={barCursor}
              labelFormatter={(v: string) => formatDateIST(v)}
              formatter={(value: number, name: string) => (name === "Open interest" ? [formatNumberIN(value), name] : [formatINR(value), name])}
            />
            <Legend wrapperStyle={legendStyle} />
            <Bar yAxisId="oi" dataKey="oi" name="Open interest" fill={lineColour} fillOpacity={0.22} maxBarSize={22} isAnimationActive={false} />
            <Line yAxisId="p" type="linear" dataKey="close" name="Close" stroke={lineColour} strokeWidth={2} dot={{ r: 2.5 }} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </figure>

      {/* Phones: settlement, OI change and underlying sit under their column's main figure. */}
      <div className="mt-3">
        <table className="w-full text-body">
          <caption className="sr-only">Daily close, settlement, open interest, OI change, volume and underlying close</caption>
          <thead className="border-b border-border text-label text-muted-foreground">
            <tr>
              <th scope="col" className="!px-1.5 !py-2 sm:!px-3 text-left">Date</th>
              <th scope="col" className="!px-1.5 !py-2 sm:!px-3 text-right">Close</th>
              <th scope="col" className="!px-1.5 !py-2 sm:!px-3 text-right max-sm:hidden">Settle</th>
              <th scope="col" className="!px-1.5 !py-2 sm:!px-3 text-right">OI</th>
              <th scope="col" className="!px-1.5 !py-2 sm:!px-3 text-right max-sm:hidden">OI chg</th>
              <th scope="col" className="!px-1.5 !py-2 sm:!px-3 text-right">Volume</th>
              <th scope="col" className="!px-1.5 !py-2 sm:!px-3 text-right max-sm:hidden">Underlying</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border font-num tabular-nums">
            {[...rows].reverse().map((r) => (
              <tr key={r.date} className="transition-colors duration-fast hover:bg-foreground/[0.04]">
                <th scope="row" className="whitespace-nowrap !px-1.5 !py-2 sm:!px-3 text-left !font-medium">{shortDate(r.date)}<span className="max-sm:hidden"> {r.date.slice(0, 4)}</span><span className="block text-[12px] font-normal leading-4 text-muted-foreground sm:hidden">Spot {r.underlyingClose > 0 ? formatNumberIN(r.underlyingClose, 0) : "—"}</span></th>
                <td className="px-1.5 py-2 text-right sm:px-3">{formatINR(r.close)}<span className="block text-[12px] font-normal leading-4 text-muted-foreground sm:hidden">Settle {formatINR(r.settle)}</span></td>
                <td className="px-1.5 py-2 text-right sm:px-3 text-muted-foreground max-sm:hidden">{formatINR(r.settle)}</td>
                <td className="px-1.5 py-2 text-right sm:px-3">{formatCompactIN(r.oi)}<span className={cn("block text-[12px] leading-4 sm:hidden", r.chgOi > 0 ? "text-bullish" : r.chgOi < 0 ? "text-bearish" : "text-muted-foreground")}>{formatSigned(r.chgOi, 0)}</span></td>
                <td className={cn("px-1.5 py-2 text-right max-sm:hidden sm:px-3", r.chgOi > 0 ? "text-bullish" : r.chgOi < 0 ? "text-bearish" : "text-muted-foreground")}>{formatSigned(r.chgOi, 0)}</td>
                <td className="px-1.5 py-2 text-right sm:px-3">{formatCompactIN(r.volume)}</td>
                <td className="px-1.5 py-2 text-right sm:px-3 text-muted-foreground max-sm:hidden">{r.underlyingClose > 0 ? formatNumberIN(r.underlyingClose, 2) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
