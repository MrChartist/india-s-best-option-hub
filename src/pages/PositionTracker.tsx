/**
 * Position Tracker: manually tracked option positions, repriced live.
 *
 * CMP follows the live option-chain LTP (unless overridden), IV is solved from the CMP with Black-76,
 * Greeks are shown in rupees, delta is beta-weighted into NIFTY lots, P&L is net of round-trip charges,
 * and a scenario grid / payoff chart / management hints sit on top of the same repricing.
 * The Paper account switch runs the same analytics on the paper-trading account's open positions
 * (read-only here; trade them in Paper Trading or 1Cliq). It is the one place paper P&L is shown here:
 * the Tracked view holds only manual, imported and Strategy Builder positions. Tracked rows (for
 * example old untagged 1Cliq paper fills) can be moved into the paper account, per row or in bulk.
 * The Broker (Dhan) account shows the open option positions read from Dhan (useBrokerPortfolio):
 * read-only, never written to positionStore, every figure labelled "Broker · as of hh:mm:ss".
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { BookOpenCheck, Briefcase, CalendarClock, FlaskConical, Landmark, Layers, Plus, Trash2, Wallet, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { PageHeader } from "@/components/PageHeader";
import { Disclosure, SectionRegion, SectionToggle } from "@/components/ui/section-toggle";
import { paperPositionsAsTracked } from "@/components/positions/paperAccount";
import { AddPositionForm } from "@/components/positions/AddPositionForm";
import { BrokerEmptyState, BrokerFundsStrip, BrokerPositionCards, BrokerSkippedNote, BrokerStatusNote } from "@/components/positions/BrokerAccount";
import { ChainFeed } from "@/components/positions/ChainFeed";
import { ImportExport } from "@/components/positions/ImportExport";
import { ManagementHints } from "@/components/positions/ManagementHints";
import { MoveToPaperDialog } from "@/components/positions/MoveToPaperDialog";
import { moveToPaper, undoMoveToPaper } from "@/components/positions/moveToPaper";
import { PortfolioPayoff } from "@/components/positions/PortfolioPayoff";
import { PortfolioTiles, UnderlyingGreeksTable } from "@/components/positions/PortfolioGreeks";
import { ClosedPositionsTable, PositionsTable, type PositionRow } from "@/components/positions/PositionsTable";
import { ScenarioGrid } from "@/components/positions/ScenarioGrid";
import { SettleDialog } from "@/components/positions/SettleDialog";
import { MoreActions } from "@/components/portfolio/MoreActions";
import { StartHere } from "@/components/portfolio/StartHere";
import { EduNote, EmptyState, Panel } from "@/components/positions/ui";
import { feedKey, feedSourceToQuote, isRealFeed, spotsFromFeeds, useChainFeeds, type QuoteSource } from "@/components/positions/helpers";
import { livePosition, managementHints, quoteFromChain, summarisePortfolio, type PositionLive } from "@/components/positions/analytics";
import { useBetas } from "@/components/positions/useBetas";
import { useOneCliqMigration } from "@/features/one-cliq/hooks/useOneCliqMigration";
import { useBrokerPortfolio } from "@/hooks/useBrokerPortfolio";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useNow } from "@/hooks/useNow";
import { brokerAsOfLabel } from "@/lib/brokerPortfolio";
import { formatINR, formatTimeIST, getExpiries, getLotSize, getMarketParams } from "@/lib/options";
import { PAPER_KEY, loadPaper } from "@/lib/paperTrading";
import {
  applyPositionUpdate,
  clearClosedPositions,
  closePosition as storeClose,
  getClosedPositions,
  getPositions,
  isExpired,
  positionExpiryIso,
  savePositions,
  settleExpired,
  type ClosedPosition,
  type TrackedPosition,
} from "@/lib/positionStore";

/** localStorage keys positionStore writes (kept in sync with src/lib/positionStore.ts). */
const POSITIONS_STORAGE_KEYS = new Set(["optionsdesk_positions", "optionsdesk_closed_positions"]);

