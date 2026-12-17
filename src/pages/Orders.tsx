import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ListOrdered, Loader2, RefreshCw, X } from "lucide-react";
import { fetchOrders, cancelOrder } from "@/lib/marketApi";
import { isLiveTradingEnabled } from "@/lib/brokerConfig";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { EmptyState } from "@/components/positions/ui";
import { DASH, formatNumberIN } from "@/lib/options/format";

const CANCELLABLE_STATUSES = new Set(["PENDING", "TRANSIT"]);

/** The Dhan order-book fields this page reads (Dhan's own response shape, read defensively). */
interface DhanOrderRow {
  orderId?: string;
  orderStatus?: string;
  tradingSymbol?: string;
  securityId?: string;
  transactionType?: string;
  quantity?: number;
  price?: number;
  createTime?: string;
  exchangeTime?: string;
}

const STATUS_COLOR: Record<string, string> = {
  TRADED: "text-bullish border-bullish/40",
  PENDING: "text-warning border-warning/40",
  TRANSIT: "text-warning border-warning/40",
  REJECTED: "text-bearish border-bearish/40",
  CANCELLED: "text-muted-foreground border-muted-foreground/40",
  EXPIRED: "text-muted-foreground border-muted-foreground/40",
};

// Real Dhan order book — today's orders only (Dhan's /v2/orders scope), same
// static-IP caveat as placing an order. Field names are read defensively
// (optional chaining, "—" fallbacks) since this reflects Dhan's own response
// shape rather than something this app normalizes.
export default function Orders() {
  useDocumentTitle("Orders");
  const queryClient = useQueryClient();
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const liveOn = isLiveTradingEnabled();

  const { data: orders, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["dhan-orders"],
    queryFn: fetchOrders,
    refetchInterval: 15000,
    retry: 1,
    // With Live Trading off no real orders exist, so there is nothing to poll for.
    enabled: liveOn,
  });

  const handleCancel = async (orderId: string) => {
    setCancellingId(orderId);
    try {
      await cancelOrder(orderId);
      toast.success(`Order ${orderId} cancelled`);
      queryClient.invalidateQueries({ queryKey: ["dhan-orders"] });
    } catch (e) {
      toast.error(`Could not cancel order: ${(e as Error).message}`);
    } finally {
      setCancellingId(null);
    }
  };

  const rows = (Array.isArray(orders) ? orders : []) as DhanOrderRow[];

  return (
    <div className="mx-auto w-full max-w-[1400px] space-y-4">
      <PageHeader
        icon={ListOrdered}
        eyebrow="Trade"
        title="Orders"
        description="Today's Dhan order book. Real orders only, not paper positions."
        source={
          liveOn ? (
            <Badge variant="outline" className="border-bearish/40 text-bearish">Live trading on</Badge>
          ) : (
            <Badge variant="outline">Live trading off</Badge>
          )
        }
        actions={
          <Button variant="outline" size="sm" className="min-h-11 sm:min-h-0" disabled={!liveOn} onClick={() => queryClient.invalidateQueries({ queryKey: ["dhan-orders"] })}>
            <RefreshCw aria-hidden /> Refresh
          </Button>
        }
      />

      <Card>
        <CardContent className="p-0 overflow-auto">
          {!liveOn ? (
            <EmptyState icon={<ListOrdered className="h-8 w-8" aria-hidden="true" />} title="Live trading is off">
              <p>
                No real orders are placed while Live trading is off, so this page stays empty. Paper trades from 1Cliq Trade appear in{" "}
                <Link to="/position-tracker" className="text-primary-ink underline underline-offset-2">Positions</Link>.
              </p>
              <Button asChild size="sm" variant="outline" className="mt-3 min-h-11 sm:min-h-0">
                <Link to="/broker-settings">Open broker settings</Link>
              </Button>
            </EmptyState>
          ) : isLoading ? (
            <div className="flex items-center justify-center py-12 gap-2 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span className="text-body">Loading orders...</span>
            </div>
          ) : isError ? (
            <EmptyState icon={<ListOrdered className="h-8 w-8" aria-hidden="true" />} title="Could not load orders">
              <p role="alert">
                {(error as Error | null)?.message || "Dhan refused the request."} Check the connection in{" "}
                <Link to="/broker-settings" className="text-primary-ink underline underline-offset-2">Broker settings</Link>; order APIs need a static IP whitelisted with Dhan.
              </p>
              <Button size="sm" variant="outline" className="mt-3 min-h-11 sm:min-h-0" onClick={() => void refetch()}>
                <RefreshCw aria-hidden /> Try again
              </Button>
            </EmptyState>
          ) : rows.length === 0 ? (
            <EmptyState icon={<ListOrdered className="h-8 w-8" aria-hidden="true" />} title="No orders today">
              <p>Orders you place through Dhan today show up here.</p>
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
                  <TableHead>Status</TableHead>
                  <TableHead>Time</TableHead>
                  <TableHead className="text-center"><span className="sr-only">Action</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((o, i) => {
                  const status = o?.orderStatus || DASH;
                  return (
                    <TableRow key={o?.orderId ?? i} className="text-body-sm font-mono">
                      <TableCell>{o?.orderId || DASH}</TableCell>
                      <TableCell className="font-sans">{o?.tradingSymbol || o?.securityId || DASH}</TableCell>
                      <TableCell className={o?.transactionType === "BUY" ? "text-bullish" : o?.transactionType === "SELL" ? "text-bearish" : "text-muted-foreground"}>{o?.transactionType || DASH}</TableCell>
                      <TableCell className="text-right tabular-nums">{typeof o?.quantity === "number" && Number.isFinite(o.quantity) ? formatNumberIN(o.quantity) : DASH}</TableCell>
                      <TableCell className="text-right tabular-nums">{typeof o?.price === "number" && Number.isFinite(o.price) ? formatNumberIN(o.price, 2, { minDecimals: 2 }) : DASH}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className={`text-body-sm ${STATUS_COLOR[status] || ""}`}>{status === DASH ? status : status.charAt(0) + status.slice(1).toLowerCase()}</Badge>
                      </TableCell>
                      <TableCell className="text-muted-foreground">{o?.createTime || o?.exchangeTime || DASH}</TableCell>
                      <TableCell className="text-center">
                        {CANCELLABLE_STATUSES.has(status) && (
                          <Button
                            variant="ghost" size="icon" className="h-11 w-11 text-destructive sm:h-6 sm:w-6"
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
    </div>
  );
}
