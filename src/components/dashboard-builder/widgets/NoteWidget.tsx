/** A plain-text note (no markdown). Edit it in place; it saves with the board. */
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { WidgetProps } from "../types";
import { str } from "./format";

const NOTE_MAX = 2000;

export default function NoteWidget({ settings, onSettingsChange }: WidgetProps) {
  const text = str(settings, "text");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(text);
  const id = useId();
  useEffect(() => {
    if (!editing) setDraft(text);
  }, [text, editing]);

  const save = () => {
    onSettingsChange?.({ text: draft.slice(0, NOTE_MAX) });
    setEditing(false);
  };

  if (editing) {
    return (
      <div className="space-y-2">
        <label htmlFor={id} className="sr-only">
          Note text
        </label>
        <Textarea
          id={id}
          autoFocus
          value={draft}
          maxLength={NOTE_MAX}
          rows={5}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              setEditing(false);
            }
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) save();
          }}
          className="text-body"
        />
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
            Cancel
          </Button>
          <Button type="button" onClick={save}>
            Save note
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {text.trim() ? (
        <p className="whitespace-pre-wrap break-words text-body">{text}</p>
      ) : (
        <p className="text-body text-muted-foreground">Write your plan, levels or reminders for the day.</p>
      )}
      {onSettingsChange ? (
        <Button type="button" variant="outline" size="pill" onClick={() => setEditing(true)}>
          {text.trim() ? "Edit note" : "Write a note"}
        </Button>
      ) : null}
    </div>
  );
}
