/**
 * Watchlist: multiple named lists, validated symbol entry with "Did you mean", sortable columns,
 * ban/near-ban badges, price flash (off under reduced motion) and a compact two-column list on
 * phones. Rows are two lines (symbol over its index name or sector, LTP over the signed change),
 * separated by 1px rules, with a sparkline only where real (or labelled sample) points exist.
 * Without the proxy, quotes come from the labelled sample snapshot (the screener's sample
 * generator), so the list is never a column of "No quote".
 */
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowUpDown, FlaskConical, MoreHorizontal, Pencil, Plus, PlugZap, RefreshCw, Search, Star, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { NativeSelect } from "@/components/ui/native-select";
import { useAppSample } from "@/lib/marketData/useAppSample";
import { PageHeader } from "@/components/PageHeader";
import { ScrollRegion } from "@/components/ScrollRegion";
import { DataStatus } from "@/components/dashboard/DataState";
import { ConnectLiveHelp } from "@/components/dashboard/ConnectLiveHelp";
import { useDashFno, useDashIndices } from "@/components/dashboard/useDashboardData";
import { sourceName, statusFrom } from "@/components/dashboard/dashboardModel";
import {
  MAX_LISTS,
  activeList,
  buildUniverse,
  createList,
  deleteList,
  loadWatchlists,
  renameList,
  saveWatchlists,
  sortRows,
  updateActive,
  validateSymbol,
  WATCHLIST_KEY,
  type SortKey,
  type SortDir,
  type WatchlistState,
} from "@/components/dashboard/watchlistModel";
import { BanBadge, RangeBar, RowActions, RowMenu, SampleTag, SortHead, TrendSpark } from "@/components/watchlist/parts";
import { chainHref, changeLine, n2, toneText, type SortState, type WatchRow } from "@/components/watchlist/model";
import { readWatchView, writeWatchView, type WatchView } from "@/components/watchlist/prefs";
import { ViewMenu } from "@/components/watchlist/ViewMenu";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useBanList } from "@/lib/screener/banList";
import { sectorOf } from "@/lib/screener/universe";
import { formatCompactIN, formatPct } from "@/lib/options";
import { cn } from "@/lib/utils";

const StockChart = lazy(() => import("@/components/StockChart").then((m) => ({ default: m.StockChart })));

type Row = WatchRow;

type Flash = "up" | "down";

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => {
    try {
      return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch {
      return false;
    }
  });
  useEffect(() => {
    let mq: MediaQueryList | null = null;
    try {
      mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    } catch {
      return;
    }
    const on = () => setReduced(!!mq?.matches);
    mq.addEventListener?.("change", on);
    return () => mq?.removeEventListener?.("change", on);
  }, []);
  return reduced;
}

