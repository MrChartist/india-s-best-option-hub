/** Quiet board-level messages: the one sample-data note and the undo bar. */
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { UndoEntry } from "./useBoardController";

function list(titles: string[]): string {
  if (titles.length <= 1) return titles.join("");
  return `${titles.slice(0, -1).join(", ")} and ${titles[titles.length - 1]}`;
}

/** One note per board instead of a Sample tag on every tile (docs/DESIGN.md). */
export function BoardSourceNote({ titles }: { titles: string[] }) {
  if (titles.length === 0) return null;
  const unique = Array.from(new Set(titles));
  return (
    <p className="text-body-sm text-muted-foreground" data-testid="board-source-note">
      Sample data in {list(unique)}. Live feeds are not reachable, so {unique.length === 1 ? "this widget shows" : "these widgets show"} illustrative numbers, not market data.
    </p>
  );
}

export function UndoBar({ entry, onUndo, onDismiss }: { entry: UndoEntry | null; onUndo: () => void; onDismiss: () => void }) {
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] z-40 flex justify-center px-4 lg:bottom-6">
      {entry ? (
        <div className="pointer-events-auto flex max-w-full items-center gap-2 rounded-pill border border-border bg-popover py-1.5 pl-4 pr-1.5 text-body shadow-float motion-safe:animate-in motion-safe:fade-in">
          <span className="min-w-0 truncate">{entry.message}</span>
          <Button type="button" variant="outline" size="pill" onClick={onUndo}>
            Undo
          </Button>
          <button type="button" onClick={onDismiss} aria-label="Dismiss" className="inline-flex h-8 w-8 items-center justify-center rounded-pill text-muted-foreground hover:bg-control-track focus-visible:shadow-focus focus-visible:outline-none">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
