/**
 * Market depth for one option: buy/sell pressure, a five-level bid/ask ladder with quantity bars,
 * and the spread with a liquidity verdict. Draws only what the feed sent (see depthModel.ts):
 * a live five-level book, the chain's best bid/offer, or an empty state.
 *
 * Bare content (no card): the Contract page wraps it in a Panel, the strike inspector inlines it.
 */
import type { ReactNode } from "react";
import { Link, useInRouterContext } from "react-router-dom";
import { Layers } from "lucide-react";
import { formatINR, formatNumberIN, formatTimeIST } from "@/lib/options";
import { cn } from "@/lib/utils";
import {
  OPTION_TICK,
  barWidths,
  bookSplit,
  maxBookQty,
  sideTotal,
  spreadStats,
  spreadTone,
  type BuySellSplit,
  type DepthBook,
  type DepthRow,
  type SpreadVerdict,
} from "./depthModel";

const DASH = "—";
const fin = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const px = (v: number) => (fin(v) && v > 0 ? formatNumberIN(v, 2, { minDecimals: 2 }) : DASH);
const qty = (v: number) => (fin(v) ? formatNumberIN(v) : DASH);
const lotsText = (q: number, lotSize?: number) =>
  fin(q) && lotSize && lotSize > 0 ? `${formatNumberIN(q / lotSize, q % lotSize === 0 ? 0 : 1)} lots` : undefined;

const SCOPE_LABEL = {
  total: "All pending orders",
  levels: "Visible levels",
  best: "Best level only",
} as const;

/** One bar split green / red by share of buy and sell quantity, with the two shares above it. */
export function BuySellSplitBar({ split, caption, className }: { split: BuySellSplit; caption?: string; className?: string }) {
  const label = `Buyers ${split.buyPct}% · Sellers ${split.sellPct}%`;
  return (
    <div className={cn("space-y-1.5", className)} data-depth-split="">
      <div className="flex items-end justify-between gap-3 text-label">
        <p>
          <span className="block text-muted-foreground">Buyers</span>
          <span className="font-num text-[15px] font-[550] tabular-nums text-foreground">{split.buyPct}%</span>
        </p>
        {caption ? <p className="pb-0.5 text-center text-micro text-muted-foreground">{caption}</p> : null}
        <p className="text-right">
          <span className="block text-muted-foreground">Sellers</span>
          <span className="font-num text-[15px] font-[550] tabular-nums text-foreground">{split.sellPct}%</span>
        </p>
      </div>
      <div role="img" aria-label={label} title={`${label} (${formatNumberIN(split.buy)} vs ${formatNumberIN(split.sell)})`} className="flex h-1.5 gap-0.5 overflow-hidden rounded-pill">
        {split.buyPct > 0 ? <div className="h-full rounded-pill bg-bullish" style={{ width: `${split.buyPct}%` }} /> : null}
        {split.sellPct > 0 ? <div className="h-full flex-1 rounded-pill bg-bearish" /> : null}
      </div>
    </div>
  );
}

const VERDICT: Record<SpreadVerdict, { label: string; cls: string; hint: string }> = {
  tight: { label: "Tight", cls: "bg-foreground/[0.06] text-foreground", hint: "Cheap to get in and out." },
  ok: { label: "OK", cls: "bg-foreground/[0.06] text-muted-foreground", hint: "Use limit orders near the mid." },
  wide: { label: "Wide", cls: "bg-wash-warning text-warning", hint: "Market orders give away a lot of edge here." },
};

export function SpreadVerdictPill({ verdict, spreadPct }: { verdict: SpreadVerdict; spreadPct: number }) {
  const v = VERDICT[verdict];
  const veryWide = verdict === "wide" && spreadTone(spreadPct) === "text-bearish";
  return (
    <span
      data-spread-verdict={verdict}
      title={v.hint}
      className={cn("inline-flex h-5 items-center rounded-pill px-2 text-micro", veryWide ? "bg-wash-loss text-bearish" : v.cls)}
    >
      {v.label}
    </span>
  );
}

interface LadderProps {
  book: DepthBook;
  lotSize?: number;
}

