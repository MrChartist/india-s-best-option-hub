/**
 * The positions area's tabs: "Paper" (the paper grid, unchanged) plus read-only "Live positions" and
 * "Funds" read from Dhan through useBrokerPortfolio.
 *
 * The broker tabs only appear when Dhan credentials exist and a real reading came back (status
 * "ok"); otherwise the paper grid shows alone, exactly as before. They are display only: no exit,
 * modify or cancel control lives here. Exits stay with F6 / F7 and the broker, whose safety rules
 * this file does not touch. Every figure carries "Broker · as of hh:mm:ss"; values Dhan does not
 * report show "—" and are never estimated.
 */
import { useState, type ReactNode } from "react";
import { Lock, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useBrokerPortfolio, type BrokerPortfolio } from "@/hooks/useBrokerPortfolio";
import { brokerAsOfLabel, type BrokerPosition } from "@/lib/brokerPortfolio";
import { DASH, formatINR, formatNumberIN, formatStrike } from "@/lib/options";
import { cn } from "@/lib/utils";

type Tab = "paper" | "live" | "funds";

const money = (v: number | null | undefined): string => (v === null || v === undefined || !Number.isFinite(v) ? DASH : formatINR(v, { decimals: 0 }));
const price = (v: number | null | undefined): string => (v === null || v === undefined || !Number.isFinite(v) ? DASH : formatNumberIN(v, 2));
const signedMoney = (v: number | null | undefined): string => {
  if (v === null || v === undefined || !Number.isFinite(v)) return DASH;
  const s = formatINR(Math.abs(v), { decimals: 0 });
  return v > 0 ? `+${s}` : v < 0 ? `−${s}` : s;
};
const tone = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) || v === 0 ? "text-muted-foreground" : v > 0 ? "text-bullish" : "text-bearish");

function contractLabel(p: BrokerPosition): string {
  if ((p.type === "CE" || p.type === "PE") && p.underlying && p.strike !== null) return `${p.underlying} ${formatStrike(p.strike)} ${p.type}`;
  return p.tradingSymbol || p.underlying || DASH;
}

function BrokerHeader({ title, asOf, onRefresh }: { title: string; asOf: number | null | undefined; onRefresh: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-3 py-2 text-body-sm">
      <span className="inline-flex items-center gap-1.5 font-medium">
        <Lock className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
        {title}
        <span className="sr-only">(read-only)</span>
      </span>
      <span className="font-num tabular-nums text-muted-foreground" data-testid="broker-asof">
        {brokerAsOfLabel(asOf)}
      </span>
      <span className="flex-1" />
      <Button variant="ghost" size="sm" className="h-7 px-2 text-micro max-sm:h-11" onClick={onRefresh} aria-label="Refresh broker data">
        <RefreshCw className="!size-3.5" aria-hidden="true" /> Refresh
      </Button>
    </div>
  );
}

const EXIT_NOTE = "Read-only. To exit, use F6 (close all) or F7 (cancel all orders) here, or your Dhan app.";

