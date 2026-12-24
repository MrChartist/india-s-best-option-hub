import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowUpRight, CheckCircle2, Minus, NotebookPen, Plus, ShoppingBasket, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { calcCharges, formatDateIST, formatINR, formatStrike, formatTimeIST, getBrokerPreset, getContractSpec, istDateString, MINUS, BROKER_PRESETS } from "@/lib/options";
import { PreviewLine, SideTabs } from "@/components/order-ticket";
import { useDefaultChargesBroker } from "@/hooks/useDefaultChargesBroker";
import { basketNetPremium, groupBySymbol, type BasketGroup, type BasketLeg, type BasketSent, type SendTarget } from "./basket";

export interface BasketDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  legs: BasketLeg[];
  onChange: (legs: BasketLeg[]) => void;
  lotSizeFor: (symbol: string, expiry: string) => number;
  /** Hand a group's legs to the Strategy Builder (replace / append) or Paper Trading. */
  onSend: (target: SendTarget, legs: BasketLeg[]) => void;
  /** Last hand-off, shown as a confirmation once the basket has been cleared. */
  lastSent?: BasketSent | null;
}

const TARGET_LABEL: Record<SendTarget, string> = {
  builder: "the Strategy Builder",
  append: "the current strategy",
  paper: "Paper Trading",
};

function NetAmount({ net, className }: { net: number; className?: string }) {
  return (
    <span className={cn("font-bold tabular-nums", net >= 0 ? "text-bullish" : "text-bearish", className)}>
      {formatINR(Math.abs(net), { decimals: 0 })} {net >= 0 ? "credit" : "debit"}
    </span>
  );
}

const MAX_LOTS = 500;
const clampBasketLots = (v: number) => Math.max(1, Math.min(MAX_LOTS, Math.round(v)));

/**
 * Lots field with a local draft (same pattern as the Strategy Builder's LotsInput): the field may be empty
 * while the user retypes it. Valid values (1 or more) apply as typed; a blank or invalid field snaps back to
 * the current lots on blur or Enter.
 */
function LotsField({ lots, onCommit, className }: { lots: number; onCommit: (lots: number) => void; className?: string }) {
  const [text, setText] = useState(String(lots));
  // Follow outside changes (stepper buttons, clamping) without clobbering a matching draft.
  useEffect(() => {
    setText((t) => (Number(t) === lots ? t : String(lots)));
  }, [lots]);
  const valid = (t: string) => t.trim() !== "" && Number.isFinite(Number(t)) && Number(t) >= 1;
  const settle = () => {
    if (!valid(text)) return setText(String(lots));
    const next = clampBasketLots(Number(text));
    setText(String(next));
    if (next !== lots) onCommit(next);
  };
  return (
    <input
      type="number"
      inputMode="numeric"
      min={1}
      max={MAX_LOTS}
      value={text}
      onChange={(e) => {
        const t = e.target.value;
        setText(t);
        if (valid(t)) {
          const next = clampBasketLots(Number(t));
          if (next !== lots) onCommit(next);
        }
      }}
      onBlur={settle}
      onKeyDown={(e) => {
        if (e.key === "Enter") settle();
      }}
      className={className}
      aria-label="Lots"
    />
  );
}

