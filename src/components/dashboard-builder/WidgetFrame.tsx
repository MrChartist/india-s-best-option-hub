/**
 * One widget on a board: the section header, the widget itself (lazy, mounted only once it nears
 * the viewport, inside its own WidgetBoundary) and, in edit mode, the edit bar with reorder,
 * size, height, settings, duplicate and remove. Memoised: a board re-renders only the widgets
 * whose props changed.
 */
import { memo, Suspense, useCallback, useEffect, useMemo, useRef, type HTMLAttributes, type Ref } from "react";
import { ArrowDown, ArrowUp, Copy, Eye, GripVertical, Trash2 } from "lucide-react";
import { DeferUntilVisible } from "@/components/DeferUntilVisible";
import { SectionHeader } from "@/components/dashboard/SectionHeader";
import { WidgetBoundary } from "@/components/dashboard/WidgetBoundary";
import { useDensityClasses } from "@/components/dashboard/density";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { HEIGHT_LABEL, HEIGHT_PRESETS, SIZE_LABEL, allowedSizes, widgetDef, type BoardWidget, type Breakpoint, type HeightPreset, type SizePreset, type WidgetSettings } from "@/lib/dashboards";
import { cn } from "@/lib/utils";
import { WidgetMetaContext } from "./context";
import { IndexCardsStatus, WIDGETS, WIDGET_TONE } from "./registry";
import { controlClass, iconButtonClass } from "./styles";
import type { OnWidgetAction } from "./types";
import { WidgetSettingsPopover } from "./WidgetSettings";

/** Drag handle wiring from dnd-kit (desktop and tablet edit mode only). */
export interface DragHandle {
  ref: Ref<HTMLButtonElement>;
  attributes: HTMLAttributes<HTMLButtonElement>;
  listeners: Record<string, unknown> | undefined;
}

interface Props {
  widget: BoardWidget;
  editing: boolean;
  bp: Breakpoint;
  isFirst: boolean;
  isLast: boolean;
  onAction: OnWidgetAction;
  handle?: DragHandle;
  /** Scroll this widget into view once (it was just added). */
  highlight?: boolean;
}

const HEIGHT_CLASS: Record<HeightPreset, string> = {
  auto: "",
  short: "h-[240px] overflow-y-auto",
  medium: "h-[360px] overflow-y-auto",
  tall: "h-[520px] overflow-y-auto",
};

/** Room reserved before a widget mounts, so the page does not jump. */
const PLACEHOLDER: Partial<Record<BoardWidget["type"], string>> = { futures: "h-[320px]", indices: "h-[140px]", miniChain: "h-[280px]" };

function WidgetFrameImpl({ widget, editing, bp, isFirst, isLast, onAction, handle, highlight }: Props) {
  const d = useDensityClasses();
  const def = widgetDef(widget.type);
  const entry = WIDGETS[widget.type];
  const title = widget.title || def.title;
  const headingId = `dash-${widget.id}-title`;
  const ref = useRef<HTMLElement>(null);
  const meta = useMemo(() => ({ id: widget.id, title }), [widget.id, title]);
  const onSettings = useCallback((patch: WidgetSettings) => onAction(widget.id, { kind: "settings", patch }), [onAction, widget.id]);
  const onRename = useCallback((t: string) => onAction(widget.id, { kind: "rename", title: t }), [onAction, widget.id]);
  const resetKey = useMemo(() => JSON.stringify(widget.settings), [widget.settings]);

  useEffect(() => {
    if (highlight) ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [highlight]);

  const Body = entry.Component;
  const placeholder = <Skeleton className={cn("w-full rounded-card", PLACEHOLDER[widget.type] ?? "h-[120px]")} />;
  const fixedHeight = widget.height !== "auto";

  return (
    <section
      ref={ref}
      aria-labelledby={headingId}
      data-widget={widget.type}
      className={cn("reveal min-w-0", editing && "rounded-card p-2 outline-dashed outline-1 outline-offset-0 outline-separator-strong", widget.hidden && "opacity-70")}
    >
      {editing ? <EditBar widget={widget} title={title} bp={bp} isFirst={isFirst} isLast={isLast} onAction={onAction} handle={handle} onSettings={onSettings} onRename={onRename} /> : null}
      <WidgetMetaContext.Provider value={meta}>
        <SectionHeader
          id={headingId}
          title={title}
          // Small and medium tiles have no room for a subtitle next to the title; the tooltip keeps it.
          subtitle={widget.size === "S" || widget.size === "M" ? undefined : def.description}
          tooltip={def.tooltip}
          icon={entry.Icon}
          tone={WIDGET_TONE[widget.type]}
          actions={widget.type === "indices" && !widget.hidden ? <Suspense fallback={null}><IndexCardsStatus /></Suspense> : undefined}
        />
        {widget.hidden ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-dashed border-separator-strong p-3">
            <p className="text-body-sm text-muted-foreground">Hidden on this board.</p>
            <Button type="button" variant="outline" size="pill" onClick={() => onAction(widget.id, { kind: "hidden", hidden: false })}>
              <Eye aria-hidden="true" /> Show
            </Button>
          </div>
        ) : (
          <div
            className={cn(entry.chrome === "card" && cn("rounded-card border border-border bg-card", d.pad), HEIGHT_CLASS[widget.height])}
            tabIndex={fixedHeight ? 0 : undefined}
            role={fixedHeight ? "region" : undefined}
            aria-label={fixedHeight ? `${title} content` : undefined}
          >
            <WidgetBoundary name={title} resetKey={resetKey}>
              <DeferUntilVisible fallback={placeholder}>
                <Suspense fallback={placeholder}>
                  <Body widgetId={widget.id} settings={widget.settings} size={widget.size} onSettingsChange={onSettings} />
                </Suspense>
              </DeferUntilVisible>
            </WidgetBoundary>
          </div>
        )}
      </WidgetMetaContext.Provider>
    </section>
  );
}

