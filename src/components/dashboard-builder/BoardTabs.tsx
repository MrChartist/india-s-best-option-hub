/**
 * Board switcher. Tablets and desktops get a segmented tab row (arrow keys move between boards);
 * phones get one button that opens a bottom sheet with every board, reorder buttons and
 * "New board".
 */
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Check, ChevronDown, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { MAX_BOARDS, type BoardsState } from "@/lib/dashboards";
import { cn } from "@/lib/utils";
import { BOARD_PANEL_ID, boardTabId } from "./ids";
import { iconButtonClass } from "./styles";


interface Props {
  state: BoardsState;
  phone: boolean;
  onSwitch: (id: string) => void;
  onMove: (id: string, delta: -1 | 1) => void;
  onNew: () => void;
  /** Controls on the right of the row (edit, add widget, board menu). */
  children?: ReactNode;
}

export function BoardTabs({ state, phone, onSwitch, onMove, onNew, children }: Props) {
  const [sheet, setSheet] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const active = state.boards.find((b) => b.id === state.activeId) ?? state.boards[0];
  const atLimit = state.boards.length >= MAX_BOARDS;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    const i = state.boards.findIndex((b) => b.id === state.activeId);
    const n = state.boards.length;
    const next = e.key === "Home" ? 0 : e.key === "End" ? n - 1 : (i + (e.key === "ArrowRight" ? 1 : -1) + n) % n;
    const id = state.boards[next].id;
    onSwitch(id);
    requestAnimationFrame(() => document.getElementById(boardTabId(id))?.focus());
  };

  return (
    <div className={cn("flex items-center gap-2", !phone && "flex-wrap")}>
      {phone ? (
        <button
          type="button"
          onClick={() => setSheet(true)}
          className="inline-flex min-h-[44px] min-w-0 max-w-full items-center gap-1.5 rounded-pill bg-control-track px-4 text-body font-medium focus-visible:shadow-focus focus-visible:outline-none"
          aria-haspopup="dialog"
          aria-label={`Board: ${active.name}. Switch board`}
        >
          <span className="truncate">{active.name}</span>
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      ) : (
        <div ref={listRef} role="tablist" aria-label="Boards" onKeyDown={onKeyDown} className="flex min-w-0 max-w-full items-center gap-0.5 overflow-x-auto rounded-pill bg-segment-track p-0.5 [scrollbar-width:none]">
          {state.boards.map((b) => {
            const on = b.id === state.activeId;
            return (
              <button
                key={b.id}
                id={boardTabId(b.id)}
                type="button"
                role="tab"
                aria-selected={on}
                aria-controls={BOARD_PANEL_ID}
                tabIndex={on ? 0 : -1}
                onClick={() => onSwitch(b.id)}
                className={cn(
                  "h-8 shrink-0 whitespace-nowrap rounded-pill px-3.5 text-body font-medium transition-[background-color,color,box-shadow] duration-fast ease-out focus-visible:shadow-focus focus-visible:outline-none motion-reduce:transition-none",
                  on ? "bg-primary text-primary-foreground shadow-segment" : "text-foreground/75 hover:text-foreground",
                )}
              >
                {b.name}
              </button>
            );
          })}
        </div>
      )}
      {/* Phones: "New board" is in the sheet the board button opens. */}
      {phone ? null : (
        <button type="button" className={iconButtonClass} onClick={onNew} disabled={atLimit} aria-label="New board" title={atLimit ? `Up to ${MAX_BOARDS} boards` : "New board"}>
          <Plus className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-1.5">{children}</div>

      {phone ? (
        <Sheet open={sheet} onOpenChange={setSheet}>
          <SheetContent side="bottom" className="space-y-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
            <SheetHeader>
              <SheetTitle>Boards</SheetTitle>
              <SheetDescription>Choose a board, or change the order with the arrows.</SheetDescription>
            </SheetHeader>
            <ul className="space-y-1" aria-label="Boards">
              {state.boards.map((b, i) => {
                const on = b.id === state.activeId;
                return (
                  <li key={b.id} className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-current={on ? "true" : undefined}
                      onClick={() => {
                        onSwitch(b.id);
                        setSheet(false);
                      }}
                      className={cn("flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-md px-3 text-left text-body", on ? "bg-wash-brand font-medium" : "hover:bg-control-track")}
                    >
                      <span className="min-w-0 flex-1 truncate">{b.name}</span>
                      {on ? <Check className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> : null}
                    </button>
                    <button type="button" className={iconButtonClass} disabled={i === 0} onClick={() => onMove(b.id, -1)} aria-label={`Move ${b.name} up`}>
                      <ArrowUp className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button type="button" className={iconButtonClass} disabled={i === state.boards.length - 1} onClick={() => onMove(b.id, 1)} aria-label={`Move ${b.name} down`}>
                      <ArrowDown className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
            <Button
              type="button"
              variant="outline"
              className="w-full"
              disabled={atLimit}
              onClick={() => {
                setSheet(false);
                onNew();
              }}
            >
              <Plus aria-hidden="true" /> New board
            </Button>
          </SheetContent>
        </Sheet>
      ) : null}
    </div>
  );
}
