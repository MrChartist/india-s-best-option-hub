/**
 * Confirmation for moving Tracked rows into the paper account: the rows with their entry prices and
 * estimated charges, the paper funds before and after, and the rows that cannot be moved (and why).
 */
import { useMemo } from "react";
import { AlertTriangle, Wallet } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatINR, formatNumberIN, formatStrike } from "@/lib/options";
import type { TrackedPosition } from "@/lib/positionStore";
import { cn } from "@/lib/utils";
import { planMoveToPaper } from "./moveToPaper";

const TOUCH = "h-11 sm:h-9";

function Contract({ p }: { p: TrackedPosition }) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1.5 font-semibold">
      <Badge variant={p.action === "BUY" ? "bullish" : "bearish"}>{p.action}</Badge>
      <span className="break-words">
        {p.symbol} {formatStrike(p.strike)} {p.type}
      </span>
    </span>
  );
}

export function MoveToPaperDialog({
  rows,
  open,
  onOpenChange,
  onConfirm,
  spots,
  now,
}: {
  rows: TrackedPosition[];
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onConfirm: () => void;
  spots?: Record<string, number>;
  now?: Date;
}) {
  // Re-plan each time the dialog opens so charges and funds reflect the paper account right now.
  const plan = useMemo(() => (open ? planMoveToPaper(rows, { spots, now }) : null), [open, rows, spots, now]);
  if (!plan) return null;
  const n = plan.bookable.length;
  const negative = plan.after.available < 0;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Move to paper account</DialogTitle>
          <DialogDescription>
            {n > 0
              ? `${n} position${n === 1 ? " is" : "s are"} moved from Tracked into Paper trading, booked at the entry price with charges. You can undo this for 10 seconds.`
              : "None of these positions can be booked into the paper account."}
          </DialogDescription>
        </DialogHeader>

        {n > 0 ? (
          <section aria-label="Positions to move" className="space-y-2">
            <ul className="divide-y divide-separator rounded-tile border border-separator">
              {plan.bookable.map(({ position: p, charges, alreadyBooked }) => (
                <li key={p.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 px-3 py-2 text-body-sm">
                  <div className="min-w-0">
                    <Contract p={p} />
                    <div className="text-micro text-muted-foreground">
                      {p.lots} lot{p.lots === 1 ? "" : "s"} × {p.lotSize}
                    </div>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-3 text-right font-num tabular-nums">
                    <dt className="text-micro text-muted-foreground">Entry</dt>
                    <dt className="text-micro text-muted-foreground">Charges</dt>
                    <dd>{formatNumberIN(p.entryPrice, 2)}</dd>
                    <dd>{alreadyBooked ? <span className="text-muted-foreground">already booked</span> : formatINR(charges)}</dd>
                  </dl>
                </li>
              ))}
            </ul>
            <dl className="grid grid-cols-2 gap-2 rounded-tile border border-separator bg-surface/60 p-3 text-body-sm sm:grid-cols-3">
              <div>
                <dt className="text-label text-muted-foreground">Est. charges</dt>
                <dd className="font-num tabular-nums text-bearish">{formatINR(-plan.totalCharges)}</dd>
              </div>
              <div>
                <dt className="text-label text-muted-foreground">Paper cash</dt>
                <dd className="font-num tabular-nums">
                  {formatINR(plan.before.cash, { decimals: 0 })} → <span className="font-semibold">{formatINR(plan.after.cash, { decimals: 0 })}</span>
                </dd>
              </div>
              <div>
                <dt className="text-label text-muted-foreground">Free funds after (approx.)</dt>
                <dd className={cn("font-num font-semibold tabular-nums", negative && "text-bearish")}>{formatINR(plan.after.available, { decimals: 0 })}</dd>
              </div>
            </dl>
            {plan.newAccount ? (
              <p className="flex items-start gap-2 text-body-sm text-muted-foreground">
                <Wallet className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> No paper account yet: one is opened with {formatINR(plan.before.cash, { decimals: 0 })}.
              </p>
            ) : null}
            {negative ? (
              <p role="note" className="flex items-start gap-2 text-body-sm text-warning">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> Free paper funds go below zero. Open positions are booked without a funds check, but new paper orders will be refused until funds recover.
              </p>
            ) : null}
          </section>
        ) : null}

        {plan.blocked.length > 0 ? (
          <section aria-label="Positions that stay in Tracked" className="space-y-1.5">
            <h3 className="text-label text-muted-foreground">
              Stay in Tracked ({plan.blocked.length})
            </h3>
            <ul className="divide-y divide-separator rounded-tile border border-warning/30 bg-wash-warning/40">
              {plan.blocked.map(({ position: p, reason }) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 text-body-sm">
                  <Contract p={p} />
                  <span className="text-warning">{reason}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="outline" className={TOUCH} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" className={TOUCH} disabled={n === 0} onClick={onConfirm}>
            <Wallet aria-hidden="true" /> Move {n} to paper
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
