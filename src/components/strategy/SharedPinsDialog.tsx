import { Columns3 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatDateIST, formatNumberIN, formatTimeIST } from "@/lib/options";
import { PIN_ORIGIN_LABEL, pinLegs, type ComparePin } from "@/lib/strategyLab/compare";
import { cn } from "@/lib/utils";

export interface SharedPinsDialogProps {
  /** Pins carried by the link (&cmp=). */
  incoming: ComparePin[];
  /** The user's own pins, which accepting replaces. */
  current: ComparePin[];
  lotSizeFor: (symbol: string, expiry: string) => number;
  onAccept: () => void;
  onDecline: () => void;
}

/**
 * The gate in front of shared compare pins: shows what the link carries and what it would replace.
 * Nothing is written until the user accepts.
 */
export function SharedPinsDialog({ incoming, current, lotSizeFor, onAccept, onDecline }: SharedPinsDialogProps) {
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onDecline())}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Columns3 className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> Compare pins in this link
          </DialogTitle>
          <DialogDescription>
            The link carries {incoming.length} pinned strateg{incoming.length === 1 ? "y" : "ies"} with the sender's entry prices. Review them before they go into your Compare panel.
          </DialogDescription>
        </DialogHeader>
        <ul className="space-y-2" aria-label="Pins in the link">
          {incoming.map((pin) => {
            const legs = pinLegs(pin, lotSizeFor);
            return (
              <li key={pin.id} className="rounded-[12px] border border-border px-3 py-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="min-w-0 truncate text-body font-semibold text-foreground">{pin.name}</p>
                  <Badge variant="neutral">{PIN_ORIGIN_LABEL[pin.origin]}</Badge>
                </div>
                <p className="text-body-sm text-muted-foreground">
                  {pin.symbol} · {legs.length} leg{legs.length === 1 ? "" : "s"} · priced {formatDateIST(pin.pinnedAt)} {formatTimeIST(pin.pinnedAt)}
                </p>
                <ul className="mt-1 space-y-0.5 font-num text-body-sm tabular-nums">
                  {legs.slice(0, 6).map((l) => (
                    <li key={l.id}>
                      <span className={cn("font-semibold", l.side === "BUY" ? "text-bullish" : "text-bearish")}>{l.side === "BUY" ? "B" : "S"}</span> {l.lots}× {l.type === "FUT" ? "FUT" : `${formatNumberIN(l.strike)} ${l.type}`}{" "}
                      <span className="text-muted-foreground">
                        {formatDateIST(l.expiry)} @ {formatNumberIN(l.premium, 2)}
                      </span>
                    </li>
                  ))}
                  {legs.length > 6 ? <li className="text-muted-foreground">+{legs.length - 6} more</li> : null}
                </ul>
              </li>
            );
          })}
        </ul>
        <p className="text-body-sm text-muted-foreground" role="note">
          {current.length > 0
            ? `Accepting replaces your ${current.length} pinned strateg${current.length === 1 ? "y" : "ies"}: ${current.map((p) => p.name).join(", ")}.`
            : "You have no pins yet, so nothing of yours is replaced."}
        </p>
        <DialogFooter className="gap-2">
          <Button type="button" variant="ghost" onClick={onDecline}>
            {current.length > 0 ? "Keep my pins" : "Not now"}
          </Button>
          <Button type="button" onClick={onAccept}>
            {current.length > 0 ? "Replace and compare" : "Pin and compare"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
