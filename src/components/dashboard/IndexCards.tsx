/**
 * Index cards (the dashboard ticker): spot with the change inline, a naked intraday sparkline with a
 * dashed previous-close line and an end dot, one H/L/previous-close line, plus compact India VIX and GIFT Nifty tiles. Each card links to its option chain.
 */
import { useMemo } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Activity, Plane } from "lucide-react";
import { Card } from "@/components/ui/card";
import { LiveNumber } from "@/components/ui/live-number";
import { Skeleton } from "@/components/ui/skeleton";
import { Sparkline } from "@/components/MiniChart";
import { useMarketStatus, useStoredCandles } from "@/hooks/useMarketData";
import { useChartData } from "@/hooks/useChartData";
import { formatDateIST, formatNumberIN, formatPct, formatSigned, istDateString } from "@/lib/options";
import type { IndexData } from "@/lib/mockData";
import { cn } from "@/lib/utils";
import { signTone, statusFrom, sourceName, vixRegime, TONE_TEXT } from "./dashboardModel";
import { DataState, DataStatus } from "./DataState";
import { useReportSample } from "@/components/dashboard-builder/context";
import { useDensityClasses } from "./density";
import { useDashAllIndices, useDashIndices } from "./useDashboardData";

const n2 = (v: number) => formatNumberIN(v, 2, { minDecimals: 2 });

/** Header chip for the indices section. */
export function IndexCardsStatus() {
  const r = useDashIndices();
  const status = statusFrom({ isLoading: r.isLoading, hasData: r.data.data.length > 0, source: r.source, stale: r.stale, isLive: r.data.isLive });
  return <DataStatus status={status} lastUpdated={r.asOf} source={sourceName(r.source)} reason={r.data.reason} pulse />;
}

