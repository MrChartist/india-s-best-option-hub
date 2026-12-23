/**
 * Paper order ticket: a mini chain to pick the contract, then Buy / Sell tabs, order type (Market,
 * Limit, SL, SL-M) with a price ladder, lots, product and validity, the Protect section (stop,
 * target, trailing stop, move to cost, time exit), a live preview and one submit button labelled
 * with what it does. Built on the shared pieces in src/components/order-ticket.
 */
import { useEffect, useId, useMemo, useState } from "react";
import { AlertTriangle, Clock, ShieldAlert, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  BROKER_PRESETS,
  calcCharges,
  estimateMargin,
  formatDateIST,
  formatINR,
  formatNumberIN,
  formatPct,
  getBrokerPreset,
  getContractSpec,
  getExpiries,
  getLotSize,
  getStrikeStep,
  istDateString,
  type Leg,
  type OptionType,
  type Side,
} from "@/lib/options";
import { marketFillPrice, quoteMid, type GuardResult, type OrderInput, type OrderType, type ProductType, type Quote, type Validity } from "@/lib/paperTrading";
import { cn } from "@/lib/utils";
import { feedSourceToQuote, type FeedSnapshot } from "@/components/positions/helpers";
import { SourceBadge } from "@/components/positions/ui";
import { useBrokerMargin } from "@/hooks/useBrokerMargin";
import {
  EMPTY_EXITS,
  LotsStepper,
  PreviewLine,
  PriceLadder,
  ProtectSection,
  Segmented,
  SideTabs,
  SubmitButton,
  expiryBreakeven,
  freezeNote,
  limitNote,
  maxAffordableLots,
  resolveExits,
  rupees,
  sideKeyHandler,
  submitLabel,
  triggerNote,
  type ExitDraft,
  type PreviewItem,
} from "@/components/order-ticket";

const PAPER_SYMBOLS = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX", "BANKEX", "RELIANCE", "HDFCBANK", "ICICIBANK", "INFY", "TCS", "SBIN", "AXISBANK", "KOTAKBANK", "LT", "ITC", "BHARTIARTL", "BAJFINANCE", "MARUTI"];

export type TicketOrder = Omit<OrderInput, "context">;

const SKELETON_ROWS = ["s1", "s2", "s3", "s4", "s5", "s6"];

const ORDER_TYPES: Array<{ value: OrderType; label: string; title: string }> = [
  { value: "MARKET", label: "Market", title: "Fill now at mid plus slippage" },
  { value: "LIMIT", label: "Limit", title: "Fill at your price or better" },
  { value: "SL", label: "SL", title: "Stop-limit: when the trigger is hit, rest a limit order" },
  { value: "SL-M", label: "SL-M", title: "Stop-market: when the trigger is hit, fill at market" },
];

/** "22 Dec 2026 · weekly · 4d"; `short` drops the year for the closed select. */
function expiryLabel(e: { date: string; type: string; dte: number }, short = false): string {
  const date = formatDateIST(e.date);
  return `${short ? date.replace(/ \d{4}$/, "") : date} · ${e.type} · ${e.dte === 0 ? "today" : `${e.dte}d`}`;
}

function quoteOf(feed: FeedSnapshot | undefined, strike: number, type: OptionType): Quote | null {
  if (!feed || !feed.expiryMatch) return null;
  const row = feed.chain.find((r) => r.strikePrice === strike);
  const leg = row ? (type === "CE" ? row.ce : row.pe) : undefined;
  if (!leg) return null;
  return { bid: leg.bidPrice || 0, ask: leg.askPrice || 0, ltp: leg.ltp || 0, source: feed.source };
}

