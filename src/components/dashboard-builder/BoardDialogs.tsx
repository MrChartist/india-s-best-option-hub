/**
 * Dialogs for boards: name a board, create one (blank or from a template), and import one from
 * JSON or a share link. Imports always show a preview of the board before it is added.
 */
import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Check, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { MAX_BOARDS, MAX_BOARD_NAME, MAX_IMPORT_CHARS, SIZE_LABEL, TEMPLATES, importBoard, widgetDef, type Board, type TemplateId } from "@/lib/dashboards";
import { formatNumberIN } from "@/lib/options";
import { cn } from "@/lib/utils";

export function NameDialog({ open, onOpenChange, title, initial, onSave }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; initial: string; onSave: (name: string) => void }) {
  const id = useId();
  const [name, setName] = useState(initial);
  useEffect(() => {
    if (open) setName(initial);
  }, [open, initial]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave(name);
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>Up to {MAX_BOARD_NAME} characters.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <label htmlFor={id} className="text-label text-muted-foreground">
              Board name
            </label>
            <Input id={id} autoFocus value={name} maxLength={MAX_BOARD_NAME} onChange={(e) => setName(e.target.value)} />
          </div>
          <DialogFooter>
            <Button type="submit" disabled={!name.trim()}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function NewBoardDialog({ open, onOpenChange, onCreate, atLimit }: { open: boolean; onOpenChange: (o: boolean) => void; onCreate: (o: { name: string; template: TemplateId }) => void; atLimit: boolean }) {
  const id = useId();
  const [name, setName] = useState("");
  const [template, setTemplate] = useState<TemplateId>("blank");
  useEffect(() => {
    if (open) {
      setName("");
      setTemplate("blank");
    }
  }, [open]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onCreate({ name, template });
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>New board</DialogTitle>
            <DialogDescription>Start blank or from a template. You can change everything afterwards.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <label htmlFor={id} className="text-label text-muted-foreground">
              Board name
            </label>
            <Input id={id} autoFocus value={name} maxLength={MAX_BOARD_NAME} placeholder="e.g. Morning scan" onChange={(e) => setName(e.target.value)} />
          </div>
          <fieldset className="space-y-1.5">
            <legend className="text-label text-muted-foreground">Start from</legend>
            <div className="grid max-h-[46vh] grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
              {TEMPLATES.map((t) => {
                const on = template === t.id;
                return (
                  <label
                    key={t.id}
                    className={cn(
                      "flex min-h-[44px] cursor-pointer flex-col rounded-md px-3 py-2 transition-colors duration-fast focus-within:shadow-focus",
                      on ? "bg-wash-brand shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.5)]" : "bg-control-track hover:bg-control-track/80",
                    )}
                  >
                    <input type="radio" name={`${id}-template`} value={t.id} checked={on} onChange={() => setTemplate(t.id)} className="sr-only" />
                    <span className="flex items-center justify-between gap-1 text-body font-medium">
                      {t.name}
                      {on ? <Check className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" /> : null}
                    </span>
                    <span className="line-clamp-2 text-body-sm text-muted-foreground">{t.description}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          <DialogFooter>
            {atLimit ? <p className="mr-auto text-body-sm text-warning">You have the maximum of {MAX_BOARDS} boards. Delete one first.</p> : null}
            <Button type="submit" disabled={atLimit}>
              Create board
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** What a board contains, before it is added. */
export function BoardPreview({ board }: { board: Board }) {
  const shown = board.widgets.filter((w) => !w.hidden);
  const hidden = board.widgets.length - shown.length;
  return (
    <div className="space-y-2 rounded-card border border-border p-3">
      <p className="text-headline">{board.name}</p>
      <p className="text-body-sm text-muted-foreground">
        {formatNumberIN(shown.length)} {shown.length === 1 ? "widget" : "widgets"}
        {hidden ? `, ${formatNumberIN(hidden)} hidden` : ""} · {board.density === "compact" ? "Compact" : "Comfortable"}
      </p>
      {shown.length > 0 ? (
        <ol className="max-h-48 list-decimal space-y-0.5 overflow-y-auto pl-5 text-body" aria-label={`Widgets in ${board.name}`}>
          {shown.map((w) => (
            <li key={w.id}>
              {w.title || widgetDef(w.type).title}
              {typeof w.settings.symbol === "string" ? ` · ${w.settings.symbol}` : ""}
              <span className="text-muted-foreground"> · {SIZE_LABEL[w.size]}</span>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

interface ImportProps {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** A board from a share link: skip straight to the preview. */
  shared?: Board | null;
  /** Message to show instead of a preview (a damaged share link). */
  sharedError?: string | null;
  onImport: (board: Board) => void;
  atLimit: boolean;
}

export function ImportBoardDialog({ open, onOpenChange, shared, sharedError, onImport, atLimit }: ImportProps) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<Board | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const areaId = useId();

  useEffect(() => {
    if (!open) return;
    setText("");
    setError(sharedError ?? "");
    setPreview(shared ?? null);
  }, [open, shared, sharedError]);

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    if (f.size > MAX_IMPORT_CHARS) {
      setError("That file is too large to be a board export.");
      return;
    }
    f.text().then(
      (t) => {
        setText(t);
        setError("");
      },
      () => setError("Could not read that file."),
    );
  };

  const check = () => {
    const r = importBoard(text);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setError("");
    setPreview(r.board);
  };

  const add = () => {
    if (!preview) return;
    onImport(preview);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{shared || sharedError ? "Shared board" : "Import a board"}</DialogTitle>
          <DialogDescription>
            {preview ? "Check what is on this board, then add it alongside yours. Nothing is overwritten." : "Paste JSON exported from this dashboard, or choose a .json file."}
          </DialogDescription>
        </DialogHeader>
        {preview ? (
          <BoardPreview board={preview} />
        ) : sharedError ? null : (
          <div className="space-y-2">
            <label htmlFor={areaId} className="text-label text-muted-foreground">
              Board JSON
            </label>
            <Textarea
              id={areaId}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setError("");
              }}
              rows={8}
              spellCheck={false}
              className="font-mono text-body-sm"
              aria-invalid={!!error}
              aria-describedby={error ? `${areaId}-err` : undefined}
              placeholder='{"kind":"option-hub/board", …}'
            />
            <input ref={fileRef} type="file" accept="application/json,.json" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={onFile} />
          </div>
        )}
        {error ? (
          <p id={`${areaId}-err`} role="alert" className="text-body-sm text-bearish">
            {error}
          </p>
        ) : null}
        {atLimit && preview ? <p className="text-body-sm text-warning">You have the maximum of {MAX_BOARDS} boards. Delete one before adding this.</p> : null}
        <DialogFooter className="gap-2 sm:justify-between">
          {preview ? (
            <>
              {shared ? <span /> : (
                <Button type="button" variant="ghost" onClick={() => setPreview(null)}>
                  Back
                </Button>
              )}
              <Button type="button" onClick={add} disabled={atLimit}>
                Add board
              </Button>
            </>
          ) : sharedError ? (
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Close
            </Button>
          ) : (
            <>
              <Button type="button" variant="outline" onClick={() => fileRef.current?.click()} className="gap-1.5">
                <Upload className="h-3.5 w-3.5" aria-hidden="true" /> Choose file
              </Button>
              <Button type="button" onClick={check} disabled={!text.trim()}>
                Preview
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
