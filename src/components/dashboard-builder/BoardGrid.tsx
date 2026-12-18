/**
 * The board's responsive grid: 12 columns on desktop, 6 on tablets and one on phones, where the
 * order is the desktop order. In edit mode on desktop and tablet, widgets reorder by dragging the
 * handle or with the keyboard (Space, arrows, Space) through @dnd-kit; phones use up/down buttons.
 * Outside edit mode there are no handles.
 */
import { memo, useCallback, useMemo, type HTMLAttributes, type ReactNode } from "react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type Announcements, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { COLUMNS, widgetDef, type Board, type BoardWidget, type Breakpoint, type SizePreset, type WidgetType } from "@/lib/dashboards";
import { cn } from "@/lib/utils";
import { useDensity } from "@/components/dashboard/density";
import { useBreakpoint, useReducedMotion } from "./useViewport";
import { WidgetFrame } from "./WidgetFrame";
import type { OnWidgetAction } from "./types";

/** Literal class names so Tailwind keeps them. Phones are always one column. */
const SPAN: Record<SizePreset, string> = {
  S: "md:col-span-2 xl:col-span-3",
  M: "md:col-span-3 xl:col-span-4",
  L: "md:col-span-3 xl:col-span-6",
  Wide: "md:col-span-6 xl:col-span-8",
  Full: "md:col-span-6 xl:col-span-12",
};

interface Props {
  board: Board;
  editing: boolean;
  /** Section widgets with nothing to show (listed in the "Needs live data" strip instead). */
  hideTypes?: ReadonlySet<WidgetType>;
  onAction: OnWidgetAction;
  onReorder: (activeId: string, overId: string) => void;
  highlightId?: string | null;
}

const titleOf = (board: Board, id: string | number) => {
  const w = board.widgets.find((x) => x.id === id);
  return w ? w.title || widgetDef(w.type).title : "widget";
};

function BoardGridImpl({ board, editing, hideTypes, onAction, onReorder, highlightId }: Props) {
  const bp = useBreakpoint();
  const density = useDensity();
  const items = useMemo(() => (editing ? board.widgets : board.widgets.filter((w) => !w.hidden && !hideTypes?.has(w.type))), [board.widgets, editing, hideTypes]);
  const gap = density === "compact" ? "gap-x-2 gap-y-2" : "gap-x-4 gap-y-3";
  const draggable = editing && bp !== "phone";

  const tile = (w: BoardWidget, i: number) => (
    <div key={w.id} className={cn("col-span-1 min-w-0", SPAN[w.size])} data-size={w.size}>
      <WidgetFrame widget={w} editing={editing} bp={bp} isFirst={i === 0} isLast={i === items.length - 1} onAction={onAction} highlight={highlightId === w.id} />
    </div>
  );

  const grid = (children: ReactNode) => (
    <div className={cn("grid grid-cols-1 md:grid-flow-row-dense md:grid-cols-6 xl:grid-cols-12", gap)} data-columns={COLUMNS[bp]} data-breakpoint={bp}>
      {children}
    </div>
  );

  if (!draggable) return grid(items.map((w, i) => tile(w, i)));
  return (
    <SortableBoard board={board} items={items} bp={bp} onAction={onAction} onReorder={onReorder} highlightId={highlightId} grid={grid} />
  );
}

export const BoardGrid = memo(BoardGridImpl);

function SortableBoard({
  board,
  items,
  bp,
  onAction,
  onReorder,
  highlightId,
  grid,
}: {
  board: Board;
  items: BoardWidget[];
  bp: Breakpoint;
  onAction: OnWidgetAction;
  onReorder: (a: string, o: string) => void;
  highlightId?: string | null;
  grid: (c: ReactNode) => ReactNode;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const onDragEnd = useCallback(
    (e: DragEndEvent) => {
      if (e.over && e.active.id !== e.over.id) onReorder(String(e.active.id), String(e.over.id));
    },
    [onReorder],
  );
  const pos = (id: string | number) => `${items.findIndex((w) => w.id === id) + 1} of ${items.length}`;
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${titleOf(board, active.id)}, position ${pos(active.id)}.`,
    onDragOver: ({ active, over }) => (over ? `${titleOf(board, active.id)} is over position ${pos(over.id)}.` : `${titleOf(board, active.id)} is not over a position.`),
    onDragEnd: ({ active, over }) => (over ? `${titleOf(board, active.id)} dropped at position ${pos(over.id)}.` : `${titleOf(board, active.id)} dropped.`),
    onDragCancel: ({ active }) => `Reordering cancelled. ${titleOf(board, active.id)} is back where it was.`,
  };
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={onDragEnd}
      accessibility={{ announcements, screenReaderInstructions: { draggable: "To reorder a widget, press Space or Enter on its handle, use the arrow keys to move it, then press Space or Enter to drop it, or Escape to cancel." } }}
    >
      <SortableContext items={items.map((w) => w.id)} strategy={rectSortingStrategy}>
        {grid(items.map((w, i) => <SortableTile key={w.id} widget={w} bp={bp} isFirst={i === 0} isLast={i === items.length - 1} onAction={onAction} highlight={highlightId === w.id} />))}
      </SortableContext>
    </DndContext>
  );
}

function SortableTile({ widget, bp, isFirst, isLast, onAction, highlight }: { widget: BoardWidget; bp: Breakpoint; isFirst: boolean; isLast: boolean; onAction: OnWidgetAction; highlight: boolean }) {
  const reduced = useReducedMotion();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: widget.id, animateLayoutChanges: () => !reduced });
  const style = { transform: CSS.Translate.toString(transform), transition: reduced ? undefined : transition };
  const handle = useMemo(() => ({ ref: setActivatorNodeRef, attributes: attributes as unknown as HTMLAttributes<HTMLButtonElement>, listeners }), [setActivatorNodeRef, attributes, listeners]);
  return (
    <div ref={setNodeRef} style={style} className={cn("col-span-1 min-w-0", SPAN[widget.size], isDragging && "relative z-10 opacity-90")} data-size={widget.size}>
      <WidgetFrame widget={widget} editing bp={bp} isFirst={isFirst} isLast={isLast} onAction={onAction} handle={handle} highlight={highlight} />
    </div>
  );
}
