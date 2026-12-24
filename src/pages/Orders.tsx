import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Briefcase, ChevronDown, Info, KeyRound, ListOrdered, Loader2, Pencil, RefreshCw, Wallet, X, Zap } from "lucide-react";
import { cancelAllPendingOrders, cancelOrder, fetchOrders, modifyOrder, type ModifyOrderParams } from "@/lib/dhanOrderApi";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useIsMobile } from "@/hooks/use-mobile";
import { useLiveTradingEnabled } from "@/hooks/useLiveTradingEnabled";
import { useDocumentHidden, ordersPollInterval, WORKING_ORDER_STATUSES } from "@/hooks/useOrdersPollInterval";
import { useNow } from "@/hooks/useNow";
import { getMarketSession } from "@/lib/options/time";
import { EmptyState } from "@/components/positions/ui";
import { StartHere } from "@/components/portfolio/StartHere";
import { DASH, formatNumberIN } from "@/lib/options/format";
import { cn } from "@/lib/utils";

/** Only an order resting at the exchange can be modified; TRANSIT orders can still be cancelled. */
const MODIFIABLE_STATUSES = new Set(["PENDING", "PART_TRADED"]);
/** Typed into the Cancel all dialog to confirm. */
const CANCEL_ALL_PHRASE = "CANCEL ALL";
const ORDERS_KEY = ["dhan-orders"] as const;

/** The Dhan order-book fields this page reads (Dhan's own response shape, read defensively). */
interface DhanOrderRow {
  orderId?: string;
  orderStatus?: string;
  tradingSymbol?: string;
  securityId?: string;
  transactionType?: string;
  orderType?: string;
  validity?: string;
  legName?: string;
  quantity?: number;
  filledQty?: number;
  remainingQuantity?: number;
  price?: number;
  triggerPrice?: number;
  averageTradedPrice?: number;
  omsErrorDescription?: string;
  createTime?: string;
  exchangeTime?: string;
}

const STATUS_COLOR: Record<string, string> = {
  TRADED: "text-bullish border-bullish/40",
  PENDING: "text-warning border-warning/40",
  TRANSIT: "text-warning border-warning/40",
  PART_TRADED: "text-warning border-warning/40",
  REJECTED: "text-bearish border-bearish/40",
  CANCELLED: "text-muted-foreground border-muted-foreground/40",
  EXPIRED: "text-muted-foreground border-muted-foreground/40",
};

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const fmtQty = (v: unknown) => (isNum(v) ? formatNumberIN(v) : DASH);
const fmtPrice = (v: unknown) => (isNum(v) && v > 0 ? formatNumberIN(v, 2, { minDecimals: 2 }) : DASH);
const symbolOf = (o: DhanOrderRow) => o.tradingSymbol || o.securityId || DASH;
const statusLabel = (s: string) => (s === DASH ? s : (s.charAt(0) + s.slice(1).toLowerCase()).replace(/_/g, " "));
const sideClass = (side?: string) => (side === "BUY" ? "text-bullish" : side === "SELL" ? "text-bearish" : "text-muted-foreground");
const needsTrigger = (orderType?: string) => orderType === "STOP_LOSS" || orderType === "STOP_LOSS_MARKET";
const needsPrice = (orderType?: string) => orderType === "LIMIT" || orderType === "STOP_LOSS";

/** Filled quantity: Dhan's filledQty, else total minus remaining. */
function filledOf(o: DhanOrderRow): number | null {
  if (isNum(o.filledQty)) return o.filledQty;
  if (isNum(o.quantity) && isNum(o.remainingQuantity)) return Math.max(0, o.quantity - o.remainingQuantity);
  return null;
}

function filledText(o: DhanOrderRow): string {
  const f = filledOf(o);
  return `${f === null ? DASH : formatNumberIN(f)} / ${fmtQty(o.quantity)}`;
}

function orderSummary(o: DhanOrderRow): string {
  const price = o.orderType === "MARKET" || o.orderType === "STOP_LOSS_MARKET" ? "market" : `₹${fmtPrice(o.price)}`;
  return `${o.transactionType || DASH} ${fmtQty(o.quantity)} ${symbolOf(o)} at ${price}`;
}

interface ModifyDraft {
  price: string;
  quantity: string;
  trigger: string;
}