function Bar({ width, side, align }: { width: number; side: "bid" | "ask"; align: "left" | "right" }) {
  if (width <= 0) return null;
  return (
    <span
      aria-hidden="true"
      data-depth-bar={side}
      className={cn("pointer-events-none absolute inset-y-[3px] rounded-[5px]", align === "right" ? "right-0" : "left-0", side === "bid" ? "bg-bullish/[0.12]" : "bg-bearish/[0.12]")}
      style={{ width: `${width}%` }}
    />
  );
}

const hasAnyQty = (book: Pick<DepthBook, "bids" | "asks">) => [...book.bids, ...book.asks].some((r) => fin(r.qty));

const LEVEL_NAMES = ["L1", "L2", "L3", "L4", "L5"] as const;
const ROW = "relative grid h-8 items-center gap-2 px-1.5 font-num text-[13px] tabular-nums";

/** Bids and asks side by side, prices meeting in the middle (the classic mirrored ladder). */
function SplitLadder({ book, lotSize }: LadderProps) {
  const max = maxBookQty(book);
  const hasQty = hasAnyQty(book);
  const bidW = barWidths(book.bids.map((r) => r.qty), max);
  const askW = barWidths(book.asks.map((r) => r.qty), max);
  const showOrders = book.kind === "full";
  // Phones drop the orders column so prices never truncate; it returns from sm up.
  const cols = showOrders
    ? "grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:grid-cols-[minmax(0,0.7fr)_minmax(0,1fr)_minmax(0,1fr)]"
    : hasQty
      ? "grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"
      : "grid-cols-1";
  const bidTotal = sideTotal(book.bids);
  const askTotal = sideTotal(book.asks);
  const rows = Math.max(book.bids.length, book.asks.length, 1);

  const side = (s: "bid" | "ask") => {
    const list = s === "bid" ? book.bids : book.asks;
    const widths = s === "bid" ? bidW : askW;
    const total = s === "bid" ? bidTotal : askTotal;
    const priceCls = s === "bid" ? "text-bullish" : "text-bearish";
    const head = s === "bid" ? (showOrders ? ["Orders", "Qty", "Bid"] : hasQty ? ["Qty", "Bid"] : ["Bid"]) : showOrders ? ["Ask", "Qty", "Orders"] : hasQty ? ["Ask", "Qty"] : ["Ask"];
    // Prices meet in the middle: a lone bid column hugs the right edge, a lone ask column the left.
    const ordersAt = showOrders ? (s === "bid" ? 0 : 2) : -1;
    const align = (j: number) => cn(j === 0 && (s === "ask" || head.length > 1) ? "text-left" : "text-right", j === ordersAt && "hidden sm:block");
    const cells = (r: DepthRow, best: boolean) => {
      const price = <span className={cn(best ? cn("font-[550]", priceCls) : "text-foreground")}>{px(r.price)}</span>;
      const q = <span className={best ? "font-[550] text-foreground" : "text-foreground"}>{qty(r.qty)}</span>;
      const o = <span className="text-muted-foreground">{r.orders === null ? DASH : formatNumberIN(r.orders)}</span>;
      if (!hasQty && !showOrders) return [price];
      return s === "bid" ? (showOrders ? [o, q, price] : [q, price]) : showOrders ? [price, q, o] : [price, q];
    };
    return (
      <div role="table" aria-label={s === "bid" ? "Bids, best first" : "Asks, best first"} className="min-w-0">
        <div role="row" className={cn("grid gap-2 px-1.5 pb-1 text-colhead uppercase text-muted-foreground", cols)}>
          {head.map((h, i) => (
            <span key={h} role="columnheader" className={align(i)}>
              {h}
            </span>
          ))}
        </div>
        {Array.from({ length: rows }, (_, i) => {
          const r = list[i];
          if (!r)
            return (
              <div key={`none-${LEVEL_NAMES[i]}`} role="row" className={cn(ROW, cols, "text-muted-foreground")}>
                <span role="cell" className="col-span-full text-center">
                  {DASH}
                </span>
              </div>
            );
          return (
            <div key={r.price} role="row" data-depth-row={s} data-best={i === 0 ? "" : undefined} className={cn(ROW, cols)} title={lotsText(r.qty, lotSize)}>
              <Bar width={widths[i]} side={s} align={s === "bid" ? "right" : "left"} />
              {cells(r, i === 0).map((c, j) => (
                <span key={head[j]} role="cell" className={cn("relative truncate", align(j))}>
                  {c}
                </span>
              ))}
            </div>
          );
        })}
        {book.kind === "full" ? (
          <div role="row" className="hairline-t mt-1 flex items-center justify-between px-1.5 pt-1.5 text-body-sm">
            <span role="cell" className="text-muted-foreground">
              {s === "bid" ? "Bid total" : "Ask total"}
            </span>
            <span role="cell" className="font-num tabular-nums text-foreground" title={lotsText(total, lotSize)}>
              {qty(total)}
            </span>
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="grid grid-cols-2 gap-3">
      {side("bid")}
      {side("ask")}
    </div>
  );
}

/** Asks above (best at the bottom), the spread, then bids (best at the top): fits a narrow column. */
function StackedLadder({ book, lotSize }: LadderProps) {
  const max = maxBookQty(book);
  const hasQty = hasAnyQty(book);
  const bidW = barWidths(book.bids.map((r) => r.qty), max);
  const askW = barWidths(book.asks.map((r) => r.qty), max);
  const showOrders = book.kind === "full";
  const cols = showOrders ? "grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,0.6fr)]" : hasQty ? "grid-cols-[minmax(0,1fr)_minmax(0,1fr)]" : "grid-cols-1";
  const stats = spreadStats(book.bids[0]?.price, book.asks[0]?.price);
  const row = (r: DepthRow, s: "bid" | "ask", w: number, best: boolean, key: string) => (
    <div key={key} role="row" data-depth-row={s} data-best={best ? "" : undefined} className={cn(ROW, cols)} title={lotsText(r.qty, lotSize)}>
      <Bar width={w} side={s} align="right" />
      <span role="cell" className={cn("relative text-left", best ? cn("font-[550]", s === "bid" ? "text-bullish" : "text-bearish") : "text-foreground")}>
        <span className="sr-only">{s === "bid" ? "Bid " : "Ask "}</span>
        {px(r.price)}
      </span>
      {hasQty ? (
        <span role="cell" className={cn("relative text-right", best ? "font-[550]" : "")}>
          {qty(r.qty)}
        </span>
      ) : null}
      {showOrders ? (
        <span role="cell" className="relative text-right text-muted-foreground">
          {r.orders === null ? DASH : formatNumberIN(r.orders)}
        </span>
      ) : null}
    </div>
  );
  const asks = book.asks.map((r, i) => ({ r, w: askW[i], best: i === 0, i })).reverse();
  return (
    <div role="table" aria-label="Order book: asks above, bids below">
      <div role="row" className={cn("grid gap-2 px-1.5 pb-1 text-colhead uppercase text-muted-foreground", cols)}>
        <span role="columnheader">Price</span>
        {hasQty ? (
          <span role="columnheader" className="text-right">
            Qty
          </span>
        ) : null}
        {showOrders ? (
          <span role="columnheader" className="text-right">
            Ord
          </span>
        ) : null}
      </div>
      {asks.length ? asks.map(({ r, w, best, i }) => row(r, "ask", w, best, `a${i}`)) : <p className="px-1.5 py-1.5 text-body-sm text-muted-foreground">No offers</p>}
      <div role="row" className="my-0.5 flex items-center gap-2 px-1.5 text-micro text-muted-foreground">
        <span aria-hidden="true" className="h-px flex-1 bg-separator" />
        <span role="cell" className="font-num tabular-nums">
          {stats ? `Spread ${formatNumberIN(stats.spread, 2, { minDecimals: 2 })}` : "Spread —"}
        </span>
        <span aria-hidden="true" className="h-px flex-1 bg-separator" />
      </div>
      {book.bids.length ? book.bids.map((r, i) => row(r, "bid", bidW[i], i === 0, `b${i}`)) : <p className="px-1.5 py-1.5 text-body-sm text-muted-foreground">No bids</p>}
    </div>
  );
}

/** Mid, spread in rupees and ticks, spread % with its verdict, and the cost of crossing per lot. */
export function SpreadSummary({ book, lotSize, compact = false }: { book: DepthBook; lotSize?: number; compact?: boolean }) {
  const s = spreadStats(book.bids[0]?.price, book.asks[0]?.price);
  const crossPerLot = s && lotSize && lotSize > 0 ? (s.spread / 2) * lotSize : NaN;
  const items: Array<{ k: string; v: ReactNode; title?: string }> = [
    { k: "Mid", v: s ? px(s.mid) : DASH },
    {
      k: "Spread",
      v: s ? `${formatNumberIN(s.spread, 2, { minDecimals: 2 })}${compact ? "" : ` · ${s.ticks} tick${s.ticks === 1 ? "" : "s"}`}` : DASH,
      title: s ? `${s.ticks} × ₹${OPTION_TICK.toFixed(2)} ticks` : undefined,
    },
    {
      k: "Spread %",
      v: s ? (
        <span className="inline-flex items-center gap-1.5">
          <span className={spreadTone(s.spreadPct)} data-spread-pct="">
            {s.spreadPct.toFixed(2)}%
          </span>
          <SpreadVerdictPill verdict={s.verdict} spreadPct={s.spreadPct} />
        </span>
      ) : (
        DASH
      ),
    },
  ];
  if (!compact)
    items.push({
      k: "Cost to cross",
      v: fin(crossPerLot) ? `${formatINR(crossPerLot, { decimals: 0 })} / lot` : DASH,
      title: "Half the spread × lot size: what a market order gives up against the mid, per lot, each way.",
    });
  if (compact)
    return (
      <dl className="space-y-1">
        {items.map((it) => (
          <div key={it.k} className="flex min-h-6 items-center justify-between gap-2" title={it.title}>
            <dt className="text-label text-muted-foreground">{it.k}</dt>
            <dd className="font-num text-[13px] font-[500] tabular-nums text-foreground">{it.v}</dd>
          </div>
        ))}
      </dl>
    );
  return (
    <dl className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
      {items.map((it) => (
        <div key={it.k} className="min-w-0" title={it.title}>
          <dt className="text-label text-muted-foreground">{it.k}</dt>
          <dd className="mt-0.5 font-num text-[13px] font-[500] tabular-nums text-foreground">{it.v}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface DepthPanelProps {
  book: DepthBook;
  /** Exchange lot size: quantities show lots on hover and the cost to cross is per lot. */
  lotSize?: number;
  /** split: bids and asks side by side (default). stacked: asks over bids for narrow columns. */
  layout?: "split" | "stacked";
  className?: string;
}

function DepthEmpty({ compact }: { compact: boolean }) {
  const routed = useInRouterContext();
  return (
    <div data-depth-empty="" className={cn("flex flex-col items-center gap-2 rounded-tile border border-dashed border-separator text-center", compact ? "px-3 py-4" : "px-4 py-8")}>
      <span className="grid h-9 w-9 place-items-center rounded-full bg-foreground/[0.05] text-muted-foreground">
        <Layers className="h-4 w-4" aria-hidden="true" />
      </span>
      <p className="text-headline">Depth needs the live feed</p>
      <p className="max-w-sm text-body-sm text-muted-foreground">
        The chain has no bid or offer for this contract. Connect Dhan to stream its five-level order book.
      </p>
      {routed ? (
        <Link to="/broker-settings" className="text-body-sm font-[550] text-primary-ink underline-offset-2 hover:underline">
          Broker settings
        </Link>
      ) : null}
    </div>
  );
}

function footnote(book: DepthBook): string {
  if (book.kind === "full") return `Live · five levels${book.asOf ? ` · ${formatTimeIST(book.asOf, { seconds: true })}` : ""}`;
  if (book.origin === "sample") return "Best bid and offer from the sample chain, not market data. Five-level depth needs the live feed.";
  return "Best bid and offer from the option chain. Five-level depth needs the live feed.";
}

export function DepthPanel({ book, lotSize, layout = "split", className }: DepthPanelProps) {
  const compact = layout === "stacked";
  if (book.kind === "none") {
    return (
      <div className={className} data-depth-kind="none">
        <DepthEmpty compact={compact} />
      </div>
    );
  }
  const sp = bookSplit(book);
  return (
    <div className={cn("space-y-4", compact && "space-y-3", className)} data-depth-kind={book.kind}>
      {sp ? <BuySellSplitBar split={sp.split} caption={SCOPE_LABEL[sp.scope]} /> : null}
      {compact ? <StackedLadder book={book} lotSize={lotSize} /> : <SplitLadder book={book} lotSize={lotSize} />}
      <SpreadSummary book={book} lotSize={lotSize} compact={compact} />
      <p className={cn("text-body-sm text-muted-foreground", compact && "text-micro")}>
        {book.kind === "full" ? (
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-bullish" />
            {footnote(book)}
          </span>
        ) : (
          footnote(book)
        )}
      </p>
    </div>
  );
}