export function BasketDrawer({ open, onOpenChange, legs, onChange, lotSizeFor, onSend, lastSent }: BasketDrawerProps) {
  const groups = useMemo(() => groupBySymbol(legs, lotSizeFor), [legs, lotSizeFor]);
  const net = useMemo(() => basketNetPremium(legs, lotSizeFor), [legs, lotSizeFor]);
  const setLots = (i: number, lots: number) => onChange(legs.map((l, j) => (j === i ? { ...l, lots: clampBasketLots(lots) } : l)));
  const flip = (i: number) => onChange(legs.map((l, j) => (j === i ? { ...l, side: l.side === "BUY" ? "SELL" : "BUY" } : l)));
  const remove = (i: number) => onChange(legs.filter((_, j) => j !== i));
  const multi = groups.length > 1;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
        <SheetHeader className="hairline-b px-4 pb-3 pt-3.5 pr-12">
          <SheetTitle className="flex items-center gap-2">
            <ShoppingBasket className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Basket
            <Badge variant="neutral" className="normal-case">
              {legs.length} {legs.length === 1 ? "leg" : "legs"}
            </Badge>
          </SheetTitle>
          <SheetDescription className="text-body-sm">
            Legs are priced at mid (or LTP when there is no two-sided quote) and saved on this device. Send a group to the Strategy Builder for payoff, POP and margin, or to Paper Trading to practise.
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 space-y-4 overflow-y-auto bg-surface px-3 py-3">
          {legs.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-8 text-center text-muted-foreground">
              {lastSent ? (
                <>
                  <CheckCircle2 className="h-9 w-9 text-bullish" aria-hidden="true" />
                  <p className="text-headline text-foreground">Sent to {TARGET_LABEL[lastSent.target]}</p>
                  <p className="max-w-[280px] text-body-sm">
                    {lastSent.count} {lastSent.count === 1 ? "leg" : "legs"} ({lastSent.symbols.join(", ")}) at {formatTimeIST(lastSent.at)} IST. The basket was cleared so the next idea starts fresh.
                  </p>
                </>
              ) : (
                <>
                  <ShoppingBasket className="h-9 w-9 opacity-40" aria-hidden="true" />
                  <p className="text-headline text-foreground">Your basket is empty</p>
                  <p className="max-w-[260px] text-body-sm">Use the B / S buttons beside the strike, the right-click menu, or focus a row and press A / Shift+A.</p>
                </>
              )}
            </div>
          ) : (
            <>
              {multi && (
                <div role="alert" className="flex items-start gap-2 rounded-[14px] border border-border px-3 py-2 text-[13px] text-warning">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <p>
                    <span className="font-semibold">{groups.length} underlyings in one basket.</span> A strategy works on one underlying, so each group below opens on its own.
                  </p>
                </div>
              )}
              {groups.map((g) => (
                <GroupCard key={g.symbol} group={g} lotSizeFor={lotSizeFor} onLots={setLots} onFlip={flip} onRemove={remove} onSend={onSend} />
              ))}
            </>
          )}
        </div>

        <SheetFooter className="hairline-t flex-col gap-2 px-4 py-3 sm:flex-col sm:space-x-0">
          <div className="flex items-center justify-between text-body">
            <span className="text-muted-foreground">{multi ? "Net premium, all groups" : "Net premium"}</span>
            <NetAmount net={net} />
          </div>
          <p className="text-body-sm text-muted-foreground">Before brokerage, STT and other charges. Data for education and research. Not investment advice.</p>
          <Button variant="outline" onClick={() => onChange([])} disabled={legs.length === 0}>
            <Trash2 /> Clear basket
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

interface GroupCardProps {
  group: BasketGroup;
  lotSizeFor: (symbol: string, expiry: string) => number;
  onLots: (i: number, lots: number) => void;
  onFlip: (i: number) => void;
  onRemove: (i: number) => void;
  onSend: (target: SendTarget, legs: BasketLeg[]) => void;
}