export interface OrderTicketProps {
  symbol: string;
  onSymbol: (s: string) => void;
  expiry: string;
  onExpiry: (e: string) => void;
  feed: FeedSnapshot | undefined;
  slippagePct: number;
  allowSampleFills: boolean;
  brokerId: string;
  /** Capital the max-loss percentage is measured against (equity). */
  capital: number;
  /** Free funds (cash − margin), for the "max affordable" lots chip. */
  available?: number;
  maxRiskPct: number;
  beginnerMode: boolean;
  /** Guardrail check for an order at an expected fill price with the declared max loss. */
  guard: (input: TicketOrder, price: number, maxLoss: number | null) => GuardResult;
  /** True when selling this contract would open or add to a naked short. */
  wouldBeNaked: (input: TicketOrder) => boolean;
  /** True when the order only reduces an open position (no new margin). */
  isReducing?: (input: TicketOrder) => boolean;
  onPlace: (input: TicketOrder, quote: Quote | null, maxLoss: number | null) => boolean;
  /** "sheet": scrolling body with the submit bar pinned below it (phones' bottom sheet). */
  layout?: "inline" | "sheet";
  initialSide?: Side;
}

export function OrderTicket({
  symbol,
  onSymbol,
  expiry,
  onExpiry,
  feed,
  slippagePct,
  allowSampleFills,
  brokerId,
  capital,
  available,
  maxRiskPct,
  beginnerMode,
  guard,
  wouldBeNaked,
  isReducing,
  onPlace,
  layout = "inline",
  initialSide = "BUY",
}: OrderTicketProps) {
  const uid = useId();
  const expiries = useMemo(() => getExpiries(symbol, new Date(), 8), [symbol]);
  const expiryRow = expiries.find((e) => e.date === expiry);
  const [strike, setStrike] = useState<number>(NaN);
  const [type, setType] = useState<OptionType>("CE");
  const [side, setSideRaw] = useState<Side>(initialSide);
  const [lots, setLots] = useState(1);
  const [orderType, setOrderType] = useState<OrderType>("MARKET");
  const [product, setProduct] = useState<ProductType>("NRML");
  const [validity, setValidity] = useState<Validity>("DAY");
  const [limitText, setLimitText] = useState("");
  const [triggerText, setTriggerText] = useState("");
  const [exits, setExits] = useState<ExitDraft>(EMPTY_EXITS);
  const [maxLossText, setMaxLossText] = useState("");

  const chain = useMemo(() => (feed?.expiryMatch ? [...feed.chain].sort((a, b) => a.strikePrice - b.strikePrice) : []), [feed]);
  const spot = feed?.spot ?? NaN;
  const step = getStrikeStep(symbol);
  const spec = getContractSpec(symbol);
  const tick = spec?.tickSize ?? 0.05;
  const atm = useMemo(() => {
    if (!chain.length || !(spot > 0)) return NaN;
    return chain.reduce((best, r) => (Math.abs(r.strikePrice - spot) < Math.abs(best - spot) ? r.strikePrice : best), chain[0].strikePrice);
  }, [chain, spot]);

  // Reset strike to ATM when the chain changes contract.
  useEffect(() => {
    setStrike(NaN);
  }, [symbol, expiry]);
  const activeStrike = Number.isFinite(strike) && chain.some((r) => r.strikePrice === strike) ? strike : atm;

  const strikesView = useMemo(() => {
    const i = chain.findIndex((r) => r.strikePrice === atm);
    if (i < 0) return chain.slice(0, 15);
    return chain.slice(Math.max(0, i - 7), i + 8);
  }, [chain, atm]);

  const lotSize = getLotSize(symbol, expiry || undefined) ?? 0;
  const quote = Number.isFinite(activeStrike) ? quoteOf(feed, activeStrike, type) : null;
  const mid = quoteMid(quote);
  const limit = Number(limitText);
  const trigger = Number(triggerText);
  const isSample = feed?.source === "sample";
  const blockedSample = isSample && !allowSampleFills;
  const needsLimit = orderType === "LIMIT" || orderType === "SL";
  const needsTrigger = orderType === "SL" || orderType === "SL-M";

  const broker = getBrokerPreset(brokerId) ?? BROKER_PRESETS[0];
  const maxLoss = maxLossText.trim() ? Number(maxLossText) : null;
  const maxLossValid = maxLoss !== null && Number.isFinite(maxLoss) && maxLoss > 0 ? maxLoss : null;
  const maxLossPct = maxLossValid !== null && capital > 0 ? (maxLossValid / capital) * 100 : NaN;

  // Expected entry: market fill, the limit, or (stop-market) the trigger.
  const entryFor = (sd: Side) => (orderType === "MARKET" ? marketFillPrice(quote, sd, slippagePct) : needsLimit ? (limit > 0 ? limit : NaN) : trigger > 0 ? trigger : NaN);
  const entry = entryFor(side);
  const basis = { side, entry, lotSize, lots, tick };
  const resolved = resolveExits(exits, basis);

  const orderFor = (sd: Side): TicketOrder => ({
    symbol,
    expiry,
    strike: activeStrike,
    type,
    side: sd,
    lots,
    lotSize,
    orderType,
    limitPrice: needsLimit ? limit : undefined,
    triggerPrice: needsTrigger ? trigger : undefined,
    product,
    validity: needsTrigger ? "DAY" : validity,
    ...resolved.exits,
    origin: "ticket",
  });

  const sellNaked = beginnerMode && Number.isFinite(activeStrike) && lots > 0 && wouldBeNaked(orderFor("SELL"));
  const sellReason = sellNaked ? "Beginner mode: selling needs a long of the same type to hedge it." : undefined;
  const setSide = (s: Side) => setSideRaw(s === "SELL" && sellNaked ? "BUY" : s);
  useEffect(() => {
    if (sellNaked && side === "SELL") setSideRaw("BUY");
  }, [sellNaked, side]);

  const est = useMemo(() => {
    const px = entry;
    if (!(px > 0) || !(lots > 0) || !(lotSize > 0) || !Number.isFinite(activeStrike)) return null;
    const qty = lots * lotSize;
    const exchange = spec?.exchange ?? "NSE";
    const ch = calcCharges([{ type, side, price: px, qty, exchange }], { broker, onDate: istDateString() });
    const m = side === "SELL" && spot > 0 ? estimateMargin([{ symbol, type, side, strike: activeStrike, expiry, lots, lotSize, premium: px }], { spot }) : null;
    return { px, qty, value: px * qty, charges: ch.total, margin: m?.fundsRequired ?? NaN, elm: m?.elmExpiryDay ?? 0 };
  }, [entry, lots, lotSize, activeStrike, type, side, broker, spot, symbol, expiry, spec?.exchange]);
  const g = est ? guard(orderFor(side), est.px, maxLossValid) : null;
  const reducing = !!est && !!isReducing?.(orderFor(side));

  // Dhan's exact margin for a sell, when the proxy has Dhan credentials (estimate otherwise).
  const marginLegs = useMemo<Leg[]>(
    () => (side === "SELL" && !reducing && est && Number.isFinite(activeStrike) ? [{ symbol, type, side, strike: activeStrike, expiry, lots, lotSize, premium: est.px }] : []),
    [side, reducing, est, activeStrike, symbol, type, expiry, lots, lotSize],
  );
  const dhan = useBrokerMargin(marginLegs, { enabled: marginLegs.length > 0 });
  const dhanMargin = dhan.status === "ok" && dhan.quote?.total != null ? dhan.quote.total : null;

  // One lot's cost for "max affordable": premium + charges for a buy, margin for a sell.
  const perLot = est && lots > 0 ? (side === "BUY" ? (est.value + est.charges) / lots : Number.isFinite(est.margin) ? est.margin / lots : NaN) : NaN;
  const maxLots = available !== undefined ? maxAffordableLots(available, perLot) : undefined;
  const suggested = g && !g.risk.unlimited ? Math.ceil(g.risk.loss) : null;

  const err = !lotSize
    ? "Lot size unknown for this symbol."
    : !(lots > 0)
      ? "Enter lots."
      : !Number.isFinite(activeStrike)
        ? "Pick a strike."
        : needsLimit && !(limit > 0)
          ? "Enter a limit price."
          : needsTrigger && !(trigger > 0)
            ? "Enter a trigger price."
            : orderType === "MARKET" && !quote
              ? "No quote for this strike."
              : orderType === "MARKET" && blockedSample
                ? "Only sample quotes. Turn on sample fills in settings."
                : resolved.errors.length
                  ? resolved.errors[0]
                  : null;

  const label = submitLabel({ side, lots, symbol, strike: activeStrike, type });
  const typeSuffix = orderType === "MARKET" ? "at market" : orderType === "LIMIT" ? `at ${formatNumberIN(limit, 2)} limit` : orderType === "SL" ? `stop ${formatNumberIN(trigger, 2)}` : `stop-market ${formatNumberIN(trigger, 2)}`;
  const blocked = !!g && !g.ok;

  const submit = () => {
    if (err || blocked) return;
    const ok = onPlace(orderFor(side), quote, maxLossValid);
    if (ok) setExits((d) => ({ ...d, sl: "", target: "" }));
  };

  const limitInfo = needsLimit ? limitNote(side, limit, quote) : null;
  const triggerInfo = needsTrigger ? triggerNote(side, trigger, quote?.ltp ?? NaN) : null;
  const freeze = freezeNote(lots, lotSize, spec?.freezeQty, spec?.exchange ?? "NSE");
  const breakeven = est ? expiryBreakeven(type, activeStrike, est.px) : NaN;

  const preview: PreviewItem[] = est
    ? [
        { label: side === "BUY" ? "Premium" : "Premium in", value: rupees(est.value), title: `≈ ${formatNumberIN(est.px, 2)} × ${formatNumberIN(est.qty)} qty` },
        reducing
          ? { label: "Margin", value: "none, closes your position", title: "This order only reduces an open position." }
          : side === "SELL"
          ? dhanMargin !== null
            ? { label: "Margin (Dhan)", value: rupees(dhanMargin) }
            : { label: "Margin approx.", value: Number.isFinite(est.margin) ? rupees(est.margin) : "—", title: est.elm > 0 ? `Includes the 2% extreme-loss margin charged on expiry day (${rupees(est.elm)}).` : "SPAN-style estimate" }
          : { label: "Margin", value: "premium only", title: "Buying an option needs only the premium." },
        { label: `Charges (${broker.name})`, value: rupees(est.charges), title: "Brokerage, STT, exchange, SEBI, stamp and GST for this order" },
        { label: "Breakeven at expiry", value: Number.isFinite(breakeven) ? formatNumberIN(breakeven, 2) : "—", title: `${symbol} level where this ${type} breaks even at expiry (strike ${type === "CE" ? "+" : "−"} premium)` },
      ]
    : [];

  const reasons = g?.blockers ?? [];
  const guardBlock =
    !err && reasons.length ? (
      <ul className="space-y-1 rounded-tile border border-warning/30 bg-wash-warning/60 px-3 py-2 text-body-sm text-foreground" aria-label="Guardrail checks">
        {reasons.map((r) => (
          <li key={r} className="flex items-start gap-1.5">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
            {r}
          </li>
        ))}
      </ul>
    ) : !err && g?.ok ? (
      <p className="flex items-center gap-1.5 text-body-sm text-bullish">
        <ShieldCheck className="h-4 w-4" aria-hidden="true" /> Guardrails passed for this {side === "BUY" ? "buy" : "sell"}.
      </p>
    ) : null;

  const footer = (
    <div className="space-y-1.5">
      <SubmitButton side={side} label={`${label} ${typeSuffix}`} disabled={!!err || blocked || !est} onClick={submit} describedBy={`${uid}-why`} />
      <p id={`${uid}-why`} className="text-center text-body-sm text-muted-foreground" aria-live="polite">
        {err ?? (blocked ? (reasons[0] ?? "Blocked by your guardrails.") : `Paper order · ${product === "MIS" ? "Intraday" : "NRML"} · ${needsTrigger ? "Day" : validity === "IOC" ? "IOC" : "Day"}`)}
      </p>
    </div>
  );

  const body = (
    <>
      {/* The expiry label is the longer one, so it gets the wider column. */}
      <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor={`${uid}-sym`}>Underlying</Label>
          <Select value={symbol} onValueChange={onSymbol}>
            <SelectTrigger id={`${uid}-sym`} className="w-full min-w-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PAPER_SYMBOLS.map((s) => (
                <SelectItem key={s} value={s}>
                  {s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid min-w-0 gap-1.5">
          <Label htmlFor={`${uid}-exp`}>Expiry</Label>
          <Select value={expiry} onValueChange={onExpiry}>
            <SelectTrigger id={`${uid}-exp`} className="w-full min-w-0" title={expiry ? formatDateIST(expiry) : undefined}>
              {/* The closed control drops the year ("22 Dec · weekly · 4d") so it fits; the list and tooltip keep it. */}
              <SelectValue placeholder="Expiry">{expiryRow ? expiryLabel(expiryRow, true) : undefined}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {expiries.map((e) => (
                <SelectItem key={e.date} value={e.date}>
                  {expiryLabel(e)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-body-sm">
        <span className="text-muted-foreground">
          Spot <span className="font-num font-semibold text-foreground tabular-nums">{spot > 0 ? formatNumberIN(spot, 2) : "—"}</span> · lot {lotSize || "—"} · step {step}
        </span>
        {/* A sample chain is already named by the page header's "Sample quotes" tag. */}
        {feed && !feed.loading && !isSample ? <SourceBadge source={feedSourceToQuote(feed.source, feed.isLive)} asOf={feed.asOf} /> : null}
      </div>

      {feed?.loading || !feed ? (
        <div className="space-y-1.5" role="status" aria-busy="true" aria-label="Loading chain">
          {SKELETON_ROWS.map((k) => (
            <Skeleton key={k} className="h-7 w-full" />
          ))}
        </div>
      ) : !strikesView.length ? (
        <p className="rounded-tile bg-control-track px-3 py-4 text-center text-body-sm text-muted-foreground">{feed.expiryMatch ? "No strikes in this chain." : "The chain for this expiry is not available yet."}</p>
      ) : (
        <div className="max-h-[260px] overflow-auto rounded-tile border border-separator">
          <table className="w-full font-num text-body-sm tabular-nums">
            <caption className="sr-only">Mini option chain. Choose a CE or PE price to select that contract.</caption>
            <thead className="sticky top-0 z-10 bg-surface shadow-[inset_0_calc(-1*var(--hairline))_0_hsl(var(--separator-strong))]">
              <tr className="text-label text-muted-foreground">
                <th scope="col" className="px-2 py-1 text-right">CE LTP</th>
                <th scope="col" className="px-2 py-1 text-center">Strike</th>
                <th scope="col" className="px-2 py-1 text-left">PE LTP</th>
              </tr>
            </thead>
            <tbody className="zebra-rows">
              {strikesView.map((r) => {
                const isAtm = r.strikePrice === atm;
                const sel = (t: OptionType) => r.strikePrice === activeStrike && type === t;
                return (
                  <tr key={r.strikePrice} className={cn(isAtm && "bg-wash-brand/55")}>
                    <td className={cn("px-1 py-0.5 text-right", r.strikePrice < spot && "bg-control-track")}>
                      <button
                        type="button"
                        onClick={() => {
                          setStrike(r.strikePrice);
                          setType("CE");
                        }}
                        aria-pressed={sel("CE")}
                        aria-label={`${r.ce.ltp > 0 ? formatNumberIN(r.ce.ltp, 2) : "No LTP"}: select ${r.strikePrice} CE`}
                        className={cn("w-full rounded-chip px-1.5 py-0.5 text-right hover:bg-control-track [@media(pointer:coarse)]:min-h-11 focus-visible:shadow-focus focus-visible:outline-none", sel("CE") && "bg-primary text-primary-foreground hover:bg-primary")}
                      >
                        {r.ce.ltp > 0 ? formatNumberIN(r.ce.ltp, 2) : <span aria-hidden="true">—</span>}
                      </button>
                    </td>
                    <td className={cn("px-2 py-0.5 text-center font-semibold", isAtm && "text-primary-ink")}>{formatNumberIN(r.strikePrice)}</td>
                    <td className={cn("px-1 py-0.5 text-left", r.strikePrice > spot && "bg-control-track")}>
                      <button
                        type="button"
                        onClick={() => {
                          setStrike(r.strikePrice);
                          setType("PE");
                        }}
                        aria-pressed={sel("PE")}
                        aria-label={`${r.pe.ltp > 0 ? formatNumberIN(r.pe.ltp, 2) : "No LTP"}: select ${r.strikePrice} PE`}
                        className={cn("w-full rounded-chip px-1.5 py-0.5 text-left hover:bg-control-track [@media(pointer:coarse)]:min-h-11 focus-visible:shadow-focus focus-visible:outline-none", sel("PE") && "bg-primary text-primary-foreground hover:bg-primary")}
                      >
                        {r.pe.ltp > 0 ? formatNumberIN(r.pe.ltp, 2) : <span aria-hidden="true">—</span>}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="rounded-tile border border-separator bg-surface p-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="font-display text-lead font-semibold">
            {symbol} {Number.isFinite(activeStrike) ? formatNumberIN(activeStrike) : "—"} {type}
          </p>
          <ToggleGroup type="single" value={type} onValueChange={(v) => v && setType(v as OptionType)} aria-label="Option type" size="sm">
            <ToggleGroupItem value="CE">CE</ToggleGroupItem>
            <ToggleGroupItem value="PE">PE</ToggleGroupItem>
          </ToggleGroup>
        </div>
        <dl className="mt-2 grid grid-cols-4 gap-2 text-body-sm">
          {[
            ["Bid", quote?.bid],
            ["Ask", quote?.ask],
            ["LTP", quote?.ltp],
            ["Mid", mid],
          ].map(([k, v]) => (
            <div key={k as string}>
              <dt className="text-label text-muted-foreground">{k as string}</dt>
              <dd className="font-num tabular-nums">{typeof v === "number" && v > 0 ? formatNumberIN(v, 2) : "—"}</dd>
            </div>
          ))}
        </dl>
        {(() => {
          const row = chain.find((r) => r.strikePrice === activeStrike);
          const iv = row ? (type === "CE" ? row.ce.iv : row.pe.iv) : 0;
          return iv > 0 ? <p className="mt-1 text-body-sm text-muted-foreground">IV {formatPct(iv, { decimals: 1 })}</p> : null;
        })()}
      </div>

      <div className="space-y-1.5">
        <SideTabs side={side} onSide={setSide} sellDisabledReason={sellReason} />
        {sellReason ? <p className="text-body-sm text-muted-foreground">{sellReason}</p> : null}
      </div>

      <div className="grid gap-1.5">
        <span id={`${uid}-ot`} className="text-body font-medium">
          Order type
        </span>
        <Segmented<OrderType> value={orderType} onChange={setOrderType} ariaLabelledBy={`${uid}-ot`} options={ORDER_TYPES} />
      </div>
      {needsTrigger ? <PriceLadder label="Trigger price (₹)" value={triggerText} onChange={setTriggerText} quote={quote} tick={tick} note={triggerInfo ? { tone: "warning", text: triggerInfo } : null} /> : null}
      {needsLimit ? <PriceLadder label={orderType === "SL" ? "Limit after trigger (₹)" : "Limit price (₹)"} value={limitText} onChange={setLimitText} quote={quote} tick={tick} note={limitInfo} /> : null}

      <LotsStepper lots={lots} onLots={setLots} lotSize={lotSize} maxLots={maxLots} freezeNote={freeze} />

      <div className="grid grid-cols-2 gap-3">
        <div className="grid min-w-0 gap-1.5">
          <span id={`${uid}-pr`} className="text-body font-medium">
            Product
          </span>
          <Segmented<ProductType>
            value={product}
            onChange={setProduct}
            ariaLabelledBy={`${uid}-pr`}
            options={[
              { value: "MIS", label: "Intraday", title: "MIS: brokers square these off before the close" },
              { value: "NRML", label: "NRML", title: "Carry forward to expiry" },
            ]}
          />
        </div>
        <div className="grid min-w-0 gap-1.5">
          <span id={`${uid}-va`} className="text-body font-medium">
            Validity
          </span>
          <Segmented<Validity>
            value={needsTrigger ? "DAY" : validity}
            onChange={setValidity}
            ariaLabelledBy={`${uid}-va`}
            options={[
              { value: "DAY", label: "Day", title: "An unfilled order lapses at today's close" },
              { value: "IOC", label: "IOC", title: "Fill now or cancel", disabled: needsTrigger },
            ]}
          />
        </div>
      </div>
      {product === "MIS" && !exits.timeOn ? (
        <p className="flex flex-wrap items-center gap-2 text-body-sm text-muted-foreground">
          <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> Brokers square off intraday positions shortly before 15:30.
          <Button type="button" variant="outline" size="pill" onClick={() => setExits((d) => ({ ...d, timeOn: true, time: "15:15" }))}>
            Add 15:15 time exit
          </Button>
        </p>
      ) : null}

      <ProtectSection draft={exits} onDraft={(p) => setExits((d) => ({ ...d, ...p }))} basis={basis} footnote="Exits are run by the paper engine on every quote: in this page, and on the local proxy while it is closed." />

      {isSample ? (
        <p className="flex items-start gap-1.5 rounded-tile border border-warning/30 bg-wash-warning/60 px-3 py-2 text-body-sm text-warning">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {allowSampleFills ? "No live chain. Fills use generated sample quotes and are labelled as such." : "No live chain and sample fills are off, so market orders cannot fill."}
        </p>
      ) : null}

      <div className="space-y-1.5 rounded-tile border border-separator p-3">
        <Label htmlFor={`${uid}-maxloss`} className="flex items-center gap-1.5">
          <ShieldAlert className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          Max loss on this trade (₹) <span className="text-bearish" aria-hidden="true">*</span>
        </Label>
        <div className="flex items-center gap-2">
          <Input
            id={`${uid}-maxloss`}
            type="number"
            inputMode="numeric"
            min={1}
            step={100}
            required
            aria-required="true"
            aria-describedby={`${uid}-maxloss-help`}
            value={maxLossText}
            onChange={(e) => setMaxLossText(e.target.value)}
            placeholder={suggested ? `e.g. ${suggested}` : "Required"}
          />
          {suggested && !maxLossText ? (
            <Button type="button" variant="outline" className="shrink-0" onClick={() => setMaxLossText(String(suggested))}>
              Use {formatINR(suggested, { decimals: 0 })}
            </Button>
          ) : null}
        </div>
        <p id={`${uid}-maxloss-help`} className="text-body-sm text-muted-foreground">
          {maxLossValid !== null ? (
            <>
              <span className={cn("font-num font-semibold tabular-nums", maxLossPct > maxRiskPct ? "text-bearish" : "text-foreground")}>{formatPct(maxLossPct, { decimals: 2 })}</span> of capital · your limit is {maxRiskPct}% ({formatINR((capital * maxRiskPct) / 100, { decimals: 0 })})
            </>
          ) : (
            <>Required before placing. Your limit is {maxRiskPct}% of capital ({formatINR((capital * maxRiskPct) / 100, { decimals: 0 })}). Buys risk the premium unless you set a stop; sells need a stop.</>
          )}
        </p>
      </div>

      {preview.length ? <PreviewLine items={preview} /> : null}
      {est?.elm ? (
        <Badge variant="warning" title={`Includes the 2% extreme-loss margin charged on expiry day (${rupees(est.elm)}).`}>
          incl. expiry-day ELM
        </Badge>
      ) : null}
      {guardBlock}
      <p className="text-body-sm text-muted-foreground">
        Market fills at mid {slippagePct > 0 ? `± ${slippagePct}% slippage` : "(no slippage)"}, rounded to ₹{tick.toFixed(2)} against you. Shortcuts: B buy, S sell.
      </p>
    </>
  );

  if (layout === "sheet") {
    return (
      <div className="flex h-full min-h-0 flex-col" onKeyDown={sideKeyHandler(setSide)} data-testid="order-ticket">
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3">{body}</div>
        <div className="hairline-t shrink-0 bg-card px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</div>
      </div>
    );
  }
  return (
    <div className="space-y-4" onKeyDown={sideKeyHandler(setSide)} data-testid="order-ticket">
      {body}
      {footer}
    </div>
  );
}
