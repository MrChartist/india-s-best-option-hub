import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BookOpen, CheckCircle2, DollarSign, ListOrdered, Loader2, RefreshCw, TrendingUp, X } from "lucide-react";
import { fetchOrders, fetchTrades, fetchBrokerPositions, cancelOrder, type DhanOrderResult, type BrokerTradeResult, type BrokerPositionResult } from "@/lib/marketApi";
import { getActiveBroker, getBrokerInfo, isLiveTradingEnabled } from "@/lib/brokerConfig";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { EmptyState } from "@/components/positions/ui";

const CANCELLABLE_STATUSES = new Set(["PENDING", "TRANSIT", "OPEN", "TRIGGER_PENDING"]);

const STATUS_COLOR: Record<string, string> = {
  TRADED: "text-bullish border-bullish/40 bg-bullish/10",
  COMPLETE: "text-bullish border-bullish/40 bg-bullish/10",
  PENDING: "text-warning border-warning/40 bg-warning/10",
  OPEN: "text-warning border-warning/40 bg-warning/10",
  TRANSIT: "text-warning border-warning/40 bg-warning/10",
  TRIGGER_PENDING: "text-warning border-warning/40 bg-warning/10",
  REJECTED: "text-bearish border-bearish/40 bg-bearish/10",
  CANCELLED: "text-muted-foreground border-muted-foreground/40",
  EXPIRED: "text-muted-foreground border-muted-foreground/40",
};