/** Checks the Modify form; returns the request to send, or an error to show. */
function buildModify(o: DhanOrderRow, d: ModifyDraft): { params: ModifyOrderParams } | { error: string } {
  if (!o.orderId) return { error: "This order has no order ID." };
  const orderType = o.orderType as ModifyOrderParams["orderType"];
  if (!["LIMIT", "MARKET", "STOP_LOSS", "STOP_LOSS_MARKET"].includes(orderType)) return { error: "This order type cannot be modified here." };
  const qty = Number(d.quantity);
  const filled = filledOf(o) ?? 0;
  if (!Number.isInteger(qty) || qty <= 0) return { error: "Quantity must be a whole number above zero." };
  if (qty <= filled) return { error: `Quantity must be above the ${formatNumberIN(filled)} already filled.` };
  const params: ModifyOrderParams = { orderId: o.orderId, orderType, validity: o.validity === "IOC" ? "IOC" : "DAY", quantity: qty };
  if (o.legName) params.legName = o.legName;
  if (needsPrice(orderType)) {
    const price = Number(d.price);
    if (!(price > 0)) return { error: "Enter a price above zero." };
    params.price = price;
  }
  if (needsTrigger(orderType)) {
    const trigger = Number(d.trigger);
    if (!(trigger > 0)) return { error: "Enter a trigger price above zero." };
    if (orderType === "STOP_LOSS" && params.price !== undefined) {
      if (o.transactionType === "BUY" && trigger > params.price) return { error: "For a buy stop-loss the trigger must be at or below the limit price." };
      if (o.transactionType === "SELL" && trigger < params.price) return { error: "For a sell stop-loss the trigger must be at or above the limit price." };
    }
    params.triggerPrice = trigger;
  }
  const unchanged =
    qty === o.quantity && (params.price === undefined || params.price === o.price) && (params.triggerPrice === undefined || params.triggerPrice === o.triggerPrice);
  if (unchanged) return { error: "Nothing changed." };
  return { params };
}

function StatusBadge({ o }: { o: DhanOrderRow }) {
  const status = o.orderStatus || DASH;
  return (
    <Badge variant="outline" className={cn("text-body-sm", STATUS_COLOR[status])}>
      {statusLabel(status)}
    </Badge>
  );
}

function ReasonTip({ reason }: { reason?: string }) {
  if (!reason) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild openOnTap>
        <button type="button" className="inline-flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground hover:text-foreground" aria-label={`Reason: ${reason}`}>
          <Info className="h-3.5 w-3.5" aria-hidden />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs text-body-sm">{reason}</TooltipContent>
    </Tooltip>
  );
}

interface RowActionsProps {
  o: DhanOrderRow;
  busy: boolean;
  onCancel: (o: DhanOrderRow) => void;
  onModify: (o: DhanOrderRow) => void;
  compact?: boolean;
}

function RowActions({ o, busy, onCancel, onModify, compact }: RowActionsProps) {
  const status = o.orderStatus || "";
  const canCancel = WORKING_ORDER_STATUSES.has(status) && !!o.orderId;
  const canModify = MODIFIABLE_STATUSES.has(status) && !!o.orderId;
  if (!canCancel && !canModify) return null;
  return (
    <div className="flex items-center justify-end gap-1">
      {canModify && (
        <Button variant="ghost" size={compact ? "icon" : "sm"} className={compact ? "h-8 w-8" : "min-h-11"} disabled={busy} onClick={() => onModify(o)} aria-label={`Modify order ${o.orderId}`} title="Modify order">
          <Pencil aria-hidden />
          {compact ? null : "Modify"}
        </Button>
      )}
      {canCancel && (
        <Button
          variant="ghost"
          size={compact ? "icon" : "sm"}
          className={cn("text-destructive", compact ? "h-8 w-8" : "min-h-11")}
          disabled={busy}
          onClick={() => onCancel(o)}
          aria-label={`Cancel order ${o.orderId}`}
          title="Cancel order"
        >
          <X aria-hidden />
          {compact ? null : "Cancel"}
        </Button>
      )}
    </div>
  );
}

