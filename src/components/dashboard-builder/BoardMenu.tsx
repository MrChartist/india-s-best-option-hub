/**
 * "Board options" popover: rename, duplicate, reorder, density, the context line and tour, export,
 * share link, import and delete. All state lives in the page; this only calls back.
 */
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Copy, Download, Link2, Map as MapIcon, MoreHorizontal, Pencil, Trash2, Upload } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import type { Density } from "@/lib/dashboards";
import { cn } from "@/lib/utils";
import { iconButtonClass, menuItemClass } from "./styles";

export interface BoardMenuActions {
  rename: () => void;
  duplicate: () => void;
  move: (delta: -1 | 1) => void;
  density: (d: Density) => void;
  exportFile: () => Promise<string> | string;
  copyJson: () => Promise<string> | string;
  copyLink: () => Promise<string> | string;
  importBoard: () => void;
  remove: () => void;
  showContext: (v: boolean) => void;
  restartTour: () => void;
}

interface Props {
  name: string;
  density: Density;
  index: number;
  count: number;
  showContext: boolean;
  /** False when storage refused the last save. */
  saved: boolean;
  actions: BoardMenuActions;
}

function DensityToggle({ value, onChange }: { value: Density; onChange: (d: Density) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    const next: Density = value === "compact" ? "comfortable" : "compact";
    onChange(next);
    requestAnimationFrame(() => ref.current?.querySelector<HTMLButtonElement>(`[data-density="${next}"]`)?.focus());
  };
  return (
    <div ref={ref} role="radiogroup" aria-label="Density" className="inline-flex h-8 items-center rounded-pill bg-segment-track p-0.5 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:[&>button]:h-10" onKeyDown={onKeyDown}>
      {(["comfortable", "compact"] as const).map((d) => (
        <button
          key={d}
          type="button"
          role="radio"
          data-density={d}
          aria-checked={value === d}
          tabIndex={value === d ? 0 : -1}
          onClick={() => onChange(d)}
          className={cn(
            "h-6 rounded-pill px-2.5 text-body-sm font-medium capitalize transition-[background-color,color,box-shadow] duration-fast ease-out focus-visible:shadow-focus focus-visible:outline-none",
            value === d ? "bg-primary text-primary-foreground shadow-segment" : "text-foreground/80 hover:text-foreground",
          )}
        >
          {d}
        </button>
      ))}
    </div>
  );
}

export function BoardMenu({ name, density, index, count, showContext, saved, actions }: Props) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const close = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  const report = (fn: () => Promise<string> | string) => () => {
    void Promise.resolve(fn()).then(setNote, () => setNote("That did not work in this browser."));
  };
  const item = (icon: ReactNode, label: string, onClick: () => void, o: { disabled?: boolean; danger?: boolean } = {}) => (
    <button type="button" className={cn(menuItemClass, o.danger && "text-destructive")} onClick={onClick} disabled={o.disabled}>
      {icon}
      {label}
    </button>
  );
  const ic = "h-4 w-4 text-muted-foreground";

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setNote("");
      }}
    >
      <PopoverTrigger asChild>
        <button type="button" className={cn(iconButtonClass, "bg-control-track")} aria-label={`Board options for ${name}`} title="Board options">
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="menu-sheet max-h-[min(80vh,620px)] w-[300px] max-w-[calc(100vw-2rem)] overflow-y-auto p-1.5">
        <div className="flex items-center justify-between gap-2 px-2 pb-1.5 pt-1">
          <p className="truncate text-headline">{name}</p>
          {!saved ? <span className="shrink-0 text-body-sm text-warning">Not saved in this browser</span> : null}
        </div>
        <div className="hairline-b pb-1">
          {item(<Pencil className={ic} aria-hidden="true" />, "Rename", close(actions.rename))}
          {item(<Copy className={ic} aria-hidden="true" />, "Duplicate", close(actions.duplicate))}
          {item(<ArrowLeft className={ic} aria-hidden="true" />, "Move left", () => actions.move(-1), { disabled: index === 0 })}
          {item(<ArrowRight className={ic} aria-hidden="true" />, "Move right", () => actions.move(1), { disabled: index >= count - 1 })}
        </div>
        <div className="space-y-2 hairline-b px-2 py-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-body">Density</span>
            <DensityToggle value={density} onChange={actions.density} />
          </div>
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="board-menu-context" className="cursor-pointer text-body">
              Market context line
            </label>
            <Switch id="board-menu-context" checked={showContext} onCheckedChange={actions.showContext} />
          </div>
        </div>
        <div className="hairline-b py-1">
          {item(<Download className={ic} aria-hidden="true" />, "Export as JSON", report(actions.exportFile))}
          {item(<Copy className={ic} aria-hidden="true" />, "Copy JSON", report(actions.copyJson))}
          {item(<Link2 className={ic} aria-hidden="true" />, "Copy share link", report(actions.copyLink))}
          {item(<Upload className={ic} aria-hidden="true" />, "Import a board", close(actions.importBoard))}
          {item(<MapIcon className={ic} aria-hidden="true" />, "Take the tour", close(actions.restartTour))}
        </div>
        <div className="pt-1">{item(<Trash2 className="h-4 w-4" aria-hidden="true" />, "Delete board", close(actions.remove), { disabled: count <= 1, danger: true })}</div>
        <p role="status" aria-live="polite" className="min-h-[1rem] px-2 pt-1 text-body-sm text-muted-foreground">
          {note}
        </p>
      </PopoverContent>
    </Popover>
  );
}