export default function Orders() {
  useDocumentTitle("Orders & Trades");
  const queryClient = useQueryClient();
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<string>("orders");

  const activeBroker = getActiveBroker();
  const brokerId = activeBroker?.brokerId ?? "upstox";
  const brokerInfo = getBrokerInfo(brokerId);
  const brokerName = brokerInfo?.name ?? (brokerId === "upstox" ? "Upstox" : "Broker");
  const hasCreds = !!activeBroker && Object.keys(activeBroker.values).length > 0;
  const liveOn = isLiveTradingEnabled();

  const { data: orders, isLoading: loadingOrders, isFetching: fetchingOrders } = useQuery({
    queryKey: ["broker-orders", brokerId],
    queryFn: fetchOrders,
    refetchInterval: 10000,
    retry: 1,
    enabled: hasCreds || liveOn,
  });

  const { data: trades, isLoading: loadingTrades, isFetching: fetchingTrades } = useQuery({
    queryKey: ["broker-trades", brokerId],
    queryFn: fetchTrades,
    refetchInterval: 10000,
    retry: 1,
    enabled: (hasCreds || liveOn) && activeTab === "trades",
  });

  const { data: positions, isLoading: loadingPositions, isFetching: fetchingPositions } = useQuery({
    queryKey: ["broker-positions", brokerId],
    queryFn: fetchBrokerPositions,
    refetchInterval: 10000,
    retry: 1,
    enabled: (hasCreds || liveOn) && activeTab === "positions",
  });

  const handleCancel = async (orderId: string) => {
    setCancellingId(orderId);
    try {
      await cancelOrder(orderId);
      toast.success(`Order ${orderId} cancelled`);
      queryClient.invalidateQueries({ queryKey: ["broker-orders", brokerId] });
    } catch (e) {
      toast.error(`Could not cancel order: ${(e as Error).message}`);
    } finally {
      setCancellingId(null);
    }
  };

  const handleRefresh = () => {
    queryClient.invalidateQueries({ queryKey: ["broker-orders", brokerId] });
    queryClient.invalidateQueries({ queryKey: ["broker-trades", brokerId] });
    queryClient.invalidateQueries({ queryKey: ["broker-positions", brokerId] });
    toast.info(`Refreshing ${brokerName} trade data…`);
  };

  const orderRows: DhanOrderResult[] = Array.isArray(orders) ? orders : [];
  const tradeRows: BrokerTradeResult[] = Array.isArray(trades) ? trades : [];
  const positionRows: BrokerPositionResult[] = Array.isArray(positions) ? positions : [];

  const isBusy = fetchingOrders || fetchingTrades || fetchingPositions;

  return (
    <div className="mx-auto w-full max-w-[1400px] space-y-4">
      <PageHeader
        icon={ListOrdered}
        eyebrow="Trade"
        title="Orders & Trades"
        description={`Today's live ${brokerName} order book, executed trades and positions.`}
        source={
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="gap-1 font-medium">
              <CheckCircle2 className="h-3 w-3 text-bullish" /> {brokerName} API
            </Badge>
            {liveOn && (
              <Badge variant="outline" className="border-bearish/40 text-bearish">
                Live trading on
              </Badge>
            )}
          </div>
        }
        actions={
          <Button variant="outline" size="sm" onClick={handleRefresh} disabled={isBusy}>
            <RefreshCw className={isBusy ? "animate-spin" : ""} aria-hidden /> Refresh
          </Button>
        }
      />

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-3">
        <TabsList className="bg-control">
          <TabsTrigger value="orders" className="gap-1.5">
            <ListOrdered className="h-4 w-4" />
            Orders ({orderRows.length})
          </TabsTrigger>
          <TabsTrigger value="trades" className="gap-1.5">
            <BookOpen className="h-4 w-4" />
            Trade Book ({tradeRows.length})
          </TabsTrigger>
          <TabsTrigger value="positions" className="gap-1.5">
            <TrendingUp className="h-4 w-4" />
            Positions ({positionRows.length})
          </TabsTrigger>
        </TabsList>

        {/* ── ORDERS TAB ── */}
        <TabsContent value="orders">
          <Card>
            <CardContent className="p-0 overflow-auto">
              {!hasCreds && !liveOn ? (
                <EmptyState icon={<ListOrdered className="h-8 w-8 text-muted-foreground" aria-hidden="true" />} title={`Connect ${brokerName} for Live Orders`}>
                  <p className="max-w-md text-muted-foreground">
                    Configure your {brokerName} API credentials in Broker Settings to view and track your orders live.
                  </p>
                  <Button asChild size="sm" variant="default" className="mt-3">
                    <Link to="/broker-settings">Open Broker Settings</Link>
                  </Button>
                </EmptyState>
              ) : loadingOrders ? (
                <div className="flex items-center justify-center py-12 gap-2 text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span className="text-body">Loading {brokerName} orders…</span>
                </div>
              ) : orderRows.length === 0 ? (
                <EmptyState icon={<ListOrdered className="h-8 w-8 text-muted-foreground" aria-hidden="true" />} title="No orders placed today">
                  <p className="max-w-md text-muted-foreground">
                    Orders placed through {brokerName} (mobile, web, or API) will appear here in real time.
                  </p>
                </EmptyState>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow className="text-body-sm">
                      <TableHead>Order ID</TableHead>
                      <TableHead>Symbol</TableHead>
                      <TableHead>Side</TableHead>
                      <TableHead className="text-right">Qty</TableHead>
                      <TableHead className="text-right">Price</TableHead>
                      <TableHead className="text-right">Avg Price</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Product</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Time</TableHead>
                      <TableHead className="text-center">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {orderRows.map((o, i) => {
                      const status = o?.orderStatus || "—";
                      const isBuy = o?.transactionType === "BUY";
                      return (
                        <TableRow key={o?.orderId ?? i} className="text-body-sm font-mono">
                          <TableCell>{o?.orderId || "—"}</TableCell>
                          <TableCell className="font-sans font-medium">{o?.tradingSymbol || o?.securityId || "—"}</TableCell>
                          <TableCell className={isBuy ? "text-bullish font-semibold" : "text-bearish font-semibold"}>
                            {o?.transactionType || "—"}
                          </TableCell>
                          <TableCell className="text-right">
                            {o?.filledQty != null && o.filledQty > 0 ? (
                              <span>{o.filledQty} / {o.quantity}</span>
                            ) : (
                              o?.quantity ?? "—"
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            {typeof o?.price === "number" && Number.isFinite(o.price) && o.price > 0 ? o.price.toFixed(2) : "MKT"}
                          </TableCell>
                          <TableCell className="text-right">
                            {typeof o?.avgPrice === "number" && Number.isFinite(o.avgPrice) && o.avgPrice > 0 ? o.avgPrice.toFixed(2) : "—"}
                          </TableCell>
                          <TableCell className="font-sans text-xs">{o?.orderType || "—"}</TableCell>
                          <TableCell className="font-sans text-xs">{o?.product || "—"}</TableCell>
                          <TableCell>
                            <Badge variant="outline" className={`text-body-sm ${STATUS_COLOR[status] || ""}`}>
                              {status}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-muted-foreground text-xs">{o?.createTime || o?.exchangeTime || "—"}</TableCell>
                          <TableCell className="text-center">
                            {CANCELLABLE_STATUSES.has(status) && (
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-6 w-6 text-destructive"
                                disabled={cancellingId === o?.orderId}
                                onClick={() => o.orderId && handleCancel(o.orderId)}
                                title="Cancel order"
                                aria-label={`Cancel order ${o?.orderId ?? ""}`}
                              >
                                <X className="h-3 w-3" aria-hidden />
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── TRADES TAB ── */}
        <TabsContent value="trades">
          <Card>
            <CardContent className="p-0 overflow-auto">
              {!hasCreds && !liveOn ? (
                <EmptyState icon={<BookOpen className="h-8 w-8 text-muted-foreground" aria-hidden="true" />} title={`Connect ${brokerName} for Trade History`}>
                  <p className="max-w-md text-muted-foreground">
                    Connect your {brokerName} account in Broker Settings to view your executed trades for the day.
                  </p>
                  <Button asChild size="sm" variant="default" className="mt-3">
                    <Link to="/broker-settings">Open Broker Settings</Link>
                  </Button>
                </EmptyState>
              ) : loadingTrades ? (
                <div className="flex items-center justify-center py-12 gap-2 text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span className="text-body">Loading {brokerName} executed trades…</span>
                </div>
              ) : tradeRows.length === 0 ? (
                <EmptyState icon={<BookOpen className="h-8 w-8 text-muted-foreground" aria-hidden="true" />} title="No executed trades today">
                  <p className="max-w-md text-muted-foreground">
                    When orders fill in {brokerName}, executed trades with fill prices and timestamps will appear here.
                  </p>
                </EmptyState>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow className="text-body-sm">
                      <TableHead>Trade ID</TableHead>
                      <TableHead>Order ID</TableHead>
                      <TableHead>Symbol</TableHead>
                      <TableHead>Exchange</TableHead>
                      <TableHead>Side</TableHead>
                      <TableHead className="text-right">Qty</TableHead>
                      <TableHead className="text-right">Executed Price</TableHead>
                      <TableHead className="text-right">Turnover</TableHead>
                      <TableHead>Time</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {tradeRows.map((t, i) => {
                      const isBuy = t.transactionType === "BUY";
                      const turnover = (t.quantity || 0) * (t.price || 0);
                      return (
                        <TableRow key={t.tradeId || i} className="text-body-sm font-mono">
                          <TableCell>{t.tradeId || "—"}</TableCell>
                          <TableCell className="text-muted-foreground">{t.orderId || "—"}</TableCell>
                          <TableCell className="font-sans font-medium">{t.tradingSymbol || "—"}</TableCell>
                          <TableCell className="font-sans text-xs">{t.exchange || "NSE"}</TableCell>
                          <TableCell className={isBuy ? "text-bullish font-semibold" : "text-bearish font-semibold"}>
                            {t.transactionType}
                          </TableCell>
                          <TableCell className="text-right font-medium">{t.quantity}</TableCell>
                          <TableCell className="text-right font-semibold">₹{t.price.toFixed(2)}</TableCell>
                          <TableCell className="text-right text-muted-foreground">₹{turnover.toFixed(2)}</TableCell>
                          <TableCell className="text-muted-foreground text-xs">{t.tradedAt || "—"}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ── POSITIONS TAB ── */}
        <TabsContent value="positions">
          <Card>
            <CardContent className="p-0 overflow-auto">
              {!hasCreds && !liveOn ? (
                <EmptyState icon={<TrendingUp className="h-8 w-8 text-muted-foreground" aria-hidden="true" />} title={`Connect ${brokerName} for Positions`}>
                  <p className="max-w-md text-muted-foreground">
                    Connect your {brokerName} account in Broker Settings to stream your open and closed intraday positions.
                  </p>
                  <Button asChild size="sm" variant="default" className="mt-3">
                    <Link to="/broker-settings">Open Broker Settings</Link>
                  </Button>
                </EmptyState>
              ) : loadingPositions ? (
                <div className="flex items-center justify-center py-12 gap-2 text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span className="text-body">Loading {brokerName} positions…</span>
                </div>
              ) : positionRows.length === 0 ? (
                <EmptyState icon={<TrendingUp className="h-8 w-8 text-muted-foreground" aria-hidden="true" />} title="No open positions">
                  <p className="max-w-md text-muted-foreground">
                    Open F&O and equity positions held in {brokerName} will appear here with live P&L.
                  </p>
                </EmptyState>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow className="text-body-sm">
                      <TableHead>Symbol</TableHead>
                      <TableHead>Exchange</TableHead>
                      <TableHead>Product</TableHead>
                      <TableHead className="text-right">Net Qty</TableHead>
                      <TableHead className="text-right">Avg Price</TableHead>
                      <TableHead className="text-right">LTP</TableHead>
                      <TableHead className="text-right">P&L</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {positionRows.map((p, i) => {
                      const isProfit = (p.pnl || 0) >= 0;
                      return (
                        <TableRow key={p.tradingSymbol || i} className="text-body-sm font-mono">
                          <TableCell className="font-sans font-semibold">{p.tradingSymbol || "—"}</TableCell>
                          <TableCell className="font-sans text-xs">{p.exchange || "NSE"}</TableCell>
                          <TableCell className="font-sans text-xs">{p.product || "INTRADAY"}</TableCell>
                          <TableCell className="text-right font-medium">
                            <span className={p.netQty > 0 ? "text-bullish" : p.netQty < 0 ? "text-bearish" : "text-muted-foreground"}>
                              {p.netQty}
                            </span>
                          </TableCell>
                          <TableCell className="text-right">₹{p.avgPrice.toFixed(2)}</TableCell>
                          <TableCell className="text-right">{p.ltp != null ? `₹${p.ltp.toFixed(2)}` : "—"}</TableCell>
                          <TableCell className={`text-right font-bold ${isProfit ? "text-bullish" : "text-bearish"}`}>
                            {isProfit ? "+" : ""}₹{p.pnl.toFixed(2)}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