function OrderCard({ o, ...actions }: Omit<RowActionsProps, "compact">) {
  const [open, setOpen] = useState(false);
  return (
    <li className="border-b border-separator last:border-b-0">
      <button
        type="button"
        className="flex min-h-11 w-full items-center gap-3 px-3 py-2.5 text-left"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className={cn("text-body-sm font-semibold", sideClass(o.transactionType))}>{o.transactionType || DASH}</span>
            <span className="truncate font-medium">{symbolOf(o)}</span>
          </div>
          <div className="mt-0.5 font-num text-body-sm text-muted-foreground tabular-nums">
            {filledText(o)} @ {fmtPrice(o.price)} · {o.createTime || o.exchangeTime || DASH}
          </div>
        </div>
        <StatusBadge o={o} />
        <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-fast", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div className="space-y-2 px-3 pb-3 text-body-sm">
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
            <dt className="text-muted-foreground">Order ID</dt>
            <dd className="font-mono">{o.orderId || DASH}</dd>
            <dt className="text-muted-foreground">Avg traded</dt>
            <dd className="font-num">{fmtPrice(o.averageTradedPrice)}</dd>
            {needsTrigger(o.orderType) && (
              <>
                <dt className="text-muted-foreground">Trigger</dt>
                <dd className="font-num">{fmtPrice(o.triggerPrice)}</dd>
              </>
            )}
            {o.omsErrorDescription && (
              <>
                <dt className="text-muted-foreground">Reason</dt>
                <dd>{o.omsErrorDescription}</dd>
              </>
            )}
          </dl>
          <RowActions o={o} {...actions} />
        </div>
      )}
    </li>
  );
}