function GroupCard({ group, lotSizeFor, onLots, onFlip, onRemove, onSend }: GroupCardProps) {
  const headingId = `basket-group-${group.symbol}`;
  return (
    <section aria-labelledby={headingId} className="space-y-1.5">
      <header className="flex items-center justify-between gap-2 px-3">
        <h3 id={headingId} className="text-headline">
          {group.symbol}
          <span className="ml-1.5 text-body-sm font-normal text-muted-foreground">
            {group.legs.length} {group.legs.length === 1 ? "leg" : "legs"}
          </span>
        </h3>
        <span className="text-body-sm">
          <span className="text-muted-foreground">Subtotal </span>
          <NetAmount net={group.net} />
        </span>
      </header>
      {/* Grouped inset list (System Settings): one box, hairline rows. */}
      <ul className="divide-y divide-separator overflow-hidden rounded-tile border border-separator bg-card shadow-card">
        {group.items.map(({ leg: l, index: i }) => {
          const lot = lotSizeFor(l.symbol, l.expiry);
          const legLabel = `${l.symbol} ${l.strike} ${l.type}`;
          return (
            // No side in the key: flipping B/S must keep the row (and keyboard focus on the side button) mounted.
            <li key={`${l.expiry}-${l.strike}-${l.type}-${i}`} className="px-3 py-2">
              <div className="flex items-center gap-2">
                <SideTabs
                  size="sm"
                  side={l.side}
                  onSide={(sd) => sd !== l.side && onFlip(i)}
                  label={`Side for ${legLabel}`}
                  className="w-[6.75rem] shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-headline tabular-nums">
                    {formatStrike(l.strike)} <span className={l.type === "CE" ? "text-bearish" : "text-bullish"}>{l.type}</span>
                  </p>
                  <p className="text-body-sm tabular-nums text-muted-foreground">
                    {formatDateIST(l.expiry)} · {formatINR(l.premium)} {l.iv ? `· IV ${(l.iv * 100).toFixed(1)}%` : ""}
                  </p>
                </div>
                <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-bearish" onClick={() => onRemove(i)} aria-label={`Remove ${legLabel}`}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2">
                {/* macOS stepper: one bezel, minus / value / plus. */}
                <div className="flex items-center gap-2" role="group" aria-label={`Lots for ${legLabel}`}>
                  <div className="flex h-7 items-center rounded-pill bg-control shadow-control [@media(pointer:coarse)]:h-9">
                    <Button variant="ghost" size="icon" className="h-7 w-7 rounded-r-none" onClick={() => onLots(i, l.lots - 1)} aria-label="Fewer lots" disabled={l.lots <= 1}>
                      <Minus className="!size-3" />
                    </Button>
                    <LotsField
                      lots={l.lots}
                      onCommit={(n) => onLots(i, n)}
                      className="h-7 w-10 border-x border-separator [@media(pointer:coarse)]:h-9 bg-transparent text-center text-body tabular-nums [appearance:textfield] focus:shadow-focus focus:outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    />
                    <Button variant="ghost" size="icon" className="h-7 w-7 rounded-l-none" onClick={() => onLots(i, l.lots + 1)} aria-label="More lots">
                      <Plus className="!size-3" />
                    </Button>
                  </div>
                  <span className="text-body-sm tabular-nums text-muted-foreground">× {lot || "—"} qty</span>
                </div>
                <span className={cn("text-body font-semibold tabular-nums", l.side === "SELL" ? "text-bullish" : "text-bearish")}>
                  {l.side === "SELL" ? "+" : MINUS}
                  {formatINR(l.premium * l.lots * (lot || 0), { decimals: 0 })}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      <GroupPreview group={group} lotSizeFor={lotSizeFor} />
      <div className="grid grid-cols-2 gap-1.5 pt-1">
        <Button className="col-span-2" onClick={() => onSend("builder", group.legs)}>
          Open in builder <ArrowUpRight />
        </Button>
        <Button variant="outline" className="h-auto min-h-7 whitespace-normal py-1 leading-tight" onClick={() => onSend("append", group.legs)} title="Add these legs to the strategy already open in the builder">
          <Plus /> Add to current strategy
        </Button>
        <Button variant="outline" className="h-auto min-h-7 whitespace-normal py-1 leading-tight" onClick={() => onSend("paper", group.legs)}>
          <NotebookPen /> Paper trade
        </Button>
      </div>
    </section>
  );
}

/** The ticket's compact preview for a group: premium in or out, approx. charges for your broker, lots. */
function GroupPreview({ group, lotSizeFor }: { group: BasketGroup; lotSizeFor: (symbol: string, expiry: string) => number }) {
  const [brokerId] = useDefaultChargesBroker();
  const broker = getBrokerPreset(brokerId) ?? BROKER_PRESETS[0];
  const fills = group.legs
    .map((l) => ({ type: l.type, side: l.side, price: l.premium, qty: l.lots * (lotSizeFor(l.symbol, l.expiry) || 0), exchange: getContractSpec(l.symbol)?.exchange ?? ("NSE" as const) }))
    .filter((f) => f.qty > 0 && f.price > 0);
  const charges = fills.length ? calcCharges(fills, { broker, onDate: istDateString() }).total : NaN;
  const lots = group.legs.reduce((a, l) => a + l.lots, 0);
  return (
    <PreviewLine
      className="px-3"
      label={`${group.symbol} basket preview`}
      items={[
        { label: group.net >= 0 ? "Premium in" : "Premium out", value: formatINR(Math.abs(group.net), { decimals: 0 }), tone: group.net >= 0 ? "bullish" : "bearish" },
        { label: `Charges approx. (${broker.name})`, value: Number.isFinite(charges) ? formatINR(charges, { decimals: 0 }) : "—", title: "Entry charges only: brokerage, STT, exchange, SEBI, stamp and GST" },
        { label: "Lots", value: String(lots) },
        { label: "Margin", value: "in the builder", title: "Open in builder for the SPAN-style margin, payoff and POP" },
      ]}
    />
  );
}