export function LivePositionsTable({ broker }: { broker: BrokerPortfolio }) {
  const rows = [...(broker.positions?.data ?? [])].sort((a, b) => Number(a.closed) - Number(b.closed));
  return (
    <div>
      <BrokerHeader title="Live positions · Dhan" asOf={broker.positions?.asOf} onRefresh={broker.refresh} />
      {rows.length === 0 ? (
        <div className="py-10 text-center text-body text-muted-foreground">No positions at Dhan today.</div>
      ) : (
        <div className="overflow-auto">
          <Table>
            <TableHeader>
              <TableRow className="text-body-sm">
                <TableHead>Contract</TableHead>
                <TableHead>Product</TableHead>
                <TableHead className="text-right">Net qty</TableHead>
                <TableHead className="text-right">Avg</TableHead>
                <TableHead className="text-right">LTP</TableHead>
                <TableHead className="text-right">Unrealised</TableHead>
                <TableHead className="text-right">Realised</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((p) => (
                <TableRow key={p.id} className={cn("text-body-sm", p.closed && "text-muted-foreground")}>
                  <TableCell className="font-sans">
                    {contractLabel(p)}
                    {p.closed ? <span className="ml-1.5 text-micro text-muted-foreground">closed</span> : null}
                  </TableCell>
                  <TableCell>{p.productType || DASH}</TableCell>
                  <TableCell className={cn("text-right tabular-nums", p.netQty > 0 ? "text-bullish" : p.netQty < 0 ? "text-bearish" : undefined)}>
                    {p.netQty === 0 ? "0" : `${p.netQty > 0 ? "+" : "−"}${formatNumberIN(Math.abs(p.netQty))}`}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{price(p.avgPrice)}</TableCell>
                  <TableCell className="text-right tabular-nums" title="Worked out from Dhan's unrealised P&L; Dhan sends no LTP.">
                    {price(p.ltp)}
                  </TableCell>
                  <TableCell className={cn("text-right tabular-nums", tone(p.unrealisedPnl))}>{signedMoney(p.unrealisedPnl)}</TableCell>
                  <TableCell className={cn("text-right tabular-nums", tone(p.realisedPnl))}>{signedMoney(p.realisedPnl)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <p className="border-t border-border px-3 py-2 text-micro text-muted-foreground">{EXIT_NOTE}</p>
    </div>
  );
}

export function FundsPanel({ broker }: { broker: BrokerPortfolio }) {
  const f = broker.funds?.data;
  const items: Array<[string, number | null | undefined]> = [
    ["Available", f?.available],
    ["Used", f?.used],
    ["Start of day", f?.sodLimit],
    ["Collateral", f?.collateral],
    ["Withdrawable", f?.withdrawable],
  ];
  return (
    <div>
      <BrokerHeader title="Funds · Dhan" asOf={broker.funds?.asOf} onRefresh={broker.refresh} />
      <dl className="grid grid-cols-2 gap-px bg-border sm:grid-cols-5">
        {items.map(([label, v]) => (
          <div key={label} className="bg-card px-3 py-2">
            <dt className="text-micro text-muted-foreground">{label}</dt>
            <dd className="font-num text-body tabular-nums" aria-label={`${label}: ${money(v)}`}>
              {money(v)}
            </dd>
          </div>
        ))}
      </dl>
      <p className="border-t border-border px-3 py-2 text-micro text-muted-foreground">As Dhan reports them; nothing is estimated. {EXIT_NOTE}</p>
    </div>
  );
}

/** Presentational tabs; `broker` decides whether the live tabs exist. */
export function PositionsAreaTabs({ broker, children }: { broker: BrokerPortfolio; children: ReactNode }) {
  const [tab, setTab] = useState<Tab>("paper");
  const showLive = broker.status === "ok";
  if (!showLive) return <>{children}</>;
  return (
    <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="space-y-2">
      <TabsList aria-label="Positions view">
        <TabsTrigger value="paper">Paper</TabsTrigger>
        <TabsTrigger value="live">Live positions</TabsTrigger>
        <TabsTrigger value="funds">Funds</TabsTrigger>
      </TabsList>
      {/* The paper grid stays mounted so its sort and arming display survive a tab switch. */}
      <TabsContent value="paper" forceMount className="mt-0 data-[state=inactive]:hidden">
        {children}
      </TabsContent>
      <TabsContent value="live" className="mt-0 rounded-lg border border-border bg-card">
        <LivePositionsTable broker={broker} />
      </TabsContent>
      <TabsContent value="funds" className="mt-0 rounded-lg border border-border bg-card">
        <FundsPanel broker={broker} />
      </TabsContent>
    </Tabs>
  );
}

/** The 1Cliq positions area: reads Dhan (read-only) and adds the live tabs when it can. */
export function OneCliqPositionsArea({ children }: { children: ReactNode }) {
  const broker = useBrokerPortfolio({ trades: false });
  return <PositionsAreaTabs broker={broker}>{children}</PositionsAreaTabs>;
}