export const WidgetFrame = memo(WidgetFrameImpl);

function EditBar({
  widget,
  title,
  bp,
  isFirst,
  isLast,
  onAction,
  handle,
  onSettings,
  onRename,
}: Omit<Props, "editing" | "highlight"> & { title: string; onSettings: (p: WidgetSettings) => void; onRename: (t: string) => void }) {
  const sizes = allowedSizes(widget.type);
  const phone = bp === "phone";
  return (
    <div role="toolbar" aria-label={`Edit ${title}`} className="mb-1 flex flex-wrap items-center gap-1 rounded-[14px] bg-control-track p-1">
      {phone || !handle ? (
        <>
          <button type="button" className={iconButtonClass} disabled={isFirst} onClick={() => onAction(widget.id, { kind: "move", delta: -1 })} aria-label={`Move ${title} up`}>
            <ArrowUp className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="button" className={iconButtonClass} disabled={isLast} onClick={() => onAction(widget.id, { kind: "move", delta: 1 })} aria-label={`Move ${title} down`}>
            <ArrowDown className="h-4 w-4" aria-hidden="true" />
          </button>
        </>
      ) : (
        <button
          ref={handle.ref}
          type="button"
          {...handle.attributes}
          {...(handle.listeners as HTMLAttributes<HTMLButtonElement>)}
          className={cn(iconButtonClass, "cursor-grab touch-none active:cursor-grabbing")}
          aria-label={`Reorder ${title}`}
          title="Drag, or press Space and use the arrow keys"
        >
          <GripVertical className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      <label className="sr-only" htmlFor={`${widget.id}-size`}>
        Width of {title}
      </label>
      <select
        id={`${widget.id}-size`}
        value={widget.size}
        disabled={sizes.length < 2}
        onChange={(e) => onAction(widget.id, { kind: "resize", size: e.target.value as SizePreset })}
        className={cn(controlClass, "max-w-[7.5rem]")}
      >
        {sizes.map((s) => (
          <option key={s} value={s}>
            {SIZE_LABEL[s]}
          </option>
        ))}
      </select>
      {phone ? null : (
        <>
          <label className="sr-only" htmlFor={`${widget.id}-height`}>
            Height of {title}
          </label>
          <select id={`${widget.id}-height`} value={widget.height} onChange={(e) => onAction(widget.id, { kind: "height", height: e.target.value as HeightPreset })} className={cn(controlClass, "max-w-[7.5rem]")}>
            {HEIGHT_PRESETS.map((h) => (
              <option key={h} value={h}>
                {HEIGHT_LABEL[h]}
              </option>
            ))}
          </select>
        </>
      )}
      <span className="ml-auto flex items-center">
        <WidgetSettingsPopover widget={widget} title={title} onSettings={onSettings} onRename={onRename} />
        <button type="button" className={iconButtonClass} onClick={() => onAction(widget.id, { kind: "duplicate" })} aria-label={`Duplicate ${title}`} title="Duplicate">
          <Copy className="h-4 w-4" aria-hidden="true" />
        </button>
        <button type="button" className={cn(iconButtonClass, "hover:text-destructive")} onClick={() => onAction(widget.id, { kind: "remove" })} aria-label={`Remove ${title}`} title="Remove">
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </button>
      </span>
    </div>
  );
}