type Account = "manual" | "paper" | "broker";
const TILE_SKELETONS = ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8"];
const ACCOUNT_KEY = "mc_positions_account";

function readAccount(param: string | null): Account {
  if (param === "paper" || param === "manual" || param === "broker") return param;
  try {
    const saved = localStorage.getItem(ACCOUNT_KEY);
    return saved === "paper" || saved === "broker" ? saved : "manual";
  } catch {
    return "manual";
  }
}

export default function PositionTracker() {
  useDocumentTitle("Positions");
  const [params] = useSearchParams();
  // Move 1Cliq paper rows an older build left in the Tracked store into the paper account, once.
  useOneCliqMigration();
  const [account, setAccountRaw] = useState<Account>(() => readAccount(params.get("account")));
  const isPaper = account === "paper";
  const isBroker = account === "broker";
  /** Paper and broker rows are read-only here: no add, edit, close, delete, settle or move. */
  const readOnlyAccount = isPaper || isBroker;
  // Read Dhan only while the broker account is open; its rows stay out of positionStore.
  const broker = useBrokerPortfolio({ trades: false, enabled: isBroker });
  const setAccount = (a: Account) => {
    setAccountRaw(a);
    try {
      localStorage.setItem(ACCOUNT_KEY, a);
    } catch {
      /* per-viewer convenience only */
    }
  };
  const [manualPositions, setPositions] = useState<TrackedPosition[]>(() => getPositions());
  const [paperPositions, setPaperPositions] = useState<TrackedPosition[]>(() => paperPositionsAsTracked(loadPaper()?.positions));
  const [paperRealised, setPaperRealised] = useState(0);
  const brokerRows: TrackedPosition[] = broker.tracker.rows;
  const positions = isBroker ? brokerRows : isPaper ? paperPositions : manualPositions;
  const [closed, setClosed] = useState<ClosedPosition[]>(() => getClosedPositions());

  // Re-read the paper account when switching to it and whenever another tab saves it.
  useEffect(() => {
    if (!isPaper) return;
    const reload = () => {
      const paper = loadPaper();
      setPaperPositions(paperPositionsAsTracked(paper?.positions));
      setPaperRealised((paper?.trades ?? []).reduce((a, t) => a + t.realisedNet, 0));
    };
    reload();
    const onStorage = (e: StorageEvent) => e.key === PAPER_KEY && reload();
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [isPaper]);
  // Re-read manual positions whenever another tab (or a flow outside this page) saves the store, so
  // the next persist() does not overwrite those changes with this tab's stale copy.
  useEffect(() => {
    const reload = () => {
      setPositions(getPositions());
      setClosed(getClosedPositions());
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || POSITIONS_STORAGE_KEYS.has(e.key)) reload();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") reload();
    };
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [moveIds, setMoveIds] = useState<string[] | null>(null);
  // Drop selected ids that are no longer in Tracked (closed, deleted, moved, or removed in another tab).
  useEffect(() => {
    setSelected((cur) => {
      if (cur.size === 0) return cur;
      const ids = new Set(manualPositions.map((p) => p.id));
      const next = new Set([...cur].filter((id) => ids.has(id)));
      return next.size === cur.size ? cur : next;
    });
  }, [manualPositions]);
  const [showAdd, setShowAdd] = useState(false);
  const [settleOpen, setSettleOpen] = useState(false);
  const [tab, setTab] = useState("positions");
  const [feeds, report] = useChainFeeds();
  const now = useNow(30_000);
  const r = getMarketParams().r;

  const persist = useCallback((next: TrackedPosition[]) => {
    setPositions(next);
    if (!savePositions(next)) toast.error("Could not save positions", { description: "Browser storage is full or blocked. Changes last until you close this tab." });
  }, []);

  // ── Feeds: one live chain per (symbol, expiry), plus NIFTY for beta weighting ──
  // Rolls to the next weekly once the current one passes 15:30 IST (`now` ticks on the shared,
  // boundary-aligned clock); the memo returns a string, so dependents only change on a rollover.
  const niftyExpiry = useMemo(() => getExpiries("NIFTY", now, 1)[0]?.date ?? "", [now]);
  const pairs = useMemo(() => {
    const set = new Map<string, { symbol: string; expiry: string }>();
    for (const p of positions) {
      const e = positionExpiryIso(p);
      set.set(feedKey(p.symbol, e), { symbol: p.symbol, expiry: e });
    }
    if (positions.length && ![...set.values()].some((x) => x.symbol === "NIFTY")) set.set(feedKey("NIFTY", niftyExpiry), { symbol: "NIFTY", expiry: niftyExpiry });
    return [...set.values()];
  }, [positions, niftyExpiry]);

  // Auto-update CMP from the live chain LTP (never from generated sample data, never over a manual price).
  // Broker rows keep Dhan's own price: they are read-only and never repriced or saved here.
  useEffect(() => {
    if (isBroker) return;
    let changed = false;
    const next = positions.map((p) => {
      if (p.cmpManual) return p;
      const f = feeds[feedKey(p.symbol, positionExpiryIso(p))];
      if (!isRealFeed(f) || !f.expiryMatch) return p;
      const q = quoteFromChain(f.chain, p.strike, p.type);
      if (!q || !(q.ltp > 0) || Math.abs(q.ltp - p.currentPrice) < 0.001) return p;
      changed = true;
      return applyPositionUpdate(p, { currentPrice: q.ltp });
    });
    if (changed) {
      if (isPaper) setPaperPositions(next);
      else persist(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to new feed data only
  }, [feeds, isPaper, isBroker]);

  const spotInfo = useMemo(() => spotsFromFeeds(feeds), [feeds]);
  const spots = useMemo(() => Object.fromEntries(Object.entries(spotInfo).map(([s, v]) => [s, v.spot])), [spotInfo]);
  const spotSources = useMemo(() => Object.fromEntries(Object.entries(spotInfo).map(([s, v]) => [s, { source: feedSourceToQuote(v.source, v.isLive), asOf: v.asOf }])), [spotInfo]);
  const sampleSpots = Object.entries(spotInfo).filter(([, v]) => v.source === "sample").map(([s]) => s);

  const live = useMemo(() => {
    const out: Record<string, PositionLive> = {};
    for (const p of positions) {
      const f = feeds[feedKey(p.symbol, positionExpiryIso(p))];
      const q = f?.expiryMatch ? quoteFromChain(f.chain, p.strike, p.type) : null;
      out[p.id] = livePosition(p, { spot: spots[p.symbol] ?? NaN, now, r, chainIvPct: q?.iv });
    }
    return out;
  }, [positions, feeds, spots, now, r]);

  const rows: PositionRow[] = useMemo(
    () =>
      positions.map((p) => {
        const f = feeds[feedKey(p.symbol, positionExpiryIso(p))];
        if (isBroker) return { p, live: live[p.id], quoteSource: "broker" as QuoteSource, quoteAsOf: broker.positions?.asOf };
        let source: QuoteSource = "entry";
        if (p.cmpManual) source = "manual";
        else if (isRealFeed(f) && f.expiryMatch && quoteFromChain(f.chain, p.strike, p.type)?.ltp) source = feedSourceToQuote(f.source, f.isLive);
        else if (Math.abs(p.currentPrice - p.entryPrice) > 1e-9) source = "delayed";
        return { p, live: live[p.id], quoteSource: source, quoteAsOf: source === "live" || source === "delayed" ? f?.asOf : undefined };
      }),
    [positions, feeds, live, isBroker, broker.positions?.asOf],
  );

  const symbols = useMemo(() => Array.from(new Set(positions.map((p) => p.symbol))), [positions]);
  const betaInfo = useBetas(symbols);
  const betas = useMemo(() => Object.fromEntries(Object.entries(betaInfo).map(([s, b]) => [s, b.beta])), [betaInfo]);
  const niftyLot = getLotSize("NIFTY", niftyExpiry) ?? 65;
  const summary = useMemo(() => summarisePortfolio(positions, live, { spots, betas, niftySpot: spots.NIFTY ?? NaN, niftyLot, now }), [positions, live, spots, betas, niftyLot, now]);
  const chains = useMemo(() => Object.fromEntries(Object.values(feeds).map((f) => [f.key, f.chain])), [feeds]);
  const hints = useMemo(() => managementHints({ positions, live, summary, chains, now, r, formatINR: (v) => formatINR(v, { decimals: 0 }) }), [positions, live, summary, chains, now, r]);
  const urgentHints = hints.filter((h) => h.severity === "warning" || h.severity === "danger").length;
  const manualClosedNet = useMemo(() => closed.reduce((a, c) => a + (c.netPnl ?? c.realizedPnl), 0), [closed]);
  // Dhan's realised P&L on today's positions; NaN (shown "—") when it reports none.
  const brokerRealised = useMemo(() => {
    const vals = (broker.positions?.data ?? []).map((x) => x.realisedPnl).filter((v): v is number => v !== null);
    return vals.length ? vals.reduce((a, v) => a + v, 0) : NaN;
  }, [broker.positions]);
  const closedNet = isBroker ? brokerRealised : isPaper ? paperRealised : manualClosedNet;
  useEffect(() => {
    if (readOnlyAccount && tab === "closed") setTab("positions");
  }, [readOnlyAccount, tab]);
  const expired = useMemo(() => positions.filter((p) => isExpired(p, now)), [positions, now]);
  const loadingFeeds = pairs.some((x) => !feeds[feedKey(x.symbol, x.expiry)] || feeds[feedKey(x.symbol, x.expiry)].loading);
  const latestAsOf = Math.max(0, ...Object.values(feeds).map((f) => f.asOf || 0));

  // ── Actions ──
  const addPosition = (p: TrackedPosition) => {
    persist([...positions, p]);
    setShowAdd(false);
    toast.success(`Added ${p.action} ${p.symbol} ${p.strike} ${p.type}`);
  };
  const setCmp = (id: string, price: number) => persist(positions.map((p) => (p.id === id ? applyPositionUpdate(p, { currentPrice: price, cmpManual: true }) : p)));
  const resetCmp = (id: string) => persist(positions.map((p) => (p.id === id ? applyPositionUpdate(p, { cmpManual: false }) : p)));
  const editLots = (id: string, lots: number) => persist(positions.map((p) => (p.id === id ? applyPositionUpdate(p, { lots }) : p)));
  const removeOne = (id: string) => {
    const gone = positions.find((p) => p.id === id);
    persist(positions.filter((p) => p.id !== id));
    if (gone)
      toast("Position deleted", {
        description: `${gone.symbol} ${gone.strike} ${gone.type} removed without recording a trade.`,
        action: { label: "Undo", onClick: () => persist([...getPositions(), gone]) },
      });
  };
  const closeOne = (id: string, price: number) => {
    savePositions(positions);
    const res = storeClose(id, price);
    setPositions(res.active);
    setClosed(res.closed);
    const c = res.closed[res.closed.length - 1];
    if (c) toast.success("Position closed", { description: `Net ${formatINR(c.netPnl ?? c.realizedPnl, { decimals: 0 })} after ${formatINR(c.charges ?? 0, { decimals: 0 })} charges.` });
  };
  const settle = (s: Record<string, number>) => {
    savePositions(positions);
    const res = settleExpired(now, s);
    setPositions(res.active);
    setClosed(res.closed);
    setSettleOpen(false);
    toast.success(`Settled ${res.settled.length} position${res.settled.length === 1 ? "" : "s"} at expiry`);
  };
  const selectRows = (ids: string[], on: boolean) =>
    setSelected((cur) => {
      const next = new Set(cur);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  const moveRows = useMemo(() => (moveIds ? manualPositions.filter((p) => moveIds.includes(p.id)) : []), [moveIds, manualPositions]);
  const confirmMove = () => {
    const res = moveToPaper(moveRows, new Date());
    setMoveIds(null);
    setPositions(getPositions());
    const stayed = res.blocked.length ? `${res.blocked.length} position${res.blocked.length === 1 ? "" : "s"} stayed in Tracked (no valid expiry or lot size).` : "";
    if (!res.ok) {
      toast.error("Positions not moved", { description: [res.reason, stayed].filter(Boolean).join(" ") });
      return;
    }
    const n = res.moved.length;
    toast.success(`Moved ${n} position${n === 1 ? "" : "s"} to your paper account`, {
      description: ["Booked at entry price, with charges. See them under Paper.", stayed].filter(Boolean).join(" "),
      duration: 10_000,
      action: {
        label: "Undo",
        onClick: () => {
          const u = undoMoveToPaper(res.undo);
          setPositions(getPositions());
          if (u.ok) toast(`Restored ${u.restored} position${u.restored === 1 ? "" : "s"} to Tracked`);
          else toast.error("Could not undo the move", { description: u.reason });
        },
      },
    });
  };
  const clearAll = () => {
    persist([]);
    toast("All open positions cleared");
  };

  const hasPositions = positions.length > 0;

  return (
    <div className="w-full space-y-4 px-1.5 py-1 sm:px-0">
      {pairs.map((x) => (
        <ChainFeed key={feedKey(x.symbol, x.expiry)} symbol={x.symbol} expiry={x.expiry} onUpdate={report} />
      ))}

      <PageHeader
        variant="compact"
        icon={Briefcase}
        title="Positions"
        description="Track your option positions with live repricing: Greeks in rupees, NIFTY-equivalent delta, P&L after charges, what-if scenarios and plain management hints."
        source={
          <>
            {isBroker ? (
              broker.status === "ok" ? (
                <span className="font-num tabular-nums text-muted-foreground">{brokerAsOfLabel(broker.positions?.asOf)}</span>
              ) : broker.status === "loading" ? null : (
                <Badge variant="neutral">{broker.status === "no-credentials" ? "Broker not connected" : broker.status === "reads-off" ? "Account reads off" : "Broker unavailable"}</Badge>
              )
            ) : sampleSpots.length || positions.some((p) => p.source === "sample") ? (
              <Badge variant="warning">
                <FlaskConical aria-hidden="true" /> Sample data
              </Badge>
            ) : latestAsOf > 0 ? (
              <span className="font-num tabular-nums text-muted-foreground">Quotes {formatTimeIST(latestAsOf)}</span>
            ) : (
              // Nothing priced yet: say so, rather than leave the page without a data tag.
              <Badge variant="neutral">{hasPositions ? "Waiting for quotes" : "No quotes needed yet"}</Badge>
            )}
          </>
        }
        actions={
          <>
            {readOnlyAccount ? <MoreActions actions={[{ icon: BookOpenCheck, label: "Journal", to: isPaper ? "/journal?source=paper" : "/journal" }]} /> : null}
            {isBroker ? (
              <Button asChild variant="outline" size="sm">
                <Link to="/one-cliq">Trade in 1Cliq</Link>
              </Button>
            ) : isPaper ? (
              <Button asChild size="sm">
                <Link to="/paper-trading">
                  <Wallet aria-hidden="true" /> Trade in paper trading
                </Link>
              </Button>
            ) : (
              <>
                <ImportExport
                  extra={[{ icon: BookOpenCheck, label: "Journal", to: "/journal" }]}
                  disabled={!hasPositions && closed.length === 0}
                  onImported={(res) => {
                    setPositions(res.active);
                    setClosed(res.closed);
                  }}
                />
                <Button size="sm" onClick={() => setShowAdd((s) => !s)} aria-expanded={showAdd}>
                  <Plus aria-hidden="true" /> Add position
                </Button>
              </>
            )}
          </>
        }
      />

            <ToggleGroup type="single" value={account} onValueChange={(v) => v && setAccount(v as Account)} aria-label="Account" size="sm" className="max-sm:grid max-sm:w-full max-sm:grid-cols-3">
              <ToggleGroupItem value="manual" aria-label="My tracked positions">
                <Briefcase aria-hidden="true" /> Tracked
              </ToggleGroupItem>
              <ToggleGroupItem value="paper" aria-label="Paper trading account">
                <Wallet aria-hidden="true" /> Paper
              </ToggleGroupItem>
              <ToggleGroupItem value="broker" aria-label="Broker account (Dhan), read-only">
                <Landmark aria-hidden="true" /> Broker<span className="hidden sm:inline">&nbsp;(Dhan)</span>
              </ToggleGroupItem>
            </ToggleGroup>

      {isPaper ? (
        <div role="status" className="flex items-start gap-2 rounded-tile border border-info/30 bg-wash-info px-3 py-2 text-body-sm text-foreground">
          <Wallet className="mt-0.5 h-4 w-4 shrink-0 text-info" aria-hidden="true" />
          <span>
            Showing your paper-trading account ({positions.length} open position{positions.length === 1 ? "" : "s"}), including 1Cliq paper fills. These are simulated trades, read-only here; exits, stops and targets live in{" "}
            <Link to="/paper-trading" className="font-semibold text-primary-ink underline-offset-4 hover:underline">Paper trading</Link>.
          </span>
        </div>
      ) : null}

      {isBroker && (broker.status === "ok" || (broker.status === "error" && broker.positions)) ? (
        <>
          <BrokerStatusNote asOf={broker.positions?.asOf} count={positions.length} onRefresh={broker.refresh} />
          <BrokerFundsStrip funds={broker.funds} />
          <BrokerSkippedNote skipped={broker.tracker.skipped} />
        </>
      ) : null}

      {showAdd && !readOnlyAccount ? (
        <Panel title="New position" subtitle="Lot size and expiries follow the NSE/BSE contract calendar. Prices are per unit.">
          <AddPositionForm onAdd={addPosition} onCancel={() => setShowAdd(false)} />
        </Panel>
      ) : null}

      {sampleSpots.length ? (
        <div role="status" className="flex items-start gap-2 rounded-tile border border-warning/30 bg-wash-warning/60 px-3 py-2 text-body-sm text-warning">
          <FlaskConical className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            No live quotes for {sampleSpots.join(", ")}. Spots come from sample data, so Greeks, scenarios and margin are illustrative only. CMPs are not overwritten; set them by hand.
          </span>
        </div>
      ) : null}

      {expired.length && !readOnlyAccount ? (
        <div role="status" className="flex flex-col gap-2 rounded-tile border border-separator bg-card px-3 py-2.5 shadow-card sm:flex-row sm:items-center sm:justify-between">
          <span className="flex items-center gap-2 text-body-sm">
            <CalendarClock className="h-4 w-4 text-warning" aria-hidden="true" />
            {expired.length} position{expired.length === 1 ? " has" : "s have"} passed expiry (15:30 IST).
          </span>
          <Button size="sm" variant="outline" onClick={() => setSettleOpen(true)}>
            Settle expired
          </Button>
        </div>
      ) : null}

      {!hasPositions && isBroker ? (
        <BrokerEmptyState status={broker.status} error={broker.error} onRefresh={broker.refresh} />
      ) : !hasPositions && isPaper ? (
        <EmptyState icon={<Wallet className="h-8 w-8" aria-hidden="true" />} title="No open paper positions">
          <p>Place a trade in paper trading or 1Cliq (paper mode) and its Greeks, scenarios, payoff and hints appear here.</p>
          <Button asChild size="sm" className="mt-3">
            <Link to="/paper-trading">Open paper trading</Link>
          </Button>
        </EmptyState>
      ) : !hasPositions && showAdd && !readOnlyAccount ? null : !hasPositions ? (
        <StartHere
          icon={Briefcase}
          tone="pink"
          title="No open positions"
          actions={[
            { icon: Plus, tone: "blue", title: "Add your first position", text: "Type in a trade you already hold", onClick: () => setShowAdd(true) },
            { icon: Layers, tone: "orange", title: "Build a strategy", text: "Plan the legs, then send them here", to: "/strategy-builder" },
            { icon: Wallet, tone: "green", title: "Practise with paper money", text: "Live prices, no real orders", to: "/paper-trading" },
            { icon: Landmark, tone: "purple", title: "See your broker account", text: "Read-only positions from Dhan", onClick: () => setAccount("broker") },
          ]}
        >
          Follow your trades with live prices, Greeks, what-if scenarios and P&L after charges.
        </StartHere>
      ) : (
        <>
          <SectionRegion section="positions-stats" label="Portfolio summary" defaultOpen>
            {loadingFeeds && Object.keys(feeds).length === 0 ? (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
                {TILE_SKELETONS.map((k) => (
                  <Skeleton key={k} className="h-[76px] rounded-tile" />
                ))}
              </div>
            ) : (
              <PortfolioTiles summary={summary} closedNet={closedNet} realisedSub={isBroker ? brokerAsOfLabel(broker.positions?.asOf) : undefined} />
            )}
          </SectionRegion>

          <Disclosure
            section="positions-hints"
            defaultOpen={urgentHints > 0}
            summary={
              <>
                Management hints{hints.length ? ` (${hints.length})` : ""}
                {urgentHints > 0 ? <span className="font-semibold text-warning">· {urgentHints} need{urgentHints === 1 ? "s" : ""} attention</span> : null}
              </>
            }
          >
            <Panel title="Management hints" subtitle="Rules of thumb, not instructions. Always weigh them against your plan.">
              <ManagementHints hints={hints} />
            </Panel>
          </Disclosure>

          <Tabs value={tab} onValueChange={setTab} className="space-y-3">
            <div className="flex min-w-0 items-center gap-2">
              <div className="-mx-1 min-w-0 flex-1 overflow-x-auto px-1">
                <TabsList>
                  <TabsTrigger value="positions">Open ({positions.length})</TabsTrigger>
                  <TabsTrigger value="greeks">Greeks by underlying</TabsTrigger>
                  <TabsTrigger value="scenarios">Scenarios</TabsTrigger>
                  <TabsTrigger value="payoff">Payoff</TabsTrigger>
                  {!readOnlyAccount ? <TabsTrigger value="closed">Closed ({closed.length})</TabsTrigger> : null}
                </TabsList>
              </div>
              <SectionToggle section="positions-stats" defaultOpen />
            </div>

            <TabsContent value="positions" className="mt-0">
              <Panel
                title="Open positions"
                subtitle={
                  isBroker
                    ? `Read-only from Dhan. ${brokerAsOfLabel(broker.positions?.asOf)}. Net P&L deducts estimated entry and exit charges.`
                    : isPaper
                      ? "Paper account, marked to the live chain. Net P&L deducts entry and exit charges."
                      : "Net P&L is after entry and exit charges. You can change the price or lots."
                }
                bodyClassName="p-0"
                actions={
                  readOnlyAccount ? null : (
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-bearish">
                        <Trash2 aria-hidden="true" /> Clear all
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Clear all open positions?</AlertDialogTitle>
                        <AlertDialogDescription>This deletes {positions.length} open positions without recording any trades. Export first if you want a copy.</AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction className={buttonVariants({ variant: "destructive" })} onClick={clearAll}>Clear all</AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                  )
                }
              >
                {!readOnlyAccount && selected.size > 0 ? (
                  <div role="region" aria-label="Bulk actions" className="flex flex-wrap items-center gap-2 border-b border-separator bg-surface/60 px-3 py-2">
                    <span className="text-body-sm font-semibold">{selected.size} selected</span>
                    <Button size="sm" className="h-11 sm:h-8" onClick={() => setMoveIds([...selected])}>
                      <Wallet aria-hidden="true" /> Move to paper account
                    </Button>
                    <Button size="sm" variant="ghost" className="h-11 sm:h-8" onClick={() => setSelected(new Set())}>
                      <X aria-hidden="true" /> Clear selection
                    </Button>
                  </div>
                ) : null}
                {isBroker ? (
                  <div className="sm:hidden">
                    <BrokerPositionCards rows={rows} />
                  </div>
                ) : null}
                <div className={isBroker ? "hidden sm:block" : undefined}>
                  <PositionsTable
                    rows={rows}
                    readOnly={readOnlyAccount}
                    onSetCmp={setCmp}
                    onResetCmp={resetCmp}
                    onClose={closeOne}
                    onRemove={removeOne}
                    onEditLots={editLots}
                    selected={readOnlyAccount ? undefined : selected}
                    onSelect={readOnlyAccount ? undefined : selectRows}
                    onMoveToPaper={readOnlyAccount ? undefined : setMoveIds}
                  />
                </div>
              </Panel>
            </TabsContent>

            <TabsContent value="greeks" className="mt-0">
              <Panel title="Greeks by underlying" subtitle="Delta in lots of each underlying and in NIFTY lots after beta weighting. Hedge = futures lots to flatten delta." bodyClassName="p-0">
                <UnderlyingGreeksTable summary={summary} betas={betaInfo} spotSources={spotSources} />
              </Panel>
            </TabsContent>

            <TabsContent value="scenarios" className="mt-0">
              <Panel title="Scenario grid" subtitle="Spot ±1/2/3% against IV ±5 points, every leg repriced with Black-76.">
                <ScenarioGrid positions={positions} live={live} spots={spots} r={r} now={now} />
              </Panel>
            </TabsContent>

            <TabsContent value="payoff" className="mt-0">
              <Panel title="Combined payoff" subtitle="T+0 uses each leg's live IV. The expiry line is the payoff at the nearest expiry.">
                <PortfolioPayoff positions={positions} live={live} spots={spots} r={r} now={now} />
              </Panel>
            </TabsContent>

            <TabsContent value="closed" className="mt-0">
              <Panel
                title="Closed positions"
                subtitle="Realised P&L after entry and exit charges (and STT on exercise for settled ITM longs)."
                bodyClassName="p-0"
                actions={
                  closed.length ? (
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-bearish">
                          <Trash2 aria-hidden="true" /> Clear history
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Clear closed history?</AlertDialogTitle>
                          <AlertDialogDescription>This removes {closed.length} closed records from this browser.</AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Cancel</AlertDialogCancel>
                          <AlertDialogAction
                            className={buttonVariants({ variant: "destructive" })}
                            onClick={() => {
                              clearClosedPositions();
                              setClosed([]);
                            }}
                          >
                            Clear history
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  ) : null
                }
              >
                {closed.length ? <ClosedPositionsTable closed={closed} /> : <div className="p-4"><EmptyState title="No closed positions yet">Close or settle a position and it is recorded here with its charges.</EmptyState></div>}
              </Panel>
            </TabsContent>
          </Tabs>
        </>
      )}

      {closed.length && !hasPositions && !readOnlyAccount ? (
        <Panel title="Closed positions" bodyClassName="p-0">
          <ClosedPositionsTable closed={closed} />
        </Panel>
      ) : null}

      <MoveToPaperDialog rows={moveRows} open={moveIds !== null && !readOnlyAccount} onOpenChange={(o) => !o && setMoveIds(null)} onConfirm={confirmMove} spots={spots} />

      <SettleDialog open={settleOpen} onOpenChange={setSettleOpen} expired={expired} suggestedSpots={spots} now={now} onConfirm={settle} />

      <EduNote>Greeks use Black-76 on the forward with IV solved from the CMP. Margin is an estimate; your broker's figure will differ.</EduNote>
    </div>
  );
}