// Real Dhan order book — today's orders only (Dhan's /v2/orders scope), same
// static-IP caveat as placing an order. Field names are read defensively
// (optional chaining, "—" fallbacks) since this reflects Dhan's own response
// shape rather than something this app normalizes.
export default function Orders() {
  useDocumentTitle("Orders");
  const queryClient = useQueryClient();
  const isMobile = useIsMobile();
  const liveOn = useLiveTradingEnabled();
  const hidden = useDocumentHidden();
  const now = useNow(60_000);
  const session = getMarketSession(now);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<DhanOrderRow | null>(null);
  const [modifyTarget, setModifyTarget] = useState<DhanOrderRow | null>(null);
  const [draft, setDraft] = useState<ModifyDraft>({ price: "", quantity: "", trigger: "" });
  const [modifyError, setModifyError] = useState<string | null>(null);
  const [cancelAllOpen, setCancelAllOpen] = useState(false);
  const [cancelAllText, setCancelAllText] = useState("");
  const [cancellingAll, setCancellingAll] = useState(false);

  const { data: orders, isLoading, isError, error, refetch } = useQuery({
    queryKey: ORDERS_KEY,
    queryFn: fetchOrders,
    // 5 s while an order is working in session, 60 s otherwise, none while the tab is hidden.
    refetchInterval: (query) => {
      const list = Array.isArray(query.state.data) ? (query.state.data as DhanOrderRow[]) : [];
      return ordersPollInterval({ statuses: list.map((o) => o?.orderStatus), session, hidden });
    },
    retry: 1,
    // With Live Trading off no real orders exist, so there is nothing to poll for.
    enabled: liveOn,
  });

  const rows = useMemo(() => (Array.isArray(orders) ? (orders as DhanOrderRow[]) : []).filter(Boolean), [orders]);
  const workingCount = rows.filter((o) => WORKING_ORDER_STATUSES.has(o.orderStatus || "")).length;
  const refresh = () => queryClient.invalidateQueries({ queryKey: ORDERS_KEY });

  const confirmCancel = async () => {
    const o = cancelTarget;
    setCancelTarget(null);
    if (!o?.orderId) return;
    setBusyId(o.orderId);
    try {
      await cancelOrder(o.orderId);
      toast.success(`Cancel sent for ${symbolOf(o)}`);
      refresh();
    } catch (e) {
      toast.error(`Could not cancel order: ${(e as Error).message}`);
    } finally {
      setBusyId(null);
    }
  };

  const openModify = (o: DhanOrderRow) => {
    setModifyError(null);
    setDraft({
      price: isNum(o.price) && o.price > 0 ? String(o.price) : "",
      quantity: isNum(o.quantity) ? String(o.quantity) : "",
      trigger: isNum(o.triggerPrice) && o.triggerPrice > 0 ? String(o.triggerPrice) : "",
    });
    setModifyTarget(o);
  };

  const submitModify = async () => {
    const o = modifyTarget;
    if (!o) return;
    const built = buildModify(o, draft);
    if ("error" in built) {
      setModifyError(built.error);
      return;
    }
    setBusyId(o.orderId ?? null);
    try {
      await modifyOrder(built.params);
      toast.success(`Modify sent for ${symbolOf(o)}`);
      setModifyTarget(null);
      refresh();
    } catch (e) {
      setModifyError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const confirmCancelAll = async () => {
    if (cancelAllText.trim().toUpperCase() !== CANCEL_ALL_PHRASE) return;
    setCancelAllOpen(false);
    setCancelAllText("");
    setCancellingAll(true);
    try {
      const res = await cancelAllPendingOrders("orders-page");
      const left = Array.isArray(res?.remainingOrders) ? res.remainingOrders.length : 0;
      if (left > 0) toast.warning(`${left} order${left === 1 ? "" : "s"} still open after the sweep. Check the order book.`);
      else toast.success("All pending orders cancelled");
    } catch (e) {
      toast.error(`Could not cancel all: ${(e as Error).message}`);
    } finally {
      setCancellingAll(false);
      refresh();
    }
  };

  const actionProps = (o: DhanOrderRow) => ({ o, busy: busyId === o.orderId || cancellingAll, onCancel: setCancelTarget, onModify: openModify });

  return (
    <TooltipProvider>
      <div className="w-full space-y-4">
        <PageHeader
          variant="compact"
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
            <>
              {liveOn && workingCount > 0 && (
                <Button variant="outline" size="sm" className="min-h-11 text-destructive sm:min-h-0" disabled={cancellingAll} onClick={() => setCancelAllOpen(true)}>
                  {cancellingAll ? <Loader2 className="animate-spin" aria-hidden /> : <X aria-hidden />} Cancel all pending
                </Button>
              )}
              {liveOn ? (
                <Button variant="outline" size="sm" className="min-h-11 sm:min-h-0" onClick={refresh}>
                  <RefreshCw aria-hidden /> Refresh
                </Button>
              ) : null}
            </>
          }
        />

        {!liveOn ? (
          <StartHere
            icon={ListOrdered}
            tone="green"
            title="Live trading is off"
            actions={[
              { icon: Wallet, tone: "green", title: "Practise with paper money", text: "Live prices, no real orders", to: "/paper-trading" },
              { icon: Briefcase, tone: "pink", title: "See your positions", text: "Paper trades from 1Cliq show there", to: "/position-tracker" },
              { icon: KeyRound, tone: "blue", title: "Open broker settings", text: "Connect Dhan, then turn live trading on", to: "/broker-settings" },
              { icon: Zap, tone: "orange", title: "Open 1Cliq", text: "One-click paper trading", to: "/one-cliq" },
            ]}
          >
            This page lists today's real orders at your broker. None are placed while live trading is off.
          </StartHere>
        ) : (
        <Card>
          <CardContent className="p-0 overflow-auto">
            {isLoading ? (
              <div className="flex items-center justify-center py-6 gap-2 text-muted-foreground">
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
            ) : isMobile ? (
              <ul aria-label="Orders">
                {rows.map((o, i) => (
                  <OrderCard key={o.orderId ?? i} {...actionProps(o)} />
                ))}
              </ul>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="text-body-sm">
                    <TableHead>Order ID</TableHead>
                    <TableHead>Symbol</TableHead>
                    <TableHead>Side</TableHead>
                    <TableHead className="text-right">Filled / Qty</TableHead>
                    <TableHead className="text-right">Price</TableHead>
                    <TableHead className="text-right">Avg traded</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Time</TableHead>
                    <TableHead className="text-right"><span className="sr-only">Actions</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((o, i) => (
                    <TableRow key={o.orderId ?? i} className="text-body-sm font-mono">
                      <TableCell>{o.orderId || DASH}</TableCell>
                      <TableCell className="font-sans">{symbolOf(o)}</TableCell>
                      <TableCell className={sideClass(o.transactionType)}>{o.transactionType || DASH}</TableCell>
                      <TableCell className="text-right tabular-nums">{filledText(o)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {fmtPrice(o.price)}
                        {needsTrigger(o.orderType) && isNum(o.triggerPrice) && o.triggerPrice > 0 ? (
                          <span className="block text-muted-foreground">trg {fmtPrice(o.triggerPrice)}</span>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{fmtPrice(o.averageTradedPrice)}</TableCell>
                      <TableCell>
                        <span className="inline-flex items-center gap-1">
                          <StatusBadge o={o} />
                          <ReasonTip reason={o.omsErrorDescription} />
                        </span>
                      </TableCell>
                      <TableCell className="text-muted-foreground">{o.createTime || o.exchangeTime || DASH}</TableCell>
                      <TableCell>
                        <RowActions {...actionProps(o)} compact />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
        )}

        <AlertDialog open={cancelTarget !== null} onOpenChange={(v) => !v && setCancelTarget(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Cancel this order?</AlertDialogTitle>
              <AlertDialogDescription>This sends a cancel request for a real order at Dhan.</AlertDialogDescription>
            </AlertDialogHeader>
            {cancelTarget && (
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-md border border-separator px-3 py-2 text-body-sm" data-testid="cancel-summary">
                <dt className="text-muted-foreground">Symbol</dt>
                <dd className="font-medium">{symbolOf(cancelTarget)}</dd>
                <dt className="text-muted-foreground">Side</dt>
                <dd className={sideClass(cancelTarget.transactionType)}>{cancelTarget.transactionType || DASH}</dd>
                <dt className="text-muted-foreground">Quantity</dt>
                <dd className="font-num">{fmtQty(cancelTarget.quantity)}</dd>
                <dt className="text-muted-foreground">Price</dt>
                <dd className="font-num">{cancelTarget.orderType === "MARKET" ? "Market" : fmtPrice(cancelTarget.price)}</dd>
              </dl>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel className="min-h-11 sm:min-h-0">Keep order</AlertDialogCancel>
              <AlertDialogAction className={cn(buttonVariants({ variant: "destructive" }), "min-h-11 sm:min-h-0")} onClick={() => void confirmCancel()}>
                Cancel order
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <AlertDialog
          open={cancelAllOpen}
          onOpenChange={(v) => {
            setCancelAllOpen(v);
            if (!v) setCancelAllText("");
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Cancel all pending orders?</AlertDialogTitle>
              <AlertDialogDescription>
                This cancels every resting order on your Dhan account ({workingCount} shown here), using the same sweep as 1Cliq&apos;s Cancel all. Open positions are not touched.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="cancel-all-confirm" className="text-body-sm">
                Type <span className="font-mono font-semibold">{CANCEL_ALL_PHRASE}</span> to confirm
              </Label>
              <Input id="cancel-all-confirm" autoComplete="off" value={cancelAllText} onChange={(e) => setCancelAllText(e.target.value)} />
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel className="min-h-11 sm:min-h-0">Keep orders</AlertDialogCancel>
              <AlertDialogAction
                className={cn(buttonVariants({ variant: "destructive" }), "min-h-11 sm:min-h-0")}
                disabled={cancelAllText.trim().toUpperCase() !== CANCEL_ALL_PHRASE}
                onClick={() => void confirmCancelAll()}
              >
                Cancel all
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <Dialog open={modifyTarget !== null} onOpenChange={(v) => !v && setModifyTarget(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Modify order</DialogTitle>
              <DialogDescription>{modifyTarget ? orderSummary(modifyTarget) : DASH}</DialogDescription>
            </DialogHeader>
            {modifyTarget && (
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitModify();
                }}
              >
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="modify-qty">Quantity</Label>
                    <Input id="modify-qty" inputMode="numeric" value={draft.quantity} onChange={(e) => setDraft((d) => ({ ...d, quantity: e.target.value }))} />
                  </div>
                  {needsPrice(modifyTarget.orderType) && (
                    <div className="space-y-1.5">
                      <Label htmlFor="modify-price">Price</Label>
                      <Input id="modify-price" inputMode="decimal" value={draft.price} onChange={(e) => setDraft((d) => ({ ...d, price: e.target.value }))} />
                    </div>
                  )}
                  {needsTrigger(modifyTarget.orderType) && (
                    <div className="space-y-1.5">
                      <Label htmlFor="modify-trigger">Trigger price</Label>
                      <Input id="modify-trigger" inputMode="decimal" value={draft.trigger} onChange={(e) => setDraft((d) => ({ ...d, trigger: e.target.value }))} />
                    </div>
                  )}
                </div>
                <p className="text-body-sm text-muted-foreground">Quantity is in units, as the order book shows it. Dhan rejects a quantity that is not a whole number of lots.</p>
                {modifyError && (
                  <p role="alert" className="text-body-sm text-destructive">
                    {modifyError}
                  </p>
                )}
                <DialogFooter>
                  <Button type="button" variant="outline" className="min-h-11 sm:min-h-0" onClick={() => setModifyTarget(null)}>
                    Close
                  </Button>
                  <Button type="submit" className="min-h-11 sm:min-h-0" disabled={busyId !== null && busyId === modifyTarget.orderId}>
                    {busyId === modifyTarget.orderId ? <Loader2 className="animate-spin" aria-hidden /> : null} Send modify
                  </Button>
                </DialogFooter>
              </form>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </TooltipProvider>
  );
}
