/**
 * Open paper positions with MTM, their live exit state ("Trail 10 pts · SL 142.50 ↑"), an Edit exits
 * popover and quick actions (Exit 50%, Exit all, Move SL to cost), plus the closed-trade log.
 */
import { useMemo } from "react";
import { Link } from "react-router-dom";
import { LineChart, LogOut, ShieldCheck, TrendingUp } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { dteLabel, formatDateIST, formatINR, formatNumberIN } from "@/lib/options";
import { EXIT_REASON_LABEL, effectiveStop, type ExitPatch, type PaperPosition, type PaperTrade } from "@/lib/paperTrading";
import { EditExitsPopover, positionExitState } from "@/components/order-ticket";
import { cn } from "@/lib/utils";
import { feedSourceToQuote, signedClass, signedINR } from "@/components/positions/helpers";
import { EmptyState, SourceBadge, STICKY_CELL } from "@/components/positions/ui";
import { ContextChips } from "./ContextChips";

export function PaperPositions({
  positions,
  onExit,
  onExits,
  onMoveToCost,
  builderHref,
}: {
  positions: PaperPosition[];
  /** Strategy Builder link with every open leg on this underlying. */
  builderHref?: (symbol: string) => string;
  /** Square off at market: all lots, or `lots` of them. */
  onExit: (key: string, lots?: number) => void;
  onExits: (key: string, patch: ExitPatch) => void;
  onMoveToCost: (key: string) => void;
}) {
  const rows = useMemo(() => [...positions].sort((a, b) => a.symbol.localeCompare(b.symbol) || a.expiry.localeCompare(b.expiry) || a.strike - b.strike), [positions]);
  const total = rows.reduce((a, p) => a + p.netLots * p.lotSize * ((p.ltp ?? p.avgPrice) - p.avgPrice), 0);
  if (!rows.length) {
    return (
      <div className="p-4">
        <EmptyState title="No open paper positions">Use the order ticket to buy or sell an option, or load a basket from the option chain.</EmptyState>
      </div>
    );
  }
  return (
    <Table className="min-w-[1080px]">
      <TableHeader>
        <TableRow>
          <TableHead className="sticky left-0 z-10 bg-surface">Contract</TableHead>
          <TableHead className="text-right">Net lots</TableHead>
          <TableHead className="text-right">Avg</TableHead>
          <TableHead className="text-right">LTP</TableHead>
          <TableHead className="text-right">MTM</TableHead>
          <TableHead>
            <span className="sr-only">Actions</span>
          </TableHead>
          <TableHead>At entry</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((p) => {
          const ltp = p.ltp ?? p.avgPrice;
          const mtm = p.netLots * p.lotSize * (ltp - p.avgPrice);
          return (
            <TableRow key={p.key}>
              <TableCell className={cn(STICKY_CELL, "font-semibold")}>
                <div className="flex items-center gap-1.5 whitespace-nowrap">
                  {p.symbol} {formatNumberIN(p.strike)} <Badge variant={p.type === "CE" ? "bearish" : "bullish"}>{p.type}</Badge>
                </div>
                <div className="text-micro font-normal text-muted-foreground">
                  {formatDateIST(p.expiry)} · {dteLabel(p.expiry)}
                </div>
                <ExitsCell p={p} onExits={(patch) => onExits(p.key, patch)} />
              </TableCell>
              <TableCell className={cn("text-right font-semibold tabular-nums", p.netLots > 0 ? "text-bullish" : "text-bearish")}>
                {p.netLots > 0 ? "+" : "−"}
                {Math.abs(p.netLots)}
                <span className="ml-1 text-micro font-normal text-muted-foreground">×{p.lotSize}</span>
              </TableCell>
              <TableCell className="text-right tabular-nums">{formatNumberIN(p.avgPrice, 2)}</TableCell>
              <TableCell className="text-right tabular-nums">
                <div className="flex items-center justify-end gap-1.5">
                  {formatNumberIN(ltp, 2)}
                  <SourceBadge source={p.markSource ? feedSourceToQuote(p.markSource, p.markSource !== "cache") : "entry"} asOf={p.markAt} />
                </div>
              </TableCell>
              <TableCell className={cn("text-right font-semibold tabular-nums", signedClass(mtm))}>{signedINR(mtm)}</TableCell>
              <TableCell>
                <div className="flex gap-1">
                  <QuickExits p={p} onExit={onExit} onMoveToCost={onMoveToCost} />
                  {builderHref ? (
                    <Button asChild variant="ghost" size="pill" title={`Open every ${p.symbol} paper leg in the Strategy Builder`}>
                      <Link to={builderHref(p.symbol)} aria-label={`Analyse ${p.symbol} paper positions in the Strategy Builder`}>
                        <LineChart aria-hidden="true" /> Analyse
                      </Link>
                    </Button>
                  ) : null}
                </div>
              </TableCell>
              <TableCell>
                <ContextChips context={p.context} />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
      <TableFooter>
        <TableRow>
          <TableCell colSpan={4} className="sticky left-0 bg-surface text-label text-muted-foreground">
            Unrealised (before exit charges)
          </TableCell>
          <TableCell className={cn("text-right font-semibold tabular-nums", signedClass(total))}>{signedINR(total)}</TableCell>
          <TableCell colSpan={2} />
        </TableRow>
      </TableFooter>
    </Table>
  );
}

/** The live exit state and the Edit exits popover. */
function ExitsCell({ p, onExits }: { p: PaperPosition; onExits: (patch: ExitPatch) => void }) {
  const st = positionExitState(p);
  return (
    <div className="mt-0.5 flex min-w-[220px] max-w-[300px] items-center justify-between gap-1.5 font-normal">
      <span className={cn("text-body-sm tabular-nums", st.none ? "text-muted-foreground" : "text-foreground")} data-testid="exit-state">
        {st.none ? (
          "No exits"
        ) : (
          <>
            {st.moved ? <TrendingUp className="mr-1 inline h-3.5 w-3.5 text-bullish" aria-hidden="true" /> : <ShieldCheck className="mr-1 inline h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />}
            {st.text}
          </>
        )}
      </span>
      <EditExitsPopover position={p} onSave={onExits} label={st.none ? "Add exits" : "Edit"} />
    </div>
  );
}

/** Paper-only quick exits: half, all, and move the stop to cost. */
function QuickExits({ p, onExit, onMoveToCost }: { p: PaperPosition; onExit: (key: string, lots?: number) => void; onMoveToCost: (key: string) => void }) {
  const lots = Math.abs(p.netLots);
  const half = Math.floor(lots / 2);
  const name = `${p.symbol} ${p.strike} ${p.type}`;
  const long = p.netLots > 0;
  const mark = p.ltp ?? p.avgPrice;
  const inProfit = long ? mark > p.avgPrice : mark < p.avgPrice;
  const stop = effectiveStop(p).stop;
  const atCost = stop !== undefined && (long ? stop >= p.avgPrice - 0.05 : stop <= p.avgPrice + 0.05);
  return (
    <>
      <Button
        variant="ghost"
        size="pill"
        disabled={!inProfit || atCost}
        onClick={() => onMoveToCost(p.key)}
        title={atCost ? "The stop is already at cost or better" : inProfit ? `Set the stop to the entry price ${formatNumberIN(p.avgPrice, 2)}` : "Works once the position is in profit"}
        aria-label={`Move stop-loss to cost for ${name}`}
      >
        SL to cost
      </Button>
      <Button variant="outline" size="pill" disabled={half < 1} onClick={() => onExit(p.key, half)} title={half < 1 ? "One lot cannot be halved" : `Exit ${half} of ${lots} lots at market`} aria-label={`Exit 50% of ${name} at market`}>
        Exit 50%
      </Button>
      <Button variant="outline" size="pill" onClick={() => onExit(p.key)} aria-label={`Exit all of ${name} at market`}>
        <LogOut aria-hidden="true" /> Exit all
      </Button>
    </>
  );
}

export function ClosedTrades({ trades }: { trades: PaperTrade[] }) {
  const list = useMemo(() => trades.filter((t) => t.kind === "SETTLEMENT" || Math.abs(t.realisedGross) > 0).sort((a, b) => b.ts - a.ts).slice(0, 300), [trades]);
  if (!list.length) {
    return (
      <div className="p-4">
        <EmptyState title="No closed trades yet">Trades that reduce or close a position, and expiry settlements, are listed here.</EmptyState>
      </div>
    );
  }
  return (
    <Table className="min-w-[820px]">
      <TableHeader>
        <TableRow>
          <TableHead>Date</TableHead>
          <TableHead>Contract</TableHead>
          <TableHead>Exit</TableHead>
          <TableHead className="text-right">Price</TableHead>
          <TableHead className="text-right">Gross</TableHead>
          <TableHead className="text-right" title="Charges on this exit order, or STT on exercise for a settlement. Entry charges were booked when the position opened.">Exit charges</TableHead>
          <TableHead className="text-right">Net</TableHead>
          <TableHead>At entry</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {list.map((t) => (
          <TableRow key={t.id}>
            <TableCell className="whitespace-nowrap text-body-sm">{formatDateIST(t.date)}</TableCell>
            <TableCell className="whitespace-nowrap font-semibold">
              {t.symbol} {formatNumberIN(t.strike)} {t.type}
              <span className="ml-1 text-micro font-normal text-muted-foreground">
                {t.lots}×{t.lotSize}
              </span>
            </TableCell>
            <TableCell>
              {t.kind === "SETTLEMENT" ? <Badge variant="info">Expiry</Badge> : <ExitBadge t={t} />}
            </TableCell>
            <TableCell className="text-right tabular-nums">{formatNumberIN(t.price, 2)}</TableCell>
            <TableCell className={cn("text-right tabular-nums", signedClass(t.realisedGross))}>{signedINR(t.realisedGross)}</TableCell>
            <TableCell className="text-right tabular-nums text-muted-foreground">{formatINR(t.charges)}</TableCell>
            <TableCell className={cn("text-right font-semibold tabular-nums", signedClass(t.realisedNet))}>{signedINR(t.realisedNet)}</TableCell>
            <TableCell>
              <ContextChips context={t.context} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function ExitBadge({ t }: { t: PaperTrade }) {
  const reason = t.exitReason ?? (t.origin === "sl" || t.origin === "target" || t.origin === "trail" || t.origin === "breakeven" || t.origin === "time" ? t.origin : undefined);
  if (reason) {
    const tone = reason === "target" ? "bullish" : reason === "time" ? "neutral" : "bearish";
    return (
      <Badge variant={tone} title={t.origin === "server" ? "Filled by the proxy's background engine" : undefined}>
        {EXIT_REASON_LABEL[reason]}
      </Badge>
    );
  }
  return <Badge variant="neutral">{t.origin === "1cliq" ? "1Cliq" : t.origin === "server" ? "Server" : "Manual"}</Badge>;
}