/** Brief up/down highlight when a symbol's LTP changes. Disabled under reduced motion. */
function usePriceFlash(rows: readonly Row[], disabled: boolean): Record<string, Flash> {
  const prev = useRef(new Map<string, number>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [flash, setFlash] = useState<Record<string, Flash>>({});
  useEffect(() => {
    const next: Record<string, Flash> = {};
    for (const r of rows) {
      const p = prev.current.get(r.symbol);
      if (p !== undefined && r.ltp > 0 && p > 0 && r.ltp !== p) next[r.symbol] = r.ltp > p ? "up" : "down";
      if (r.ltp > 0) prev.current.set(r.symbol, r.ltp);
    }
    if (disabled || Object.keys(next).length === 0) return;
    setFlash(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setFlash({}), 800);
  }, [rows, disabled]);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  return flash;
}

export default function Watchlist() {
  useDocumentTitle("Watchlist");
  const [state, setState] = useState<WatchlistState>(() => loadWatchlists());
  const [saveFailed, setSaveFailed] = useState(false);
  const [filter, setFilter] = useState("");
  const [input, setInput] = useState("");
  const [feedback, setFeedback] = useState<{ tone: "error" | "ok"; text: string; suggestions: string[] } | null>(null);
  // Columns, sort and row height are remembered on this device.
  const [view, setViewState] = useState<WatchView>(() => readWatchView());
  const setView = useCallback((v: WatchView) => {
    setViewState(v);
    writeWatchView(v);
  }, []);
  const sort = view.sort;
  const setSort = useCallback((s: SortState) => setView({ ...view, sort: s }), [setView, view]);
  const show = (c: WatchView["columns"][number]) => view.columns.includes(c);
  const compact = view.density === "compact";
  const cellY = compact ? "py-1" : "py-2.5";
  const [chartSymbol, setChartSymbol] = useState<string | null>(null);

  const fno = useDashFno();
  const idx = useDashIndices();
  const ban = useBanList();
  const reducedMotion = usePrefersReducedMotion();

  // Save only real edits: not the state just read on mount, and not a reload from another tab
  // (writing those back could overwrite newer work saved elsewhere). `synced` is the JSON this
  // tab last read or wrote.
  const synced = useRef<string>(JSON.stringify(state));
  useEffect(() => {
    const json = JSON.stringify(state);
    if (json === synced.current) return;
    synced.current = json;
    setSaveFailed(!saveWatchlists(state));
  }, [state]);

  // Another tab saved its watchlists: reload them so this tab's next edit builds on that copy
  // instead of overwriting it with an older one.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== WATCHLIST_KEY && e.key !== null) return;
      const next = loadWatchlists();
      synced.current = JSON.stringify(next);
      setState(next);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const list = activeList(state);
  const allStocks = useMemo(() => fno.data?.allStocks ?? [], [fno.data]);
  const indices = idx.data.data;

  const universe = useMemo(() => buildUniverse([...allStocks.map((s) => s.symbol), ...indices.map((i) => i.symbol)]), [allStocks, indices]);
  const banned = useMemo(() => new Set(ban.banned), [ban.banned]);
  const nearBan = useMemo(() => new Map(ban.nearBan.map((n) => [n.symbol, n.mwplPct])), [ban.nearBan]);

  const rows = useMemo<Row[]>(() => {
    const stockMap = new Map(allStocks.map((s) => [s.symbol, s]));
    const idxMap = new Map(indices.map((i) => [i.symbol, i]));
    return list.symbols.map((sym): Row => {
      const s = stockMap.get(sym);
      if (s && s.ltp > 0) {
        const sector = sectorOf(sym, s.sector);
        return {
          symbol: sym, ltp: s.ltp, change: s.change, changePercent: s.changePercent, open: s.open, high: s.high, low: s.low,
          prevClose: s.previousClose > 0 ? s.previousClose : s.ltp - s.change,
          volume: s.volume || 0, oi: s.openInterest || 0, oiChange: s.oiChange || 0, hasData: true, kind: "stock",
          subtitle: sector === "Other" ? "" : sector, sample: fno.isSample,
        };
      }
      const i = idxMap.get(sym);
      if (i && i.ltp > 0) {
        return {
          symbol: sym, ltp: i.ltp, change: i.change, changePercent: i.changePercent, open: i.open || i.ltp, high: i.high || i.ltp, low: i.low || i.ltp,
          prevClose: i.prevClose > 0 ? i.prevClose : i.ltp - i.change,
          volume: 0, oi: 0, oiChange: 0, hasData: true, kind: "index",
          subtitle: i.name && i.name.toUpperCase() !== sym ? `Index · ${i.name}` : "Index", sample: idx.isSample,
        };
      }
      return { symbol: sym, ltp: 0, change: 0, changePercent: 0, open: 0, high: 0, low: 0, prevClose: 0, volume: 0, oi: 0, oiChange: 0, hasData: false, kind: "none", subtitle: "", sample: false };
    });
  }, [list.symbols, allStocks, indices, fno.isSample, idx.isSample]);

  const flash = usePriceFlash(rows, reducedMotion);

  const visible = useMemo(() => {
    const q = filter.trim().toUpperCase();
    const filtered = q ? rows.filter((r) => r.symbol.includes(q)) : rows;
    return sortRows(filtered, sort.key, sort.dir);
  }, [rows, filter, sort]);

  const withData = visible.filter((r) => r.hasData);
  const adv = withData.filter((r) => r.changePercent > 0).length;
  const dec = withData.filter((r) => r.changePercent < 0).length;
  const avg = withData.length ? withData.reduce((s, r) => s + r.changePercent, 0) / withData.length : NaN;

  const loading = fno.isLoading && idx.isLoading;
  const sampleRows = rows.filter((r) => r.hasData && r.sample).length;
  const quoted = rows.filter((r) => r.hasData).length;
  const appSample = useAppSample();
  const anySample = sampleRows > 0;
  // Only tag rows one by one when live and sample quotes are mixed; otherwise the page chip says it.
  const mixed = anySample && sampleRows < quoted;
  const refetchFno = fno.refetch;
  const retry = useCallback(() => {
    void refetchFno();
  }, [refetchFno]);
  const status = statusFrom({ isLoading: loading, isError: fno.isError, hasData: quoted > 0, source: anySample ? "sample" : fno.data?.source, stale: fno.data?.stale, isLive: fno.data?.isLive });

  const addSymbol = useCallback(
    (raw: string) => {
      const res = validateSymbol(raw, universe, list.symbols);
      if (!res.ok) {
        setFeedback({ tone: "error", text: res.message, suggestions: res.suggestions });
        return;
      }
      setState((s) => updateActive(s, (l) => [...l, res.symbol]));
      setInput("");
      setFeedback({ tone: "ok", text: res.renamedFrom ? `${res.renamedFrom} is now ${res.symbol}. Added ${res.symbol}.` : `Added ${res.symbol}.`, suggestions: [] });
    },
    [universe, list.symbols],
  );

  const remove = useCallback((sym: string) => setState((s) => updateActive(s, (l) => l.filter((x) => x !== sym))), []);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    addSymbol(input);
  };

  const datalist = useMemo(() => {
    const q = input.trim().toUpperCase();
    if (!q) return [];
    const out: string[] = [];
    for (const s of universe) {
      if (s.startsWith(q) && !list.symbols.includes(s)) out.push(s);
      if (out.length >= 12) break;
    }
    return out.sort();
  }, [input, universe, list.symbols]);

  const cols = 3 + view.columns.length; // symbol, price, the optional columns, actions
  const sparkFor = (r: Row) => (r.kind === "index" && r.sample ? idx.spark[r.symbol] : undefined);

  return (
    <div className="space-y-3">
      <PageHeader
        variant="compact"
        icon={Star}
        title="Watchlist"
        description={
          <>
            {list.symbols.length} symbol{list.symbols.length === 1 ? "" : "s"} in “{list.name}”. Select a symbol to open its option chain.
          </>
        }
        source={<DataStatus status={status} lastUpdated={fno.data?.asOf} source={sourceName(anySample ? "sample" : fno.data?.source)} reason={anySample ? fno.data?.reason ?? idx.data.reason : fno.data?.reason} />}
        actions={
          <form onSubmit={onSubmit} className="flex w-full flex-wrap items-start gap-2 sm:w-auto" noValidate>
            <div className="relative w-[112px] shrink-0 sm:w-auto">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input aria-label="Filter symbols in this watchlist" placeholder="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} className="w-full pl-7 sm:w-[132px]" />
            </div>
            <div className="min-w-0 flex-1 sm:flex-none">
              <label htmlFor="wl-add" className="sr-only">Add symbol</label>
              <Input
                id="wl-add"
                placeholder="Add symbol, e.g. INFY"
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  if (feedback?.tone === "error") setFeedback(null);
                }}
                className="w-full uppercase placeholder:normal-case sm:w-[168px]"
                list="wl-symbols"
                autoComplete="off"
                aria-invalid={feedback?.tone === "error"}
                aria-describedby="wl-feedback"
              />
              <datalist id="wl-symbols">
                {datalist.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>
            <Button type="submit" variant="outline">
              <Plus className="!size-3.5" aria-hidden="true" /> Add
            </Button>
          </form>
        }
      />

      {saveFailed ? (
        <p role="status" className="flex items-center gap-2 rounded-tile bg-wash-warning px-3 py-1.5 text-body-sm text-warning">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          Could not save to this browser; changes last until you close the tab.
        </p>
      ) : null}

      <div id="wl-feedback" aria-live="polite" className="min-h-0">
        {feedback ? (
          <div className={cn("flex flex-wrap items-center gap-2 rounded-tile px-3 py-1.5 text-body-sm", feedback.tone === "error" ? "bg-wash-loss" : "bg-wash-profit")}>
            <span className={feedback.tone === "error" ? "text-bearish" : "text-bullish"}>{feedback.text}</span>
            {feedback.suggestions.length > 0 ? (
              <>
                <span className="text-muted-foreground">Did you mean</span>
                {feedback.suggestions.map((s) => (
                  <Button key={s} type="button" variant="outline" size="sm" onClick={() => addSymbol(s)}>
                    {s}
                  </Button>
                ))}
              </>
            ) : null}
            <button type="button" onClick={() => setFeedback(null)} className="ml-auto inline-flex h-6 w-6 items-center justify-center rounded-pill text-muted-foreground hover:bg-control-track hover:text-foreground focus-visible:shadow-focus focus-visible:outline-none" aria-label="Dismiss message">
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </div>

      {anySample && list.symbols.length > 0 && !(appSample && !mixed) ? (
        <div role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1 px-0.5 text-body-sm">
          <p className="flex min-w-0 grow basis-[18rem] items-start gap-2 text-muted-foreground">
            <FlaskConical className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
            <span>
              {mixed ? `${sampleRows} of ${quoted} quotes are sample numbers (marked “Sample”)` : "Live quotes are unavailable, so these are sample prices, changes, ranges and OI"}. They are illustrative, not market data.
              {quoted < rows.length ? ` ${rows.length - quoted} symbol${rows.length - quoted === 1 ? " has" : "s have"} no quote.` : ""}
            </span>
          </p>
          <div className="flex flex-wrap items-center gap-1 sm:shrink-0">
            <Button type="button" variant="ghost" size="sm" onClick={retry} disabled={fno.isFetching}>
              <RefreshCw className={cn("!size-3.5", fno.isFetching && "motion-safe:animate-spin")} aria-hidden="true" /> Retry
            </Button>
            <ConnectLiveHelp
              onRecovered={retry}
              trigger={
                <Button type="button" variant="ghost" size="sm" className="shrink-0">
                  <PlugZap className="!size-3.5" aria-hidden="true" /> How to connect live data
                </Button>
              }
            />
          </div>
        </div>
      ) : !loading && quoted === 0 && list.symbols.length > 0 && fno.isError ? (
        <div role="alert" className="flex items-start gap-2 rounded-tile bg-wash-loss px-3 py-2 text-body-sm text-bearish">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Quotes could not be loaded. Retry in a moment.</span>
        </div>
      ) : null}

      <div className="flex items-center gap-1 md:gap-2">
        <div className="min-w-0 flex-1">
          <ListTabs state={state} setState={setState} />
        </div>
        <ViewMenu view={view} onChange={setView} />
      </div>

      {/* Desktop and tablet: table */}
      <Card className="hidden overflow-hidden rounded-[14px] md:block">
        <ScrollRegion label={`Watchlist “${list.name}” table`}>
          <table className={cn("w-full text-body font-num", view.columns.length >= 3 ? "min-w-[860px]" : "min-w-[560px]")}>
            <caption className="sr-only">Watchlist “{list.name}”. Column headers sort the table.</caption>
            <thead className="sticky top-0 z-10 bg-card">
              <tr className="border-b border-border text-colhead text-muted-foreground">
                <SortHead keys={[{ label: "Symbol", k: "symbol" }]} sort={sort} setSort={setSort} align="left" />
                <SortHead keys={[{ label: "LTP", k: "ltp" }, { label: "Chg %", k: "changePercent" }]} sort={sort} setSort={setSort} className="w-[168px]" />
                {show("trend") ? <th scope="col" className="h-11 w-[156px] px-4 py-0 text-left uppercase">Trend</th> : null}
                {show("range") ? <th scope="col" className="h-11 w-[168px] px-4 py-0 text-left uppercase">Day range</th> : null}
                {show("volume") ? <SortHead keys={[{ label: "Volume", k: "volume" }]} sort={sort} setSort={setSort} className="w-[112px]" /> : null}
                {show("oi") ? <SortHead keys={[{ label: "OI", k: "oi" }, { label: "Chg", k: "oiChange" }]} sort={sort} setSort={setSort} className="w-[136px]" /> : null}
                <th scope="col" className="h-11 w-[124px] px-4 py-0 text-right"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {loading
                ? Array.from({ length: 6 }, (_, i) => `wl-skeleton-${i}`).map((id) => (
                    <tr key={id} className="border-b border-border last:border-0">
                      <td colSpan={cols} className="px-4 py-2.5">
                        <Skeleton className="h-9 w-full" />
                      </td>
                    </tr>
                  ))
                : visible.map((r) => (
                    <tr
                      key={r.symbol}
                      className={cn(
                        "group border-b border-border last:border-0 hover:bg-foreground/[0.025] motion-safe:transition-colors motion-safe:duration-500",
                        flash[r.symbol] === "up" && "bg-wash-profit",
                        flash[r.symbol] === "down" && "bg-wash-loss",
                      )}
                    >
                      <th scope="row" className={cn("!px-4 text-left font-sans", compact ? "!py-1" : "!py-2.5")}>
                        <span className="flex flex-wrap items-center gap-1.5">
                          <Link to={chainHref(r.symbol)} className="rounded-sm text-[14px] font-[550] leading-5 hover:underline focus-visible:shadow-focus focus-visible:outline-none">
                            {r.symbol}
                          </Link>
                          <BanBadge symbol={r.symbol} banned={banned} nearBan={nearBan} />
                          {mixed && r.sample ? <SampleTag /> : null}
                        </span>
                        <span className="block text-[12px] font-[450] leading-4 text-muted-foreground">{r.hasData ? r.subtitle || "\u00a0" : "No quote"}</span>
                      </th>
                      <td className={cn("px-4 text-right tabular-nums", cellY)}>
                        {r.hasData ? (
                          <>
                            <span className="block text-[14px] font-[550] leading-5">{n2(r.ltp)}</span>
                            <span className={cn("block text-[12px] font-[500] leading-4", toneText(r.change))}>{changeLine(r)}</span>
                          </>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      {show("trend") ? <td className={cn("px-4", cellY)}>{r.hasData ? <TrendSpark row={r} samplePath={sparkFor(r)} /> : null}</td> : null}
                      {show("range") ? <td className={cn("px-4", cellY)}>{r.hasData && r.high > r.low ? <RangeBar r={r} /> : <span className="text-muted-foreground">—</span>}</td> : null}
                      {show("volume") ? <td className={cn("px-4 text-right tabular-nums", cellY)}>{r.volume > 0 ? formatCompactIN(r.volume) : <span className="text-muted-foreground">—</span>}</td> : null}
                      {show("oi") ? <td className={cn("px-4 text-right tabular-nums", cellY)}>
                        {r.oi > 0 ? (
                          <>
                            <span className="block leading-5">{formatCompactIN(r.oi)}</span>
                            <span className={cn("block text-[12px] font-[500] leading-4", toneText(r.oiChange))}>
                              {r.oiChange ? `${r.oiChange > 0 ? "+" : ""}${formatCompactIN(r.oiChange)}` : "0"}
                            </span>
                          </>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td> : null}
                      <td className={cn("px-4", cellY)}>
                        <RowActions symbol={r.symbol} onChart={() => setChartSymbol(r.symbol)} onRemove={() => remove(r.symbol)} />
                      </td>
                    </tr>
                  ))}
              {!loading && visible.length === 0 ? (
                <tr>
                  <td colSpan={cols} className="px-4 py-6 text-center text-body text-muted-foreground">
                    {filter ? "No symbols match your filter." : "This watchlist is empty. Add a symbol above to start tracking it."}
                  </td>
                </tr>
              ) : null}
            </tbody>
            {!loading && withData.length > 0 ? (
              <tfoot>
                <tr className="border-t border-border text-body-sm">
                  <td colSpan={cols} className="h-11 px-4 py-0 font-sans text-muted-foreground">
                    <span className="flex items-center justify-between gap-4">
                      <span>
                        {visible.length} shown · {withData.length} with quotes
                      </span>
                      <span className="font-num tabular-nums">
                        <span className="text-bullish">{adv} up</span> · <span className="text-bearish">{dec} down</span> · Avg <span className={toneText(avg)}>{formatPct(avg, { signed: true })}</span>
                      </span>
                    </span>
                  </td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        </ScrollRegion>
      </Card>

      {/* Phone: compact two-column list. The whole row opens the option chain. */}
      <div className="space-y-2 md:hidden">
        <div className="flex items-center gap-2">
          <label htmlFor="wl-sort-mobile" className="text-body-sm text-muted-foreground">Sort</label>
          <NativeSelect
            id="wl-sort-mobile"
            value={sort.key ? `${sort.key}:${sort.dir}` : ""}
            onChange={(e) => {
              const [k, dir] = e.target.value.split(":");
              setSort(k ? { key: k as SortKey, dir: dir as SortDir } : { key: null, dir: "desc" });
            }}
          >
            <option value="">My order</option>
            <option value="changePercent:desc">Top gainers</option>
            <option value="changePercent:asc">Top losers</option>
            <option value="symbol:asc">Symbol A–Z</option>
            <option value="volume:desc">Volume</option>
            <option value="oi:desc">Open interest</option>
          </NativeSelect>
        </div>
        {loading ? (
          <Card className="divide-y divide-border overflow-hidden rounded-[14px]">
            {Array.from({ length: 4 }, (_, i) => `wl-card-skeleton-${i}`).map((id) => (
              <div key={id} className="px-4 py-2.5">
                <Skeleton className="h-9 w-full" />
              </div>
            ))}
          </Card>
        ) : visible.length === 0 ? (
          <Card className="rounded-[14px] p-4 text-center text-body text-muted-foreground">{filter ? "No symbols match your filter." : "This watchlist is empty. Add a symbol above."}</Card>
        ) : (
          <Card className="overflow-hidden rounded-[14px]">
            <ul className="divide-y divide-border" aria-label={`Watchlist “${list.name}”`}>
              {visible.map((r) => (
                <li
                  key={r.symbol}
                  className={cn(
                    "relative flex items-center gap-2 pl-4 pr-1.5 active:bg-foreground/[0.04] motion-safe:transition-colors motion-safe:duration-500",
                    compact ? "min-h-12 py-1" : "min-h-14 py-2",
                    flash[r.symbol] === "up" && "bg-wash-profit",
                    flash[r.symbol] === "down" && "bg-wash-loss",
                  )}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-1.5">
                        {/* The link's ::after covers the row, so a tap anywhere opens the chain. */}
                        <Link to={chainHref(r.symbol)} className="truncate rounded-sm text-[15px] font-[550] leading-5 after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:rounded-[14px] focus-visible:after:shadow-focus">
                          {r.symbol}
                        </Link>
                        <BanBadge symbol={r.symbol} banned={banned} nearBan={nearBan} />
                        {mixed && r.sample ? <SampleTag /> : null}
                      </div>
                      <p className="truncate text-[12px] leading-4 text-muted-foreground">{r.hasData ? r.subtitle || "\u00a0" : "No quote"}</p>
                    </div>
                    {r.hasData ? (
                      <span className="contents max-[359px]:hidden">
                        <TrendSpark row={r} samplePath={sparkFor(r)} width={56} height={24} showLabel={false} />
                      </span>
                    ) : null}
                  </div>
                  <div className="w-[112px] shrink-0 text-right font-num tabular-nums max-[359px]:w-auto max-[359px]:max-w-[112px]">
                    {r.hasData ? (
                      <>
                        <p className="text-[15px] font-[550] leading-5">{n2(r.ltp)}</p>
                        <p className={cn("text-[12px] font-[500] leading-4", toneText(r.change))}>{changeLine(r)}</p>
                      </>
                    ) : (
                      <p className="text-muted-foreground">—</p>
                    )}
                  </div>
                  <RowMenu symbol={r.symbol} onChart={() => setChartSymbol(r.symbol)} onRemove={() => remove(r.symbol)} />
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>

      <p className="text-body-sm text-muted-foreground">
        Volume and OI are in shares. Ban and near-ban flags (MWPL 80% or more) come from NSE{ban.source === "unavailable" ? " and are unavailable right now" : ""}. Data for education and research. Not investment advice.
      </p>

      {chartSymbol ? (
        <Suspense fallback={null}>
          <StockChart symbol={chartSymbol} asSheet open={!!chartSymbol} onOpenChange={(open) => { if (!open) setChartSymbol(null); }} />
        </Suspense>
      ) : null}
    </div>
  );
}

function ListTabs({ state, setState }: { state: WatchlistState; setState: (fn: (s: WatchlistState) => WatchlistState) => void }) {
  const [newName, setNewName] = useState("");
  const [newOpen, setNewOpen] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");
  const list = activeList(state);

  const tabsRef = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const i = state.lists.findIndex((l) => l.id === state.activeId);
    const j = (i + (e.key === "ArrowRight" ? 1 : -1) + state.lists.length) % state.lists.length;
    const id = state.lists[j].id;
    setState((s) => ({ ...s, activeId: id }));
    requestAnimationFrame(() => tabsRef.current?.querySelector<HTMLButtonElement>(`[data-list-id="${id}"]`)?.focus());
    e.preventDefault();
  };

  let renameForm: ReactNode = null;
  if (renaming) {
    renameForm = (
      <form
        className="flex items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          setState((s) => renameList(s, renaming, renameText));
          setRenaming(null);
        }}
      >
        <label htmlFor="wl-rename" className="sr-only">New name</label>
        <Input id="wl-rename" autoFocus value={renameText} onChange={(e) => setRenameText(e.target.value)} maxLength={40} className="w-[160px]" onKeyDown={(e) => e.key === "Escape" && setRenaming(null)} />
        <Button type="submit">Save</Button>
        <Button type="button" variant="ghost" onClick={() => setRenaming(null)}>Cancel</Button>
      </form>
    );
  }

  return (
    <div className="flex items-center gap-1 sm:flex-wrap sm:gap-2">
      <div ref={tabsRef} role="tablist" aria-label="Watchlists" className="flex h-9 min-w-0 max-w-full gap-px overflow-x-auto rounded-pill bg-segment-track p-[3px] scrollbar-hide [@media(pointer:coarse)]:h-11" onKeyDown={onKeyDown}>
        {state.lists.map((l) => {
          const selected = l.id === state.activeId;
          return (
            <button
              key={l.id}
              type="button"
              role="tab"
              data-list-id={l.id}
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => setState((s) => ({ ...s, activeId: l.id }))}
              className={cn(
                "inline-flex h-full shrink-0 items-center gap-1.5 rounded-segment px-3 text-body font-medium transition-[background-color,color,box-shadow] duration-base ease-spring focus-visible:shadow-focus focus-visible:outline-none",
                selected ? "bg-primary text-primary-foreground shadow-segment" : "text-foreground/80 hover:text-foreground",
              )}
            >
              {l.name}
              <span className="font-num text-micro tabular-nums text-muted-foreground">{l.symbols.length}</span>
            </button>
          );
        })}
      </div>

      {renameForm}

      {!renaming ? (
        <>
          <Popover open={newOpen} onOpenChange={setNewOpen}>
            <PopoverTrigger asChild>
              <Button type="button" variant="ghost" disabled={state.lists.length >= MAX_LISTS} title={state.lists.length >= MAX_LISTS ? `Up to ${MAX_LISTS} watchlists` : undefined}>
                <Plus className="!size-3.5" aria-hidden="true" /> <span className="max-sm:sr-only">New list</span>
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-[260px] p-3">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setState((s) => createList(s, newName));
                  setNewName("");
                  setNewOpen(false);
                }}
                className="space-y-2"
              >
                <label htmlFor="wl-new" className="text-label text-muted-foreground">List name</label>
                <Input id="wl-new" autoFocus value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Banks" maxLength={40} />
                <div className="flex justify-end">
                  <Button type="submit">Create</Button>
                </div>
              </form>
            </PopoverContent>
          </Popover>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="icon" aria-label={`Actions for ${list.name}`}>
                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem
                onSelect={() => {
                  setRenameText(list.name);
                  setRenaming(list.id);
                }}
              >
                <Pencil className="mr-2 h-3.5 w-3.5" aria-hidden="true" /> Rename
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setState((s) => updateActive(s, (l) => [...l].sort()))}>
                <ArrowUpDown className="mr-2 h-3.5 w-3.5" aria-hidden="true" /> Sort list A–Z
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={state.lists.length <= 1}
                className="text-destructive focus:text-destructive"
                onSelect={() => {
                  if (window.confirm(`Delete the watchlist “${list.name}”? This cannot be undone.`)) setState((s) => deleteList(s, list.id));
                }}
              >
                <Trash2 className="mr-2 h-3.5 w-3.5" aria-hidden="true" /> Delete list
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      ) : null}
    </div>
  );
}