export function IndexCards() {
  const qc = useQueryClient();
  const r = useDashIndices();
  const { data: status } = useMarketStatus();
  const { data: all, isSample: vixSample } = useDashAllIndices();
  const d = useDensityClasses();
  const indices = r.data.data;
  const st = statusFrom({ isLoading: r.isLoading, hasData: indices.length > 0, source: r.source, stale: r.stale, isLive: r.data.isLive });

  if (st === "loading") {
    return (
      <div className={cn("grid grid-cols-2 xl:grid-cols-4", d.gap, "max-sm:gap-2.5")} aria-busy="true">
        <span className="sr-only">Loading indices</span>
        {["sk-a", "sk-b", "sk-c", "sk-d"].map((id) => (
          <Card key={id} className={cn("space-y-3", d.pad)}>
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-7 w-40" />
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-3 w-full" />
          </Card>
        ))}
      </div>
    );
  }

  if (st === "empty" || st === "error") {
    return (
      <Card className={d.pad}>
        <DataState
          status={st}
          emptyText="Index prices are unavailable"
          emptyHint="The proxy is offline and no prices are saved in the local database yet."
          onRetry={() => void qc.invalidateQueries({ queryKey: ["nse-indices"] })}
        />
      </Card>
    );
  }

  const vix = all?.vix ?? null;
  const gift = status?.giftNifty ?? null;
  const hasGift = !!gift && gift.lastPrice > 0;
  // Close the last row: the VIX (and GIFT) strip takes the columns the index cards leave free.
  // Dhan's fallback brings six indices (SENSEX, BANKEX), which left two empty cells beside them.
  const n = indices.length;
  const freeXl = (4 - (n % 4)) % 4;
  const xlSpan = freeXl === 0 || (hasGift && freeXl < 2) ? "xl:col-span-4" : XL_SPAN[freeXl];
  const smSpan = n % 2 === 1 && !hasGift ? "col-span-1" : "col-span-2";

  // Four indices and no GIFT quote: India VIX is the fifth card in the row, with room for its gauge.
  const vixCard = n === 4 && !hasGift;

  return (
    <div className={cn("reveal-stagger grid grid-cols-2", vixCard ? "xl:grid-cols-5" : "xl:grid-cols-4", d.gap, "max-sm:gap-2.5")}>
      {indices.map((index) => (
        <IndexCard key={index.symbol} index={index} samplePath={r.spark[index.symbol]} />
      ))}
      {/* GIFT Nifty has no sample: when it is unavailable it is listed in the "Needs live data" strip instead. */}
      <div className={cn("grid", smSpan, vixCard ? "xl:col-span-1" : xlSpan, hasGift ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1", d.gap)}>
        <VixTile value={vix?.value ?? null} changePct={vix?.changePercent ?? null} high={vix?.high} low={vix?.low} sample={vixSample} tall={vixCard} />
        {hasGift && gift ? <GiftTile lastPrice={gift.lastPrice} change={gift.change} changePct={gift.changePercent} niftyClose={status?.indicativeNifty?.value} /> : null}
      </div>
    </div>
  );
}

const XL_SPAN: Record<number, string> = { 1: "xl:col-span-1", 2: "xl:col-span-2", 3: "xl:col-span-3" };

function useIndexSpark(symbol: string, samplePath?: number[]): { values: number[]; label: string } {
  const { data: stored, isFetched } = useStoredCandles(symbol, "5");
  const intraday = useMemo(() => {
    const candles = stored?.candles ?? [];
    if (candles.length < 3) return null;
    const lastDay = istDateString(new Date(candles[candles.length - 1].time));
    const values = candles.filter((c) => istDateString(new Date(c.time)) === lastDay).map((c) => c.close);
    if (values.length < 3) return null;
    const today = istDateString(new Date());
    return { values, label: lastDay === today ? "Today, 5 min" : `${formatDateIST(lastDay).replace(/ \d{4}$/, "")}, 5 min` };
  }, [stored]);
  const { data: week } = useChartData(symbol, "1W", isFetched && !intraday && !samplePath);
  return useMemo(() => {
    // Sample quotes only ever pair with the sample path generated alongside them.
    if (samplePath && samplePath.length > 2) return { values: samplePath, label: "5 min" };
    if (intraday) return intraday;
    if (week && week.length > 2) return { values: week.map((c) => c.close), label: "1W" };
    return { values: [], label: "" };
  }, [samplePath, intraday, week]);
}

/** Position of a price inside the day range, as a CSS left offset. */
const rangeAt = (v: number, r: { low: number; high: number }) => `${(Math.min(1, Math.max(0, (v - r.low) / (r.high - r.low))) * 100).toFixed(1)}%`;

function IndexCard({ index, samplePath }: { index: IndexData; samplePath?: number[] }) {
  const d = useDensityClasses();
  const spark = useIndexSpark(index.symbol, samplePath);
  const hasRange = index.high > index.low && index.low > 0;
  const tone = signTone(index.change);

  return (
    // Stretched link: the index name is the link (so its accessible name matches what is shown)
    // and its ::after covers the whole card, keeping the full card clickable.
    <div className="group relative block rounded-card focus-within:shadow-ember">
      <Card className={cn("h-full transition-[border-color,box-shadow] duration-base group-hover:border-separator-strong group-hover:shadow-card-hover", d.pad, "max-sm:p-3")}>
        <div className="flex items-baseline justify-between gap-2">
          <p className="min-w-0 truncate text-[12px] font-[550] leading-4 text-muted-foreground">
            <Link
              to={`/option-chain?symbol=${encodeURIComponent(index.symbol)}`}
              className="after:absolute after:inset-0 after:rounded-card after:content-[''] focus-visible:outline-none"
            >
              {index.name}
              <span className="sr-only">: open option chain</span>
            </Link>
          </p>
          {/* Where the line comes from (sample path, saved 5-min candles or 1W daily): kept visible, off the chart. */}
          {spark.label ? <span className="shrink-0 text-[11px] leading-4 text-muted-foreground max-sm:sr-only">{spark.label}</span> : null}
        </div>

        {/* Groww-style price header: big number, change inline on the same baseline, colour carries the sign. */}
        <div className="mt-1.5 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
          <p className="font-num text-[24px] font-[550] leading-8 tracking-[-0.01em] max-sm:text-[21px] max-sm:leading-7 xl:text-[22px] tabular-nums text-foreground"><LiveNumber value={index.ltp} text={n2(index.ltp)} /></p>
          <p className={cn("font-num text-[13px] font-medium leading-5 tabular-nums max-sm:text-[12px] xl:text-[12px]", tone)}>
            {formatSigned(index.change, 2)} ({formatPct(Math.abs(index.changePercent))})
          </p>
        </div>

        <div className="mt-3 h-14 max-sm:mt-2 max-sm:h-10">
          {spark.values.length > 2 ? (
            <Sparkline fill className="draw-in h-full" values={spark.values} baseline={index.prevClose > 0 ? index.prevClose : undefined} width="100%" height={56} label={`${index.symbol} ${spark.label} price line with previous close`} />
          ) : (
            <div className="flex h-full items-center justify-center rounded-[10px] bg-muted/60 text-body-sm text-muted-foreground">No chart data yet</div>
          )}
        </div>

        {/* Where the price sits between the day's low and high; the tick is the previous close. */}
        <dl className="mt-3 grid grid-cols-[auto_1fr_auto] items-center gap-2 font-num text-[12px] max-sm:mt-2 max-sm:gap-1.5 max-sm:text-[11px] leading-4 tabular-nums">
          {hasRange ? (
            <>
              <div>
                <dt className="sr-only">Day low</dt>
                <dd title="Day low" className="text-muted-foreground">{formatNumberIN(index.low, 0)}</dd>
              </div>
              <div className="relative h-1 rounded-full bg-foreground/10" aria-hidden="true">
                {index.prevClose >= index.low && index.prevClose <= index.high ? (
                  <span className="absolute -inset-y-[3px] w-px bg-muted-foreground/70" style={{ left: rangeAt(index.prevClose, index) }} />
                ) : null}
                <span
                  className={cn("absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full shadow-[0_0_0_2px_hsl(var(--card))] transition-[left] duration-settle ease-expo", index.change > 0 ? "bg-bullish" : index.change < 0 ? "bg-bearish" : "bg-muted-foreground")}
                  style={{ left: rangeAt(index.ltp, index) }}
                />
              </div>
              <div>
                <dt className="sr-only">Day high</dt>
                <dd title="Day high" className="text-muted-foreground">{formatNumberIN(index.high, 0)}</dd>
              </div>
            </>
          ) : null}
          <div className={hasRange ? "sr-only" : "text-muted-foreground"}>
            <dt className="mr-1 inline">Prev</dt>
            <dd className="inline">{formatNumberIN(index.prevClose, 0)}</dd>
          </div>
        </dl>
      </Card>
    </div>
  );
}

/** VIX scale on the card: 10 to 30, split where vixRegime changes its label. */
const VIX_MIN = 10;
const VIX_MAX = 30;

function VixTile({ value, changePct, high, low, sample, tall }: { value: number | null; changePct: number | null; high?: number; low?: number; sample?: boolean; tall?: boolean }) {
  const d = useDensityClasses();
  // Sample status is named once, by the board (no per-tile Sample tag).
  useReportSample(Boolean(sample));
  const regime = vixRegime(value);
  const dir = changePct === null ? null : changePct > 0 ? "up" : changePct < 0 ? "down" : "flat";
  const at = (v: number) => `${(Math.min(1, Math.max(0, (v - VIX_MIN) / (VIX_MAX - VIX_MIN))) * 100).toFixed(1)}%`;
  if (tall) {
    return (
      <div className="group relative block rounded-card focus-within:shadow-ember">
        <Card className={cn("flex h-full flex-col transition-[border-color,box-shadow] duration-base group-hover:border-separator-strong group-hover:shadow-card-hover", d.pad)}>
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-[12px] font-[550] leading-4 text-muted-foreground">
              <Link to="/volatility" className="after:absolute after:inset-0 after:rounded-card after:content-[''] focus-visible:outline-none">
                India VIX
                <span className="sr-only">: open volatility</span>
              </Link>
            </p>
            {regime ? <span className={cn("text-[12px] font-[550] leading-4", TONE_TEXT[regime.tone])}>{regime.label}</span> : null}
          </div>
          <div className="mt-1.5 flex flex-wrap items-baseline gap-x-1.5">
            <span className="font-num text-[24px] font-[550] leading-8 tracking-[-0.01em] tabular-nums xl:text-[22px]">{value !== null ? <LiveNumber value={value} text={n2(value)} /> : "—"}</span>
            {dir && changePct !== null ? (
              <span className={cn("font-num text-[13px] font-medium tabular-nums xl:text-[12px]", dir === "up" ? "text-bearish" : dir === "down" ? "text-bullish" : "text-muted-foreground")}>
                {formatPct(changePct, { signed: true })}
              </span>
            ) : null}
          </div>
          {/* Calm to fearful scale: the pale band is today's range, the marker is now. */}
          <div className="mt-auto pt-4 max-sm:pt-2" aria-hidden="true">
            <div className="relative h-2">
              <div className="absolute inset-0 rounded-full bg-gradient-to-r from-bullish via-warning to-bearish opacity-30" />
              {high && low ? <div className="absolute inset-y-0 rounded-full bg-foreground/30" style={{ left: at(low), right: `calc(100% - ${at(high)})` }} /> : null}
              {value !== null ? <div className="absolute -inset-y-1 w-[3px] -translate-x-1/2 rounded-full bg-foreground shadow-[0_0_0_2px_hsl(var(--card))] transition-[left] duration-settle ease-expo" style={{ left: at(value) }} /> : null}
            </div>
            <div className="mt-1.5 flex justify-between font-num text-[11px] leading-4 tabular-nums text-muted-foreground">
              <span>{VIX_MIN}</span>
              <span>{VIX_MAX}+</span>
            </div>
          </div>
          {high && low ? (
            <dl className="mt-2.5 flex items-baseline gap-3 max-sm:hidden font-num text-[12px] leading-4 tabular-nums text-muted-foreground">
              <div className="flex gap-1"><dt title="Day high">H</dt><dd className="text-foreground/80">{n2(high)}</dd></div>
              <div className="flex gap-1"><dt title="Day low">L</dt><dd className="text-foreground/80">{n2(low)}</dd></div>
            </dl>
          ) : null}
        </Card>
      </div>
    );
  }
  return (
    <div className="group relative block rounded-card focus-within:shadow-ember">
      <Card className={cn("flex h-full items-center gap-3 transition-[border-color,box-shadow] duration-base group-hover:border-separator-strong group-hover:shadow-card-hover", d.padX, "py-3")}>
        <Activity className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-label text-muted-foreground">
            <Link to="/volatility" className="after:absolute after:inset-0 after:rounded-card after:content-[''] focus-visible:outline-none">
              India VIX
              <span className="sr-only">: open volatility</span>
            </Link>
          </p>
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-num text-[20px] font-[550] leading-[26px] tabular-nums">{value !== null ? n2(value) : "—"}</span>
            {/* VIX up = more fear, so rising VIX is shown in the bearish colour */}
            {dir && changePct !== null ? (
              <span className={cn("font-num text-[13px] font-medium tabular-nums", dir === "up" ? "text-bearish" : dir === "down" ? "text-bullish" : "text-muted-foreground")}>
                {formatPct(changePct, { signed: true })}
              </span>
            ) : null}
          </div>
        </div>
        <div className="hidden shrink-0 text-right sm:block">
          {regime ? <p className={cn("text-body-sm font-[550]", TONE_TEXT[regime.tone])}>{regime.label}</p> : null}
          {high && low ? <p className="font-num text-body-sm tabular-nums text-muted-foreground">{n2(low)} – {n2(high)}</p> : null}
        </div>
      </Card>
    </div>
  );
}

function GiftTile({ lastPrice, change, changePct, niftyClose }: { lastPrice: number; change: number; changePct: number; niftyClose?: number }) {
  const d = useDensityClasses();
  const has = lastPrice > 0;
  // Implied NIFTY gap from GIFT's own move (vs its previous close). Comparing the
  // GIFT futures level with NIFTY spot would include the carry premium every day.
  const gap = has && niftyClose && niftyClose > 0 && Number.isFinite(changePct) ? (niftyClose * changePct) / 100 : null;
  return (
    <Card className={cn("flex h-full items-center gap-3", d.padX, "py-3")}>
      <Plane className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-label text-muted-foreground">GIFT Nifty</p>
        {has ? (
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-num text-[20px] font-[550] leading-[26px] tabular-nums">{formatNumberIN(lastPrice, 1)}</span>
            <span className={cn("font-num text-[13px] font-medium tabular-nums", signTone(change))}>
              {formatSigned(change, 1)} ({formatPct(Math.abs(changePct))})
            </span>
          </div>
        ) : (
          <p className="text-body-sm text-muted-foreground">Unavailable</p>
        )}
      </div>
      {gap !== null ? (
        <div className="hidden shrink-0 text-right sm:block">
          <p className="text-micro text-muted-foreground" title="GIFT Nifty's % change applied to the NIFTY close">Implied gap</p>
          <p className={cn("font-num text-body-sm font-[550] tabular-nums", signTone(gap))}>{formatSigned(gap, 0)} pts</p>
        </div>
      ) : null}
    </Card>
  );
}
