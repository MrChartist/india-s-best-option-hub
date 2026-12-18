/**
 * "Edit exits" for an open paper position: the same editor as the ticket's Protect section, seeded
 * with the position's current stop, target, trailing stop, move-to-cost and time exit. Paper only.
 */
import { useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatNumberIN } from "@/lib/options";
import type { ExitPatch, PaperPosition } from "@/lib/paperTrading";
import { ExitsEditor } from "./ProtectSection";
import { draftFromPosition, exitPatchFor, type ExitDraft } from "./exitDraft";

export function EditExitsPopover({ position, onSave, label }: { position: PaperPosition; onSave: (patch: ExitPatch) => void; label?: string }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<ExitDraft>(() => draftFromPosition(position));
  const long = position.netLots > 0;
  const name = `${position.symbol} ${formatNumberIN(position.strike)} ${position.type}`;
  const { patch, errors } = exitPatchFor(position, draft);
  const dirty = Object.keys(patch).length > 0;
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setDraft(draftFromPosition(position));
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="ghost" size="pill" aria-label={`Edit exits for ${name}`}>
          <SlidersHorizontal aria-hidden="true" /> {label ?? "Edit exits"}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[min(80dvh,560px)] w-[min(24rem,calc(100vw-1.5rem))] overflow-y-auto p-3">
        <p className="mb-2 text-body font-medium">
          Exits for {name} <span className="text-body-sm font-normal text-muted-foreground">({long ? "long" : "short"} {Math.abs(position.netLots)} @ {formatNumberIN(position.avgPrice, 2)})</span>
        </p>
        <ExitsEditor draft={draft} onDraft={(p) => setDraft((d) => ({ ...d, ...p }))} basis={{ side: long ? "BUY" : "SELL", entry: position.avgPrice, lotSize: position.lotSize, lots: Math.abs(position.netLots), checkAt: position.ltp ?? position.avgPrice }} footnote="Paper only. Changing the trailing stop or move-to-cost restarts its ratchet from the next quote." />
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            disabled={!dirty || errors.length > 0}
            onClick={() => {
              onSave(patch);
              setOpen(false);
            }}
          >
            Save exits
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
