/**
 * Watchlist row parts: the trend sparkline (intraday when there are intraday points, otherwise the
 * three-month closes when live), a calm day-range meter, ban badges, row actions and sortable
 * column heads that can carry more than one sort key (for example "LTP · Chg %").
 */
import { memo } from "react";
import { Link } from "react-router-dom";
import { ArrowDown, ArrowUp, ArrowUpDown, BarChart3, ExternalLink, MoreHorizontal, X } from "lucide-react";
import { touchHitArea } from "@/components/ui/touch-target";
import { Badge } from "@/components/ui/badge";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sparkline } from "@/components/MiniChart";
import { rangePosition } from "@/components/dashboard/dashboardModel";
import { nextSort, type SortKey } from "@/components/dashboard/watchlistModel";
import { formatNumberIN, formatPct } from "@/lib/options";
import { chainHref, n2, useRowTrend, type SortState, type WatchRow } from "./model";
import { cn } from "@/lib/utils";

/** Sparkline with its timeframe in small muted type; renders nothing when there are no points. */
export const TrendSpark = memo(function TrendSpark({ row, samplePath, width = 88, height = 28, showLabel = true }: { row: WatchRow; samplePath?: readonly number[]; width?: number; height?: number; showLabel?: boolean }) {
  const t = useRowTrend(row, samplePath);
  if (!t) return null;
  return (
    <span className="inline-flex items-center gap-2" title={t.label === "3M" ? "Last 3 months" : t.label === "1D" ? "Today" : `Last session, ${t.label}`}>
      <Sparkline values={t.values} baseline={t.baseline} width={width} height={height} strokeWidth={1.5} label={t.spoken} />
      {showLabel ? (
        <span className="w-7 text-[11px] leading-4 text-muted-foreground" aria-hidden="true">
          {t.label}
        </span>
      ) : null}
    </span>
  );
});

/** Day range: a thin track, a small ink marker at the last price, low and high in small muted type. */
export function RangeBar({ r }: { r: WatchRow }) {
  const pos = rangePosition(r.ltp, r.low, r.high);
  return (
    <div className="w-[128px]" title={`Low ${n2(r.low)} · High ${n2(r.high)}`}>
      <div className="relative h-[3px] rounded-full bg-foreground/10" role="meter" aria-valuemin={r.low} aria-valuemax={r.high} aria-valuenow={r.ltp} aria-label={`${r.symbol} position in day range`}>
        <div className="absolute top-1/2 h-[7px] w-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground ring-2 ring-card" style={{ left: `${pos}%` }} />
      </div>
      <div className="mt-1.5 flex justify-between font-num text-[11px] leading-4 tabular-nums text-muted-foreground">
        <span>{formatNumberIN(r.low, 0)}</span>
        <span>{formatNumberIN(r.high, 0)}</span>
      </div>
    </div>
  );
}

export function SampleTag() {
  return (
    <Badge variant="warning" title="Sample quote: illustrative, not market data">
      Sample
    </Badge>
  );
}

export function BanBadge({ symbol, banned, nearBan }: { symbol: string; banned: Set<string>; nearBan: Map<string, number> }) {
  if (banned.has(symbol)) {
    return (
      <Badge variant="bearish" title="In the F&O ban period: no new positions, only square-off">
        Ban
      </Badge>
    );
  }
  const pct = nearBan.get(symbol);
  if (pct !== undefined) {
    return (
      <Badge variant="warning" title={`Market-wide position limit used: ${formatPct(pct, { decimals: 0 })}. Ban starts at 95%.`}>
        Near ban {formatPct(pct, { decimals: 0 })}
      </Badge>
    );
  }
  return null;
}

const actionBtn =
  "inline-flex h-7 w-7 items-center justify-center rounded-pill text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:w-9";

/**
 * Chart, option chain and remove. Quiet until the row is hovered or something in it has focus;
 * always shown where there is no hover (touch).
 */
export function RowActions({ symbol, onChart, onRemove }: { symbol: string; onChart: () => void; onRemove: () => void }) {
  return (
    <div className="flex items-center justify-end gap-0.5 opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100">
      <button type="button" className={actionBtn} onClick={onChart} aria-label={`Open ${symbol} price chart`}>
        <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      <Link to={chainHref(symbol)} className={actionBtn} aria-label={`Open ${symbol} option chain`}>
        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
      </Link>
      <button type="button" className={cn(actionBtn, "hover:text-bearish")} onClick={onRemove} aria-label={`Remove ${symbol}`}>
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

/** Phone: the same three actions behind one always-visible "more" button. */
export function RowMenu({ symbol, onChart, onRemove }: { symbol: string; onChart: () => void; onRemove: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={cn(actionBtn, touchHitArea, "z-10 h-9 w-9")} aria-label={`Actions for ${symbol}`}>
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onChart} aria-label={`Open ${symbol} price chart`}>
          <BarChart3 className="mr-2 h-3.5 w-3.5" aria-hidden="true" /> Price chart
        </DropdownMenuItem>
        <DropdownMenuItem asChild aria-label={`Open ${symbol} option chain`}>
          <Link to={chainHref(symbol)}>
            <ExternalLink className="mr-2 h-3.5 w-3.5" aria-hidden="true" /> Option chain
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onRemove} className="text-destructive focus:text-destructive" aria-label={`Remove ${symbol}`}>
          <X className="mr-2 h-3.5 w-3.5" aria-hidden="true" /> Remove
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Column head with one or more sort buttons ("LTP · Chg %"). aria-sort reports the column as sorted
 * when any of its keys is the active one.
 */
export function SortHead({ keys, sort, setSort, align = "right", className }: { keys: Array<{ label: string; k: SortKey }>; sort: SortState; setSort: (s: SortState) => void; align?: "left" | "right"; className?: string }) {
  const activeKey = keys.find((x) => x.k === sort.key);
  const ariaSort = activeKey ? (sort.dir === "asc" ? "ascending" : "descending") : "none";
  return (
    <th scope="col" aria-sort={ariaSort} className={cn("h-11 px-4 py-0 uppercase", align === "right" ? "text-right" : "text-left", className)}>
      <span className="inline-flex items-center">
        {keys.map(({ label, k }, i) => {
          const active = sort.key === k;
          const Icon = sort.dir === "asc" ? ArrowUp : ArrowDown;
          return (
            <span key={k} className="inline-flex items-center">
              {/* Room for the previous key's arrow, which sits just past its label. */}
              {i > 0 ? <span aria-hidden="true" className="pl-4 pr-1.5 text-muted-foreground">/</span> : null}
              <button
                type="button"
                onClick={() => setSort(nextSort(sort, k))}
                className={cn("group/sort relative inline-flex min-h-7 items-center rounded-sm uppercase tracking-[inherit] hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none", active && "text-foreground")}
              >
                {label}
                {/* Absolutely placed so a right-aligned label stays flush with the numbers below it. */}
                {active ? (
                  <Icon className="absolute left-full ml-0.5 h-3 w-3" aria-hidden="true" />
                ) : (
                  <ArrowUpDown className="absolute left-full ml-0.5 h-3 w-3 opacity-0 group-hover/sort:opacity-60 group-focus-visible/sort:opacity-60" aria-hidden="true" />
                )}
              </button>
            </span>
          );
        })}
      </span>
    </th>
  );
}
