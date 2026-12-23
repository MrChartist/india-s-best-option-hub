/**
 * "Add widget" library: search, category filter, and one row per widget with its icon, a one-line
 * description and its default size. A side sheet on wide screens and a bottom sheet on phones.
 */
import { useId, useMemo, useState } from "react";
import { Plus, Search } from "lucide-react";
import { Chip } from "@/components/ui/chip";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { MAX_WIDGETS, SIZE_LABEL, WIDGET_CATEGORIES, searchWidgets, type Board, type WidgetCategory, type WidgetType } from "@/lib/dashboards";
import { WIDGETS } from "./registry";

interface Props {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  board: Board;
  side: "right" | "bottom";
  onAdd: (type: WidgetType) => void;
  onShow: (id: string) => void;
}

export function AddWidgetSheet({ open, onOpenChange, board, side, onAdd, onShow }: Props) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<WidgetCategory | "All">("All");
  const [note, setNote] = useState("");
  const searchId = useId();
  const results = useMemo(() => searchWidgets(query, category), [query, category]);
  const full = board.widgets.length >= MAX_WIDGETS;

  const grouped = useMemo(() => WIDGET_CATEGORIES.map((c) => ({ c, defs: results.filter((d) => d.category === c) })).filter((g) => g.defs.length > 0), [results]);

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) setNote("");
      }}
    >
      <SheetContent side={side} className={side === "right" ? "w-[min(420px,92vw)] space-y-3" : "space-y-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))]"}>
        <SheetHeader>
          <SheetTitle>Add widget</SheetTitle>
          <SheetDescription>
            Adds to “{board.name}”. {full ? `This board has the maximum of ${MAX_WIDGETS} widgets.` : `${board.widgets.length} of ${MAX_WIDGETS} used.`}
          </SheetDescription>
        </SheetHeader>
        <div className="relative">
          <label htmlFor={searchId} className="sr-only">
            Search widgets
          </label>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input id={searchId} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search, e.g. PCR, straddle, notes" className="pl-9" autoComplete="off" />
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Category">
          {(["All", ...WIDGET_CATEGORIES] as const).map((c) => (
            <Chip key={c} selected={category === c} onClick={() => setCategory(c)}>
              {c}
            </Chip>
          ))}
        </div>
        <p role="status" aria-live="polite" className="min-h-[1rem] text-body-sm text-muted-foreground">
          {note}
        </p>
        {grouped.length === 0 ? <p className="py-6 text-center text-body text-muted-foreground">No widgets match “{query}”.</p> : null}
        {grouped.map(({ c, defs }) => (
          <section key={c} aria-label={c} className="space-y-1">
            <h3 className="text-label text-muted-foreground">{c}</h3>
            <ul className="space-y-1">
              {defs.map((d) => {
                const { Icon } = WIDGETS[d.type];
                const hidden = board.widgets.find((w) => w.type === d.type && w.hidden);
                const onBoard = board.widgets.some((w) => w.type === d.type && !w.hidden);
                return (
                  <li key={d.type} className="flex items-center gap-3 rounded-card p-2 hover:bg-control-track/60">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-tile bg-wash-brand text-muted-foreground" aria-hidden="true">
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-body font-medium">{d.title}</p>
                      <p className="line-clamp-2 text-body-sm text-muted-foreground">
                        {d.description} · {SIZE_LABEL[d.defaultSize]}
                        {onBoard ? " · On this board" : ""}
                      </p>
                    </div>
                    {hidden ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="pill"
                        onClick={() => {
                          onShow(hidden.id);
                          setNote(`${d.title} is shown again.`);
                        }}
                        aria-label={`Show ${d.title}`}
                      >
                        Show
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        size="pill"
                        disabled={full}
                        onClick={() => {
                          onAdd(d.type);
                          setNote(`Added ${d.title}.`);
                        }}
                        aria-label={`Add ${d.title}`}
                      >
                        <Plus aria-hidden="true" /> Add
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </SheetContent>
    </Sheet>
  );
}
